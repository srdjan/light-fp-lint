# Plan 013: Fix `no-oo` computed string keys and top-level `declare` exemptions

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/no_oo.ts tests/data_rules_test.ts` If any
> in-scope file changed since this plan was written, compare the Current state
> excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `7fcd968` and `2026-12-31`

> **Approval gate (`AGENTS.md`)**: This plan changes lint rule behavior
> (`light-fp/no-oo`). Confirm explicit user approval before executing.

## Why this matters

`no-oo` has two behavioral mismatches against its documented contract:

1. `staticKeyName` returns `undefined` whenever `node.computed` is `true`, so
   computed string-literal keys like
   `{ ["__proto__"]: {}, ["valueOf"]: () => 1 }` (in prelude, where
   `record-forms` does not run) and
   `export type T = { readonly ["valueOf"]: () => number; readonly ["then"]: () => undefined }`
   (in domain and prelude) bypass `no-oo`, even though `memberName` and
   `patternPropertyName` in `src/ast.ts` already treat computed string literals
   identically to static keys.
2. `inAmbientDeclaration` only checks `TSModuleDeclaration` with `declare`,
   omitting top-level ambient `declare interface`, `declare function`,
   `declare enum`, `declare const`/`let`/`var`, and `declare type`. As a result,
   top-level ambient declarations such as
   `declare interface Foo { clone(): this; toString(): string; }`,
   `declare function f(this: unknown): undefined;`, and `declare enum E { A }`
   trigger false positives despite the documented "Ambient declarations stay
   exempt" contract.

Accepting computed string literals in `staticKeyName` and checking ambient
`declare` flags across top-level declaration types closes both gaps.

## Current state

- `src/rules/no_oo.ts` (adapter module, 200 lines):
  - Lines 15–26:
    ```ts
    /** The name of a non-computed identifier key or string-literal key. */
    const staticKeyName = (
      node:
        | Deno.lint.Property
        | Deno.lint.TSPropertySignature
        | Deno.lint.TSMethodSignature,
    ): string | undefined => {
      if (node.computed) return undefined;
      if (node.key.type === "Identifier") return node.key.name;
      return node.key.type === "Literal" && typeof node.key.value === "string"
        ? node.key.value
        : undefined;
    };
    ```
  - Lines 48–51:
    ```ts
    const inAmbientDeclaration = (node: Deno.lint.Node): boolean =>
      context.sourceCode.getAncestors(node).some((ancestor) =>
        ancestor.type === "TSModuleDeclaration" && ancestor.declare
      );
    ```
  - Lines 129–135:
    ```ts
    TSEnumDeclaration(node) {
      report(
        node,
        "`enum` creates a runtime value and a type that disagree.",
        'Use a union of string literals: `type Status = "open" | "closed"`.',
      );
    },
    ```
- Verified Deno 2.9.10 AST behavior (probed directly):
  - `declare interface I { ... }` -> `TSInterfaceDeclaration` has
    `node.declare === true`; non-ambient `interface J` has
    `node.declare === false`.
  - `declare function g(this: unknown): void;` -> `TSDeclareFunction` has
    `node.declare === true`. **Important**: non-ambient TypeScript function
    overload signatures (`function ov(this: unknown): void;`) ALSO parse as
    `TSDeclareFunction` with `node.declare === false`, so you MUST check
    `ancestor.declare` (not merely `ancestor.type === "TSDeclareFunction"`).
  - `declare enum E { A }` -> `TSEnumDeclaration` has `node.declare === true`;
    non-ambient `enum F { A }` has `node.declare === false`.
  - `declare const x: { toString(): string };` -> `VariableDeclaration` has
    `node.declare === true`.
  - `declare type D = { toString(): string };` -> `TSTypeAliasDeclaration` has
    `node.declare === true`.
  - Computed string literals in `Property` (`{ ["__proto__"]: {} }`),
    `TSPropertySignature` (`{ readonly ["toString"]: () => string }`), and
    `TSMethodSignature` (`{ ["then"](): void }`) all have
    `node.computed === true`, `node.key.type === "Literal"`, and
    `typeof node.key.value === "string"`.
- `tests/data_rules_test.ts:349-364` tests
  `"no-oo: ambient classes stay silent"`.

## Commands you will need

| Purpose              | Command                                                                           | Expected on success |
| -------------------- | --------------------------------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                                                      | Exits 0             |
| Focused tests        | `deno test -A tests/data_rules_test.ts tests/rules_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                                   | Exits 0             |
| Full CI verification | `deno task ci`                                                                    | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/no_oo.ts` - accept computed string-literal keys in `staticKeyName`
  and exempt ambient `declare` declarations in `inAmbientDeclaration` and
  `TSEnumDeclaration`
- `tests/data_rules_test.ts` - add regression tests for computed string keys
  (`__proto__`, `valueOf`, `toString`, `toJSON`, `then`) and top-level `declare`
  exemptions (plus non-ambient overload still reported)

**Out of scope, do not touch even if related:**

- `src/ast.ts` - `no_oo.ts` owns `staticKeyName` for
  `Property | TSPropertySignature | TSMethodSignature`
- Other rules (`prefer_type_for_data.ts`, `readonly_data.ts`)

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): catch computed string keys and exempt ambient declares in no-oo`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/data_rules_test.ts`

Add tests in the `no-oo` section of `tests/data_rules_test.ts`:

1. Computed string-literal hook and `__proto__` keys are reported:
   - Domain type literal:
     `export type T = { readonly ["valueOf"]: () => number; readonly ["then"]: () => undefined };`
     -> 2 `no-oo` diagnostics.
   - Domain method signature:
     `export interface Port { ["toString"](): string; }` -> 1 `no-oo`
     diagnostic.
   - Prelude object literal:
     `// @light-fp prelude\nexport const o = { ["__proto__"]: {}, ["valueOf"]: () => 1, ["toJSON"]: () => ({}) };`
     -> 3 `no-oo` diagnostics.
   - Non-literal computed key stays silent:
     `declare const k: string;\nexport const o = { [k]: 1 };` -> 0 `no-oo`
     diagnostics.
   - Computed identifier key (`{ [valueOf]: 1 }`) stays silent (`computed: true`
     with `Identifier` key is a variable lookup, NOT the literal key
     `"valueOf"`!).
2. Top-level ambient `declare` declarations stay silent, while non-ambient
   declarations still report:
   - Silent (0 `no-oo` diagnostics):
     - `declare interface External { clone(): this; toString(): string; get value(): number; }`
     - `declare function bind(this: unknown): undefined;`
     - `declare enum ExternalStatus { Open, Closed }`
     - `declare module "pkg" { enum ExternalStatus { Open } }`
     - `declare const ext: { readonly toString: () => string };`
     - `declare type Ext = { readonly toJSON: () => string };`
   - Still reported:
     - Non-ambient overload signature:
       `function bind(this: unknown): undefined;\nfunction bind(this: unknown): undefined { return undefined; }`
       -> 2 `no-oo` diagnostics (both `this` parameters reported).
     - Non-ambient `enum Status { Open }` -> 1 `no-oo` diagnostic.
     - Non-ambient `interface Data { clone(): this; toString(): string; }` -> 2
       `no-oo` diagnostics.

**Verify**: `deno test -A tests/data_rules_test.ts` -> fails on the new
computed-key and ambient-declare cases before implementation.

### Step 2: Update `src/rules/no_oo.ts`

1. Update `staticKeyName` (`src/rules/no_oo.ts:14-26`) so computed string
   literals are recognized while computed identifiers (like `[valueOf]`) remain
   `undefined`:
   ```ts
   /** The name of an identifier key or a static/computed string-literal key. */
   const staticKeyName = (
     node:
       | Deno.lint.Property
       | Deno.lint.TSPropertySignature
       | Deno.lint.TSMethodSignature,
   ): string | undefined => {
     if (!node.computed && node.key.type === "Identifier") return node.key.name;
     return node.key.type === "Literal" && typeof node.key.value === "string"
       ? node.key.value
       : undefined;
   };
   ```
   (Matches `memberName` and `patternPropertyName` in `src/ast.ts`.)
2. Extract an `isAmbientDeclaration(node: Deno.lint.Node): boolean` helper and
   update `inAmbientDeclaration`:
   ```ts
   const isAmbientDeclaration = (node: Deno.lint.Node): boolean =>
     (node.type === "TSModuleDeclaration" ||
       node.type === "TSInterfaceDeclaration" ||
       node.type === "TSDeclareFunction" ||
       node.type === "TSEnumDeclaration" ||
       node.type === "VariableDeclaration" ||
       node.type === "TSTypeAliasDeclaration") &&
     node.declare === true;

   const inAmbientDeclaration = (node: Deno.lint.Node): boolean =>
     context.sourceCode.getAncestors(node).some(isAmbientDeclaration);
   ```
   Note: also check `ClassDeclaration` in `inAmbientDeclaration`? Remember from
   Wave 1 that Deno 2.9.10 sets `ClassDeclaration.declare === false` on
   `declare class`! So for `declare class External { clone(): this; }`, add:
   ```ts
   node.type === "ClassDeclaration" &&
     (node.declare === true ||
       /^declare\b/.test(context.sourceCode.getText(node)));
   ```
   inside `isAmbientDeclaration`, so `declare class External { clone(): this; }`
   ALSO stays silent on `TSThisType` and `this` parameter! (And `reportClass`
   can reuse `isAmbientDeclaration(node) || inAmbientDeclaration(node)`!)
3. Update `TSEnumDeclaration(node)` (`src/rules/no_oo.ts:129-135`):
   ```ts
   TSEnumDeclaration(node) {
     if (node.declare || inAmbientDeclaration(node)) return;
     report(
       node,
       "`enum` creates a runtime value and a type that disagree.",
       'Use a union of string literals: `type Status = "open" | "closed"`.',
     );
   },
   ```
4. Add a test in `tests/data_rules_test.ts` for
   `declare class External { clone(): this; }` as well to verify that ambient
   class members with `this` types stay exempt too.

**Verify**:
`deno check src tests tools && deno test -A tests/data_rules_test.ts tests/rules_test.ts tests/package_test.ts`
-> all tests pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures.

## Test plan

- `tests/data_rules_test.ts`: computed string-literal keys in object literals,
  type literals, and interfaces (plus non-literal and computed-identifier
  negative checks), top-level ambient `declare` forms (`interface`, `function`,
  `enum`, `const`, `type`, `class` with `this`), and non-ambient
  overload/enum/interface positive checks.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/data_rules_test.ts tests/rules_test.ts` exits 0
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/no_oo.ts`.
- Any existing `no-oo` test in `tests/data_rules_test.ts`,
  `tests/rules_test.ts`, or `tests/examples_test.ts` regresses.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Deno 2.9.10 parses `declare class` with `node.declare === false`, whereas
  `TSInterfaceDeclaration`, `TSDeclareFunction`, `TSEnumDeclaration`,
  `TSModuleDeclaration`, `VariableDeclaration`, and `TSTypeAliasDeclaration` set
  `node.declare === true`. Always keep the `/^declare\b/.test(...)` check for
  `ClassDeclaration`.
- Note that `tests/data_rules_test.ts` is also touched by Plans `009` and `012`;
  append tests in the `no-oo` section to avoid merge conflicts.
