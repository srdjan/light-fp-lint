# Plan 009: Fix `prefer-type-for-data` autofix crash on `export default interface` and line comments before `{`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/prefer_type_for_data.ts tests/data_rules_test.ts tests/fix_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `7fcd968` and `2026-12-31`

> **Approval gate (`AGENTS.md`)**: This plan changes lint rule behavior
> (`light-fp/prefer-type-for-data` autofix). Confirm explicit user approval
> before executing.

## Why this matters

Running `deno lint --fix` on a file containing
`export default interface Foo { readonly x: number }` or
`export interface Bar // note\n{ readonly x: number }` currently crashes Deno's
linter with `The 'light-fp/prefer-type-for-data' rule caused a syntax error`.

In the first case, rewriting `interface Foo` to `type Foo =` inside
`ExportDefaultDeclaration` produces syntactically invalid
`export default type Foo = ...;` (TypeScript forbids `export default type`). In
the second case, `.trimEnd()` strips the newline after `// note`, so
`= { ... };` lands inside the line comment. Skipping the autofix on
`ExportDefaultDeclaration` and preserving trailing line terminators before `=`
eliminates both crashes while keeping all valid rewrites intact.

## Current state

- `src/rules/prefer_type_for_data.ts` (adapter module, 71 lines):
  - Lines 35–68:
    ```ts
    // `extends` has no type-alias equivalent that preserves the same
    // declaration-merging behavior, so report it without offering a rewrite.
    const extendsClause = node.extends ?? [];
    if (extendsClause.length > 0) {
      context.report({
        node: node.id,
        message: "An interface holding data should be a type.",
        hint: "Replace `extends` with an intersection: `type A = B & { ... }`.",
      });
      return;
    }

    context.report({
      node: node.id,
      message: "An interface holding data should be a type.",
      hint:
        "Interfaces here describe capability ports; data is a `type` so it composes into unions.",
      fix: (fixer) => {
        const text = context.sourceCode.getText(node);
        const opening = node.body.range[0] - node.range[0];
        // `interface Name<T> {` becomes `type Name<T> = {`, and the
        // declaration gains the trailing semicolon a type alias needs.
        const head = text.slice(0, opening).replace(
          /^interface\s+/,
          "type ",
        ).trimEnd();
        const body = text.slice(opening);
        return fixer.replaceText(node, `${head} = ${body};`);
      },
    });
    ```
- Verified Deno 2.9.10 AST shape:
  - `export default interface K { readonly x: number; }` parses as
    `ExportDefaultDeclaration` with child `TSInterfaceDeclaration`
    (`node.parent.type === "ExportDefaultDeclaration"`).
  - `type Bar // note\n= { readonly x: number };` parses cleanly under Deno
    2.9.10 and type-checks under `deno check`.
- Existing test conventions:
  - `tests/data_rules_test.ts:333-347` tests
    `"prefer-type-for-data: an extending interface reports without a fix"` using
    `offersFix`.
  - `tests/fix_test.ts:249-261` tests `prefer-type-for-data` fixes with
    `assertFix` and lines 329–370 test real `deno lint --fix` + `deno check` CLI
    convergence.

## Commands you will need

| Purpose              | Command                                                                         | Expected on success |
| -------------------- | ------------------------------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                                                    | Exits 0             |
| Focused tests        | `deno test -A tests/data_rules_test.ts tests/fix_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                                 | Exits 0             |
| Full CI verification | `deno task ci`                                                                  | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/prefer_type_for_data.ts` - skip autofix on
  `ExportDefaultDeclaration` and preserve line breaks before `{`
- `tests/data_rules_test.ts` - add unit test proving `export default interface`
  reports without a fix
- `tests/fix_test.ts` - add fix and real-CLI `--fix` regression tests for line
  comments before `{` and `export default interface`

**Out of scope, do not touch even if related:**

- `src/rules/module_forms.ts` - `export default` itself remains reported by
  `module-forms` in domain files
- `src/rules/readonly_data.ts` - unrelated rule

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): avoid invalid prefer-type-for-data autofix on default exports and comments`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/data_rules_test.ts` and `tests/fix_test.ts`

1. In `tests/data_rules_test.ts`, next to
   `"prefer-type-for-data: an extending interface reports without a fix"`, add a
   test verifying that `export default interface User { readonly name: string }`
   reports one `prefer-type-for-data` diagnostic with no `fix` offered
   (`offersFix === false`).
2. In `tests/fix_test.ts`, add:
   - `assertFix` cases for:
     - `interface Bar // note\n{\n  readonly x: number;\n}` ->
       `type Bar // note\n= {\n  readonly x: number;\n};`
     - `interface Bar<T> // note\n  {\n  readonly x: T;\n}` ->
       `type Bar<T> // note\n  = {\n  readonly x: T;\n};`
     - `interface Bar /* block */ {\n  readonly x: number;\n}` ->
       `type Bar /* block */ = {\n  readonly x: number;\n};`
   - A real `deno lint --fix` + `deno check` test (following
     `tests/fix_test.ts:329-370`) covering BOTH an interface with a line comment
     before `{` (fixed cleanly and passes `deno check`) and a file with
     `export default interface Foo { readonly x: number }` (does NOT crash
     `deno lint --fix` with a syntax error; exits cleanly without mutating the
     `export default interface` into invalid syntax).

**Verify**: `deno test -A tests/data_rules_test.ts tests/fix_test.ts` -> fails
on the new cases before implementation.

### Step 2: Fix `preferTypeForData` in `src/rules/prefer_type_for_data.ts`

1. Before returning the fixable report, check
   `node.parent.type === "ExportDefaultDeclaration"`:
   - Report the diagnostic on `node.id` with the existing message
     (`"An interface holding data should be a type."`) and a clear hint (e.g.
     `"Export a named \`type\` alias instead; TypeScript does not allow \`export
     default type\`."`), WITHOUT a`fix` callback.
2. In the `fix` callback for non-default interfaces:
   ```ts
   const text = context.sourceCode.getText(node);
   const opening = node.body.range[0] - node.range[0];
   const beforeBody = text.slice(0, opening).replace(
     /^interface\s+/,
     "type ",
   );
   const head = beforeBody.trimEnd();
   const trailing = beforeBody.slice(head.length);
   const separator = /[\r\n\u2028\u2029]/.test(trailing)
     ? `${trailing}= `
     : " = ";
   const body = text.slice(opening);
   return fixer.replaceText(node, `${head}${separator}${body};`);
   ```
   Verify all cases by trace:
   - `interface User {\n  readonly id: string;\n}` -> `trailing = " "` (no line
     terminator) -> `type User = {\n  readonly id: string;\n};` (identical to
     existing output).
   - `interface User{ readonly id: string; }` -> `trailing = ""` ->
     `type User = { readonly id: string; };`.
   - `interface Bar // note\n{\n  readonly x: number;\n}` -> `trailing = "\n"`
     -> `type Bar // note\n= {\n  readonly x: number;\n};`.
   - `interface Bar // note\n  {\n  readonly x: number;\n}` ->
     `trailing = "\n  "` ->
     `type Bar // note\n  = {\n  readonly x: number;\n};`.
   - `interface Bar /* block */ {\n  readonly x: number;\n}` -> `trailing = " "`
     -> `type Bar /* block */ = {\n  readonly x: number;\n};`.

**Verify**:
`deno check src tests tools && deno test -A tests/data_rules_test.ts tests/fix_test.ts tests/package_test.ts`
-> all tests pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures.

## Test plan

- `tests/data_rules_test.ts`: `export default interface` reports without `fix`.
- `tests/fix_test.ts`: `assertFix` cases for line comment before `{`, indented
  newline after line comment, block comment before `{`, plus real
  `deno lint --fix` + `deno check` verification for both cases.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/data_rules_test.ts tests/fix_test.ts` exits 0 with all
      new cases passing
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] Existing `prefer-type-for-data` fix outputs remain byte-identical
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/prefer_type_for_data.ts`.
- Any existing test in `tests/fix_test.ts` changes its expected formatted
  output.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Note that `tests/data_rules_test.ts` and `tests/fix_test.ts` are also touched
  by Plans `012` and `013`; append tests cleanly in their rule-specific sections
  to avoid merge friction if executed in parallel.
