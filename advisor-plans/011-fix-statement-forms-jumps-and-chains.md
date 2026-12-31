# Plan 011: Fix `statement-forms` nested loop jumps in `switch` and multiline member-chain tracking

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/statement_forms.ts tests/statement_forms_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `7fcd968` and `2026-12-31`

> **Approval gate (`AGENTS.md`)**: This plan changes lint rule behavior
> (`light-fp/statement-forms`). Confirm explicit user approval before executing.

## Why this matters

`statement-forms` currently has two precision defects in
`src/rules/statement_forms.ts`:

1. `containsJump` walks the entire subtree of `node.cases` without respecting
   nested loop, `switch`, or function boundaries. A valid returning `switch`
   case containing `for (const y of ys) { if (y === 0) continue; } return 1;`
   (or a nested helper function containing a loop `break`) is falsely reported
   as having fallthrough or a non-returning case.
2. `placeOf` compares raw `context.sourceCode.getText(node)` strings to detect
   live mutation during `for...of`. When `deno fmt` wraps a long member chain
   across lines (`state\n  .items.push(x)`), `"state\n  .items"` fails to match
   `"state.items"` and silently bypasses the live-iteration check.

Making jump detection boundary-aware (carefully distinguishing `break`, which
targets loops and `switch`, from `continue`, which targets loops only) and
normalizing read-chain names directly from AST nodes fixes both defects cleanly.

## Current state

- `src/rules/statement_forms.ts` (adapter module, 244 lines):
  - Lines 46–76:
    ```ts
    const containsJump = (value: unknown): boolean => {
      if (Array.isArray(value)) return value.some(containsJump);
      if (!isNode(value)) return false;
      if (
        value.type === "BreakStatement" || value.type === "ContinueStatement"
      ) {
        return true;
      }
      return childValuesOf(value).some(containsJump);
    };
    ```
    Called at line 71: `if (containsJump(node.cases)) return false;`.
  - Lines 88–106:
    ```ts
    const textOf = (node: Deno.lint.Node): string =>
      context.sourceCode.getText(node);

    /** The place that a read chain names. The result is undefined for any other expression and past the hop limit. */
    const placeOf = (
      node: Deno.lint.Node,
      hops: number,
    ): Place | undefined => {
      const root = rootOf(node);
      if (hops === 0 || !isReadChain(node) || root.type !== "Identifier") {
        return undefined;
      }
      const text = textOf(node);
      const binding = bindingOf(root, root.name);
      if (binding?.alias === undefined) return { scope: binding?.scope, text };
      const aliased = placeOf(binding.alias, hops - 1);
      const member = binding.member === undefined ? "" : `.${binding.member}`;
      return aliased === undefined ? undefined : {
        scope: aliased.scope,
        text: aliased.text + member + text.slice(textOf(root).length),
      };
    };
    ```
- `src/ast.ts`: `isReadChain(node)` is true iff `node` is an `Identifier` or a
  chain of non-computed `MemberExpression`s ending in an `Identifier`.
- `tests/statement_forms_test.ts` (481 lines) uses
  `check("statement-forms", [...])` with `fires` and `silent`.

## Commands you will need

| Purpose              | Command                                                            | Expected on success |
| -------------------- | ------------------------------------------------------------------ | ------------------- |
| Typecheck            | `deno check src tests tools`                                       | Exits 0             |
| Focused tests        | `deno test -A tests/statement_forms_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                    | Exits 0             |
| Full CI verification | `deno task ci`                                                     | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/statement_forms.ts` - replace `containsJump` with boundary-aware
  `containsEscapingJump` and normalize `placeOf` via AST `readChainText`
- `tests/statement_forms_test.ts` - add regression tests for nested
  loop/switch/function jumps in `switch` and multiline/commented member chains

**Out of scope, do not touch even if related:**

- `src/ast.ts` - `isReadChain` and `rootOf` do not need changes (note:
  `isReadChain` is still imported by `src/ast.ts` itself; remove unused import
  from `statement_forms.ts` if `readChainText` supersedes it)
- Other rules

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): respect loop boundaries in switch and normalize member chains`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/statement_forms_test.ts`

Add cases to `check("statement-forms", [...])`:

- Jump-boundary cases:
  - `silent`: returning `switch` case with
    `for (const y of ys) { if (y === 0) continue; } return 1;`
  - `silent`: returning `switch` case with
    `for (const y of ys) { if (y === 0) break; } return 1;`
  - `silent`: returning `switch` case defining a nested arrow/function that
    loops with `break`/`continue`, then returns
  - `fires("statement-forms", 1)`: returning outer `switch` containing an inner
    non-returning `switch (y) { case 2: break; } return 1;` (only the inner
    `switch` reports — the outer `switch` does NOT get a spurious second
    diagnostic because the inner `break` targets the inner `switch`)
  - `fires("statement-forms", 2)`: inside `for (const z of zs)`, outer
    `switch (x)` containing inner `switch (y) { case 2: continue; } return 1;`
    (BOTH switches report because unlabeled `continue` targets the outer `for`
    loop, escaping BOTH switches!)
  - `fires("statement-forms", 2)`: labeled
    `outer: for (const z of zs) { switch (x) { case 1: for (const y of ys) { break outer; } return 1; default: return 2; } }`
    (both the label AND the switch report because `break outer;` escapes the
    switch)
- Multiline/commented member-chain cases:
  - `fires("statement-forms")`:
    `for (const x of state.items) { state\n  .items.push(x); }`
  - `fires("statement-forms")`:
    `for (const x of state\n  .items) { state.items.push(x); }`
  - `fires("statement-forms")`:
    `for (const x of state.items) { state /* note */ .items[0] = x; }`
  - `fires("statement-forms")`: multiline alias chain
    (`const s = state;\nconst xs = s\n  .items;\nfor (const x of state.items) { xs.push(x); }`)

**Verify**: `deno test -A tests/statement_forms_test.ts` -> fails on the new
loop-in-switch and multiline member-chain cases before implementation.

### Step 2: Update `src/rules/statement_forms.ts`

1. Replace `containsJump` with `containsEscapingJump`:
   ```ts
   const JUMP_BOUNDARIES = new Set([
     "FunctionDeclaration",
     "FunctionExpression",
     "ArrowFunctionExpression",
     "StaticBlock",
   ]);

   const LOOP_STATEMENTS = new Set([
     "ForOfStatement",
     "ForStatement",
     "ForInStatement",
     "WhileStatement",
     "DoWhileStatement",
   ]);

   const containsEscapingJump = (
     value: unknown,
     inNestedLoop: boolean,
     inNestedSwitch: boolean,
   ): boolean => {
     if (Array.isArray(value)) {
       return value.some((item) =>
         containsEscapingJump(item, inNestedLoop, inNestedSwitch)
       );
     }
     if (!isNode(value) || JUMP_BOUNDARIES.has(value.type)) return false;
     if (value.type === "BreakStatement") {
       return value.label !== null || (!inNestedLoop && !inNestedSwitch);
     }
     if (value.type === "ContinueStatement") {
       return value.label !== null || !inNestedLoop;
     }
     const nextLoop = inNestedLoop || LOOP_STATEMENTS.has(value.type);
     const nextSwitch = inNestedSwitch || value.type === "SwitchStatement";
     return childValuesOf(value).some((child) =>
       containsEscapingJump(child, nextLoop, nextSwitch)
     );
   };
   ```
   Call `if (containsEscapingJump(node.cases, false, false)) return false;` in
   `isReturnTerminating`.
2. Replace `textOf` + `isReadChain` usage in `placeOf` with AST-based
   `readChainText`:
   ```ts
   const readChainText = (node: Deno.lint.Node): string | undefined => {
     if (node.type === "Identifier") return node.name;
     if (
       node.type === "MemberExpression" && !node.computed &&
       node.property.type === "Identifier"
     ) {
       const object = readChainText(node.object);
       return object === undefined
         ? undefined
         : `${object}.${node.property.name}`;
     }
     return undefined;
   };
   ```
   In `placeOf`:
   ```ts
   const placeOf = (
     node: Deno.lint.Node,
     hops: number,
   ): Place | undefined => {
     const root = rootOf(node);
     const text = readChainText(node);
     if (hops === 0 || text === undefined || root.type !== "Identifier") {
       return undefined;
     }
     const binding = bindingOf(root, root.name);
     if (binding?.alias === undefined) return { scope: binding?.scope, text };
     const aliased = placeOf(binding.alias, hops - 1);
     const member = binding.member === undefined ? "" : `.${binding.member}`;
     return aliased === undefined ? undefined : {
       scope: aliased.scope,
       text: aliased.text + member + text.slice(root.name.length),
     };
   };
   ```
   Remove the now-unused `isReadChain` import and `textOf` helper so `deno lint`
   stays clean.

**Verify**:
`deno check src tests tools && deno test -A tests/statement_forms_test.ts tests/package_test.ts`
-> all tests pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures.

## Test plan

- `tests/statement_forms_test.ts`: add all jump-boundary cases (nested
  `for...of` `continue`/`break`, nested function, nested `switch` `break` vs
  `continue`, labeled `break`) and multiline/commented member-chain cases
  (direct and aliased).
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/statement_forms_test.ts` exits 0 with all new and
      existing cases passing
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/statement_forms.ts`.
- Any existing `statement-forms` test changes behavior unexpectedly.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Note the critical JS control-flow asymmetry: unlabeled `break` stops at both
  nested loops and nested `switch`, whereas unlabeled `continue` stops ONLY at
  nested loops and passes straight through a nested `switch` to an outer loop.
  Keep both flags (`inNestedLoop` and `inNestedSwitch`) separate.
