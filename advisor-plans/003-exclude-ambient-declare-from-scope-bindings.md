# Plan 003: Exclude ambient `declare` bindings from scope analysis in `src/ast.ts`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**: `git diff --stat 9b23aab -- src/ast.ts` If any
> in-scope file changed since this plan was written, compare the Current state
> excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

Ambient TypeScript declarations (`declare const`, `declare function`,
`declare class`, `declare enum`, `declare namespace`, `declare global`) emit
zero runtime bindings — at runtime, references to those names resolve straight
to the global host object. Because `collectBindings` in `src/ast.ts` records
them as local value bindings, writing
`declare const Deno: { readonly version: { readonly deno: string } };` or
`declare function fetch(url: string): Promise<unknown>;` passes both
`deno check` and `deno lint` with zero diagnostics while executing the real
global `Deno` or `fetch` at runtime. Fixing `collectBindings` closes this bypass
across `no-ambient-effects`, `ambient-names`, `no-throw`, `no-hidden-rejection`,
and `record-forms` in one place.

## Current state

- `src/ast.ts:362-386` inside `collectBindings`:

  ```ts
  case "VariableDeclaration":
    for (const declarator of value.declarations) {
      add(value.kind === "var" ? variableScope : scope, declarator.id);
    }
    break;
  case "TSDeclareFunction":
  case "TSEnumDeclaration":
    add(scope, value.id);
    break;
  case "TSModuleDeclaration":
    if (value.id.type === "Identifier") add(scope, value.id);
    break;
  case "FunctionDeclaration":
  case "FunctionExpression":
  case "ArrowFunctionExpression":
    if (value.type === "FunctionDeclaration") add(scope, value.id);
    scope = value;
    if (value.type !== "ArrowFunctionExpression") add(scope, value.id);
    for (const parameter of value.params) add(scope, parameter);
    variableScope = value.body ?? value;
    break;
  case "ClassDeclaration":
  case "ClassExpression":
    if (value.type === "ClassDeclaration") add(scope, value.id);
    scope = value;
    add(scope, value.id);
    break;
  ```

- Measured Deno 2.9.10 plugin AST behavior (load-bearing!):
  - `declare const/let/var` and `export declare const`: `VariableDeclaration`
    has `value.declare === true`.
  - `declare function` and `export declare function`: `TSDeclareFunction` has
    `value.declare === true`. A non-ambient function overload signature has
    `TSDeclareFunction` with `declare === false`, accompanied by a real
    `FunctionDeclaration` in the same scope (which already binds `value.id`).
  - `declare enum`: `TSEnumDeclaration` has `value.declare === true`.
  - `declare namespace` / `declare global` / `declare module`:
    `TSModuleDeclaration` has `value.declare === true`, **but** declarations
    nested inside its `TSModuleBlock` (`var J`, `const H`, `function I`) have
    `declare === false`! Therefore `collectBindings` must skip recursing into
    ambient `TSModuleDeclaration` subtrees completely.
  - `declare class` and `export declare class`: Deno 2.9.10 sets
    `value.declare === false` on `ClassDeclaration`, while
    `sourceCode.getText(value)` starts with `"declare "` (same workaround used
    in `src/rules/no_oo.ts:56`).
- All direct consumers of `collectBindings`:
  - `valueBindingQuery` (`src/rules/ambient_effects.ts`,
    `src/rules/ambient_names.ts`, `src/rules/no_throw.ts`,
    `src/rules/no_hidden_rejection.ts`)
  - `localBindings` (`src/rules/record_forms.ts`)
- Governance constraint (`AGENTS.md`): this changes lint rule behavior and
  requires explicit user approval before execution.

## Commands you will need

| Purpose        | Command                                                                                                                                               | Expected on success     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Targeted tests | `deno test -A tests/effects_purity_test.ts tests/ambient_names_test.ts tests/hidden_rejection_test.ts tests/record_forms_test.ts tests/rules_test.ts` | All tests pass          |
| Typecheck      | `deno check src tests tools`                                                                                                                          | Exits 0                 |
| Format & lint  | `deno fmt --check && deno lint`                                                                                                                       | Exits 0                 |
| Full suite     | `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`                                        | All checks & tests pass |

## Scope

**In scope, the only files/directories to modify:**

- `src/ast.ts` - skip ambient `declare` nodes in `collectBindings`
- `tests/effects_purity_test.ts` - add regression tests for
  `declare const Deno`, `declare function fetch`, `declare class WebSocket`,
  `declare global`
- `tests/ambient_names_test.ts` - add regression tests proving `declare const`,
  `declare function`, `declare enum`, `declare namespace` do not satisfy
  `ambient-names`
- `tests/hidden_rejection_test.ts` - add regression test for
  `declare const
  Deno` in an adapter `Promise<Result<...>>` function
- `tests/rules_test.ts` - add regression test for `declare const Promise` in
  `no-throw`
- `tests/record_forms_test.ts` - add regression test for `declare const Object`
  in `record-forms`
- `advisor-plans/README.md` - update Plan 003 status row when complete

**Out of scope, do not touch even if related:**

- `bindingOf` / `bindingIn` in `src/ast.ts` - separate helper used by
  `pure-module` and `statement-forms` (keep focused; tested separately in
  `tests/statement_forms_test.ts:352`)
- `src/rules/*` - no rule edits needed for this fix
- `README.md` - no documented limit changes (bypass was unintended)

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(ast): ignore ambient declare bindings in scope analysis`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Ignore ambient declarations in `collectBindings` (`src/ast.ts`)

In `src/ast.ts`, add a small helper inside `collectBindings`:

```ts
const isAmbientClass = (node: Deno.lint.ClassDeclaration): boolean =>
  /^declare\b/.test(sourceCode.getText(node));
```

Update the `switch (value.type)` block at `src/ast.ts:362-386`:

- `case "VariableDeclaration"`: skip binding when `value.declare` is `true`
  (`if (!value.declare) { ... }`).
- `case "TSDeclareFunction"`: do not bind `value.id` (ambient
  `declare
  function` creates no runtime binding, and non-ambient overloads
  share a `FunctionDeclaration` that already binds `value.id`).
- `case "TSEnumDeclaration"`: skip binding when `value.declare` is `true`.
- `case "TSModuleDeclaration"`: if `value.declare` is `true`, `return`
  immediately from `visit` so neither the module name nor any inner
  `VariableDeclaration`/`TSDeclareFunction` inside `declare global` /
  `declare
  namespace` / `declare module` is added. Otherwise keep adding
  `value.id` when it is an `Identifier`.
- `case "ClassDeclaration"`: skip adding `value.id` to enclosing scope and
  return (or avoid binding) when `isAmbientClass(value)` is `true`.

**Verify**:
`deno check src tests tools && deno test -A tests/robustness_test.ts` -> exits 0
with no failures.

### Step 2: Add regression tests across affected rule suites

Add failing-before-fix, passing-after-fix regression tests in:

1. `tests/effects_purity_test.ts`:
   - `declare const Deno: { readonly version: { readonly deno: string } }; export const v = (): string => Deno.version.deno;`
     -> reports `no-ambient-effects`.
   - `declare function fetch(url: string): Promise<unknown>; export const run = (url: string): Promise<unknown> => fetch(url);`
     -> reports `no-ambient-effects`.
   - `declare class WebSocket { constructor(u: string); } export const mk = (u: string): WebSocket => new WebSocket(u);`
     -> reports `no-ambient-effects`.
   - `declare global { var fetch: (u: string) => Promise<unknown>; } export const run = (u: string): Promise<unknown> => fetch(u);`
     -> reports `no-ambient-effects`.
   - Verify a real function overload with implementation
     (`function Date(x: number): number; function Date(x: number): number { return x; } export const v = (): number => Date(1);`)
     still counts as locally bound.
2. `tests/ambient_names_test.ts`:
   - `declare const Deno: unknown; export const x = Deno;` -> reports
     `ambient-names`.
   - `declare function fetch(u: string): unknown; export const x = fetch;` ->
     reports `ambient-names`.
   - `declare enum Map { A } export const x = Map;` -> reports `ambient-names`.
3. `tests/hidden_rejection_test.ts`:
   - `declare const Deno: { readTextFile: (p: string) => Promise<string> };`
     inside an adapter file with `await Deno.readTextFile(p)` in a
     `Promise<Result<...>>` function -> reports `no-hidden-rejection`.
4. `tests/rules_test.ts` (`no-throw` group):
   - `declare const Promise: { reject: (e: unknown) => Promise<never> }; export const f = (): Promise<never> => Promise.reject("x");`
     -> reports `no-throw`.
5. `tests/record_forms_test.ts`:
   - `declare const Object: { assign: (a: object, b: object) => object }; export const f = (a: object, b: object): object => Object.assign(a, b);`
     -> reports `record-forms`.

**Verify**:
`deno test -A tests/effects_purity_test.ts tests/ambient_names_test.ts tests/hidden_rejection_test.ts tests/record_forms_test.ts tests/rules_test.ts`
-> exits 0 with all tests passing.

### Step 3: Run full verification gate

**Verify**:
`deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0.

## Test plan

- Regression tests cover every ambient declaration kind (`declare const`,
  `declare function`, `declare class`, `declare enum`, `declare global`) across
  all five rules consuming `collectBindings`, plus positive preservation of a
  non-ambient function overload with a real `FunctionDeclaration`.
- Verification command: `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`

## Done criteria

All must hold:

- [ ] Explicit user approval recorded for this rule change (per `AGENTS.md`)
- [ ] All five affected rule test suites include regression cases and pass
- [ ] `deno fmt --check && deno check src tests tools && deno lint` exits 0
- [ ] `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
      exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 003 updated to `DONE`

## STOP conditions

Stop and report back if:

- The user has not explicitly approved executing this rule change (per
  `AGENTS.md`).
- Current-state excerpts in `src/ast.ts` do not match live code.
- Any existing test in `tests/` fails because it relied on an ambient `declare`
  statement shadowing a global value.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- Plans `006` and `007` depend on this plan because they share `src/ast.ts` and
  `valueBindingQuery`.
- If a future Deno version sets `ClassDeclaration.declare = true`, checking
  `value.declare || isAmbientClass(value)` keeps both paths working.
