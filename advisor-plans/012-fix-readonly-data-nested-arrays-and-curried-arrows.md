# Plan 012: Fix `readonly-data` autofix on `readonly T[][]` and check curried exported arrows

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/readonly_data.ts tests/data_rules_test.ts tests/fix_test.ts`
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
> (`light-fp/readonly-data`). Confirm explicit user approval before executing.

## Why this matters

`readonly-data` has two subtle gaps:

1. `export type A = { readonly xs: readonly string[][] }` reports the inner
   `string[]` without offering any autofix (`fix: []`), because `TSArrayType`
   suppresses its fix whenever `parent.type === "TSArrayType"` — even when that
   outer `TSArrayType` is already wrapped in `TSTypeOperator("readonly")` and
   therefore emits no fix of its own.
2. `function-forms` (`src/rules/function_forms.ts:68-71`) explicitly permits
   curried exported arrows whose outer arrow omits a return type
   (`export const f = (a: number) => (b: string[]): string[] => b;`), yet
   `readonly-data` calls `rememberSignature` on only the outer arrow, so mutable
   parameter and return types on the inner curried arrow escape the domain data
   policy.

Fixing both conditions makes `readonly T[][]` / `readonly T[][][]` cleanly
autofixable and aligns curried exported arrow checking with `function-forms`.

## Current state

- `src/rules/readonly_data.ts` (adapter module, 559 lines):
  - Lines 100–110 (`rememberSignature`):
    ```ts
    const rememberSignature = (signature: Signature) => {
      if (signature.returnType) dataAnnotations.add(signature.returnType);
      for (const parameter of signature.params) {
        const binding = parameter.type === "AssignmentPattern"
          ? parameter.left
          : parameter;
        if (binding.type !== "TSParameterProperty" && binding.typeAnnotation) {
          dataAnnotations.add(binding.typeAnnotation);
        }
      }
    };
    ```
  - Lines 446–470 (`TSArrayType` visitor):
    ```ts
    TSArrayType(node) {
      if (inAmbient() || !inData()) return;
      // `readonly T[]` parses as a readonly type operator wrapping the array.
      const parent = node.parent;
      if (
        parent.type === "TSTypeOperator" && parent.operator === "readonly"
      ) {
        return;
      }
      context.report({
        node,
        message: "Arrays in data types are readonly.",
        hint: "Write `readonly T[]`, and build new arrays with a spread.",
        // A `Record` element has its own insertion at the start of the array, so
        // the array fix waits for the next pass.
        ...(parent.type !== "TSArrayType" &&
          !isWrappableRecord(node.elementType) && {
          fix: (fixer) =>
            isPostfixOperand(node)
              ? fixer.replaceText(node, `(${readonlyArrayText(node)})`)
              : node.elementType.type === "TSArrayType"
              ? fixer.replaceText(node, readonlyArrayText(node))
              : fixer.insertTextBefore(node, "readonly "),
        }),
      });
    },
    ```
- `src/rules/function_forms.ts:68-71` (reference convention):
  ```ts
  // An arrow that directly returns a complete arrow states its result through it.
  function statesResult(arrow: Deno.lint.ArrowFunctionExpression): boolean {
    return arrow.returnType !== undefined ||
      (arrow.body.type === "ArrowFunctionExpression" &&
        statesResult(arrow.body));
  }
  ```
- Verified Deno 2.9.10 AST structure for nested `readonly` arrays:
  - `readonly string[][]`: outer `TSArrayType` has
    `parent.type === "TSTypeOperator"` (`operator === "readonly"`); inner
    `TSArrayType` (`string[]`) has `parent` = outer `TSArrayType`,
    `parent.parent` = `TSTypeOperator("readonly")`.
  - `readonly string[][][]`: middle `TSArrayType` (`string[][]`) has `parent` =
    outer `TSArrayType` (`parent.parent` = `TSTypeOperator("readonly")`);
    innermost `string[]` has `parent` = middle `TSArrayType` (`parent.parent` =
    outer `TSArrayType`, NOT `TSTypeOperator`), so only the middle node owns the
    replacement and there are zero overlapping edits.
- Existing tests:
  - `tests/fix_test.ts:116-130` verifies
    `"fix: only the outer nested array owns the replacement"` for `number[][]`
    and lines 329–370 test real CLI `--fix` + `deno check` convergence on nested
    arrays and tuples.
  - `tests/data_rules_test.ts:66-175` tests exported function/arrow signatures
    under `readonly-data`.

## Commands you will need

| Purpose              | Command                                                                         | Expected on success |
| -------------------- | ------------------------------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                                                    | Exits 0             |
| Focused tests        | `deno test -A tests/data_rules_test.ts tests/fix_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                                 | Exits 0             |
| Full CI verification | `deno task ci`                                                                  | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/readonly_data.ts` - emit fix on inner array when outer
  `TSArrayType` is already `readonly`, and recurse into curried arrows in
  `rememberSignature`
- `tests/data_rules_test.ts` - add tests for curried exported arrow signatures
  (2-level and 3-level, plus non-exported curried arrow exemption and explicit
  outer return type behavior)
- `tests/fix_test.ts` - add `assertFix` and real-CLI `--fix` + `deno check`
  tests for `readonly string[][]`, `readonly string[][][]`, and
  `readonly Record<string, number>[][]`

**Out of scope, do not touch even if related:**

- `src/rules/function_forms.ts` - already handles curried arrows
- `docs/findings.md` item #6 (mapped types) - separate decision, do not touch

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): autofix readonly nested arrays and check curried exported arrows`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/data_rules_test.ts` and `tests/fix_test.ts`

1. In `tests/fix_test.ts`:
   - Add `assertFix` cases for:
     - `export type A = { readonly xs: readonly string[][] };` ->
       `export type A = { readonly xs: readonly (readonly string[])[] };`
     - `export type A = { readonly xs: readonly string[][][] };` ->
       `export type A = { readonly xs: readonly (readonly (readonly string[])[])[] };`
     - `export type A = { readonly xs: readonly Record<string, number>[][] };`
       ->
       `export type A = { readonly xs: readonly (readonly Readonly<Record<string, number>>[])[] };`
   - Also include `export type ReadonlyNested = readonly string[][];` and
     `export type ReadonlyDeep = readonly string[][][];` in the real CLI
     `--fix` + `deno check` test (or a dedicated CLI test in
     `tests/fix_test.ts`).
2. In `tests/data_rules_test.ts`, add tests for curried exported arrows:
   - `export const f = (a: number) => (b: string[]): string[] => b;` reports 2
     `readonly-data` diagnostics (both `b: string[]` and return `: string[]`).
   - 3-level curried arrow
     `export const g = (a: number) => (b: string) => (c: { id: string }): number[] => [];`
     reports 2 `readonly-data` diagnostics (`id` and `number[]`).
   - Non-exported curried arrow
     `const f = (a: number) => (b: string[]): string[] => b;` reports 0
     diagnostics (matches private function policy).
   - Exported arrow with an explicit outer return type returning a function type
     `export const f = (a: number): ((b: string[]) => string[]) => (b) => b;`
     keeps callable-position exemption (0 diagnostics on the callable's internal
     parameters/return, matching existing
     `"callable annotations stay outside the data policy"` tests).
   - Exported `const` declared first then re-exported via `export { f };` with
     curried arrow also reports its inner mutable parameter and return types.

**Verify**: `deno test -A tests/data_rules_test.ts tests/fix_test.ts` -> fails
on the new `readonly T[][]` and curried arrow cases before implementation.

### Step 2: Update `src/rules/readonly_data.ts`

1. In `rememberSignature` (`src/rules/readonly_data.ts:100-110`), after
   collecting `signature.returnType` and `signature.params`:
   ```ts
   if (
     signature.type === "ArrowFunctionExpression" &&
     signature.returnType === undefined &&
     signature.body.type === "ArrowFunctionExpression"
   ) {
     rememberSignature(signature.body);
   }
   ```
   (Because `rememberSignature` is only called on exported domain declarations,
   private arrows remain untouched, and arrows with an explicit `returnType`
   stop at the outer arrow just like `statesResult` in `function_forms.ts`.)
2. In `TSArrayType` (`src/rules/readonly_data.ts:446-470`), extract a small
   readable helper or condition for whether the parent `TSArrayType` is itself
   going to own the replacement:
   ```ts
   const isReadonlyWrappedArray = (node: Deno.lint.TSArrayType): boolean =>
     node.parent.type === "TSTypeOperator" &&
     node.parent.operator === "readonly";
   ```
   - Keep the early return: `if (isReadonlyWrappedArray(node)) return;`
   - Replace `parent.type !== "TSArrayType"` with:
     `const parentOwnsFix = parent.type === "TSArrayType" && !isReadonlyWrappedArray(parent);`
   - Gate `fix` on `!parentOwnsFix && !isWrappableRecord(node.elementType)`.
     Trace:
   - `number[][]`: outer `parentOwnsFix = false` (owns fix); inner `parent` is
     outer `TSArrayType` and `!isReadonlyWrappedArray(outer)` is `true` ->
     `parentOwnsFix = true` (defers to outer; existing single-owner test
     preserved).
   - `readonly string[][]`: outer returns early; inner `parent` is outer
     `TSArrayType`, `isReadonlyWrappedArray(outer)` is `true` ->
     `parentOwnsFix = false` -> `isPostfixOperand(inner)` is `true` -> replaces
     `string[]` with `(readonly string[])`, producing
     `readonly (readonly string[])[]`.
   - `readonly string[][][]`: outer returns early; middle has
     `parentOwnsFix = false`, `isPostfixOperand(middle)` is `true`,
     `readonlyArrayText(middle)` produces `readonly (readonly string[])[]` ->
     replaces `string[][]` with `(readonly (readonly string[])[])`, producing
     `readonly (readonly (readonly string[])[])[]`; innermost has
     `parentOwnsFix = true` (defers to middle, no overlap).

**Verify**:
`deno check src tests tools && deno test -A tests/data_rules_test.ts tests/fix_test.ts tests/package_test.ts`
-> all tests pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures (including `check:coverage`,
`deno lint`, `examples_test.ts`, and `strict_profile_test.ts`).

## Test plan

- `tests/fix_test.ts`: `assertFix` + real CLI `--fix` + `deno check` for
  `readonly string[][]`, `readonly string[][][]`, and
  `readonly Record<string, number>[][]`.
- `tests/data_rules_test.ts`: 2-level and 3-level curried exported arrows,
  `export { f }` curried arrow, private curried arrow exemption, explicit outer
  callable return type exemption.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/data_rules_test.ts tests/fix_test.ts` exits 0
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] Existing `"fix: only the outer nested array owns the replacement"` test
      passes unchanged
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/readonly_data.ts`.
- Any file in `src/`, `examples/`, or `tests/` triggers an unexpected new
  `readonly-data` violation on curried exported arrows that wasn't accounted
  for.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Note that `tests/data_rules_test.ts` and `tests/fix_test.ts` are also touched
  by Plans `009` and `013`; append tests in the `readonly-data` sections to keep
  diffs clean.
