# Plan 007: Cache prototype child keys and share per-AST binding analysis

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- src/ast.ts src/rules/no_hidden_rejection.ts src/rules/discarded_values.ts`
> If any in-scope file changed since this plan was written (expected after Plans
> 003 and 006), compare the Current state excerpts against the live code and
> ensure Plans 003 and 006 are merged before starting.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**:
  `advisor-plans/003-exclude-ambient-declare-from-scope-bindings.md`,
  `advisor-plans/006-close-shorthand-destructuring-member-bypasses.md`
- **Category**: perf
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

Measured on a 1,600-line domain file (800 comments, 400 exports) in Deno 2.9.10,
a single full-plugin run takes **393 ms**, and **~94%** of that CPU time (~370
ms) comes from six uncached reflective AST walks through `childValuesOf`:

- `record-forms`: 79.2 ms
- `ambient-names`: 71.9 ms
- `no-discarded-values`: 71.1 ms
- `no-hidden-rejection`: 66.3 ms
- `no-ambient-effects`: 65.5 ms
- `no-throw`: 64.0 ms

Every AST node in every walk calls
`Object.getOwnPropertyNames(prototype).filter(...).map(...)`, `collectBindings`
walks the exact same `Program` AST five times per file without sharing results,
and `no-hidden-rejection` eagerly walks every file in every layer (including
adapters with zero `await` statements). On medium-to-large repositories, this
overhead directly threatens editor latency and the 30-second Codex Stop hook
timeout (`hooks/hooks.json:10`). Behavior-preserving per-prototype and
per-`Program` `WeakMap` caching eliminates almost all of this overhead without
altering any rule semantics or caching anything across files.

## Current state

- `src/ast.ts:23-29` (`// @light-fp adapter`):

  ```ts
  export const childValuesOf = (value: unknown): readonly unknown[] => {
    if (typeof value !== "object" || value === null) return [];
    const prototype = Object.getPrototypeOf(value);
    return Object.getOwnPropertyNames(prototype)
      .filter((key) => !SKIPPED_KEYS.has(key))
      .map((key) => Reflect.get(value, key));
  };
  ```

- `src/ast.ts:427-451`:

  ```ts
  export const valueBindingQuery = (
    sourceCode: Deno.lint.SourceCode,
  ): (node: Deno.lint.Identifier) => boolean => {
    const scopes = new WeakMap<SyntaxNode, Set<string>>();
    collectBindings(sourceCode, (scope, name) => {
      const names = scopes.get(scope) ?? new Set<string>();
      names.add(name);
      scopes.set(scope, names);
    }, false);
    ...
  };
  ```

- `src/rules/no_hidden_rejection.ts:64-85`: calls
  `const isBound = valueBindingQuery(context.sourceCode);` eagerly inside
  `create(context)` for every file in every layer, even when the file has no
  `AwaitExpression` or `ForOfStatement` matching `HOST_APIS`.
- `src/rules/discarded_values.ts:266-272`: calls
  `const unitCalls = allowedUnitCalls(context.sourceCode.ast, context.sourceCode);`
  eagerly inside `create(context)` even when a domain/prelude file contains no
  `ExpressionStatement` inside a function body (e.g., pure type/data modules).
- Key constraint: all caches MUST be keyed on live AST/prototype objects via
  `WeakMap` (never keyed by filename or module-level string tables) so the
  editor LSP never serves stale results after edits and garbage collection
  reclaims finished ASTs automatically. Do NOT touch `src/layer.ts` (it is
  domain code and accounts for a negligible share of runtime; keeping it pure
  preserves zero-suppression domain hygiene and `Deno.cwd()` freshness).

## Commands you will need

| Purpose       | Command                                                                                                        | Expected on success     |
| ------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Typecheck     | `deno check src tests tools`                                                                                   | Exits 0                 |
| Format & lint | `deno fmt --check && deno lint`                                                                                | Exits 0                 |
| Robustness    | `deno test -A tests/robustness_test.ts`                                                                        | All tests pass          |
| Full suite    | `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All checks & tests pass |

## Scope

**In scope, the only files/directories to modify:**

- `src/ast.ts` - cache filtered child-key lists per node prototype in
  `childValuesOf`, and memoize `valueBindingQuery` per `sourceCode.ast` in a
  `WeakMap`
- `src/rules/no_hidden_rejection.ts` - initialize `isBound` lazily inside
  `check()` only after confirming `root && HOST_APIS.has(root.name)`
- `src/rules/discarded_values.ts` - compute `allowedUnitCalls` lazily on the
  first candidate `ExpressionStatement` inside a function (skipping the walk
  completely for type-only or pure expression-free modules and for statements
  already allowed by
  `AssignmentExpression`/`UpdateExpression`/`YieldExpression`/`super()`)
- `advisor-plans/README.md` - update Plan 007 status row when complete

**Out of scope, do not touch even if related:**

- `src/layer.ts` - remains pure domain code; do not add `WeakMap` or mutable
  state there
- `src/rules/module_forms.ts` and `src/rules/no_empty_statement.ts` - covered
  separately under `PERF-02`
- `src/ratchet.ts` - covered separately under `PERF-03`
- Any rule diagnostic message, hint, or behavioral contract

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `perf(ast): cache prototype child keys and share per-ast binding queries`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Cache prototype child keys in `src/ast.ts`

In `src/ast.ts`, add a `WeakMap` cache for filtered property keys per node
prototype and avoid allocating intermediate arrays on every call:

```ts
const childKeysByProto = new WeakMap<object, readonly string[]>();

const childKeysOf = (prototype: object): readonly string[] => {
  const cached = childKeysByProto.get(prototype);
  if (cached !== undefined) return cached;
  const keys = Object.getOwnPropertyNames(prototype).filter((key) =>
    !SKIPPED_KEYS.has(key)
  );
  childKeysByProto.set(prototype, keys);
  return keys;
};

export const childValuesOf = (value: unknown): readonly unknown[] => {
  if (typeof value !== "object" || value === null) return [];
  const prototype = Object.getPrototypeOf(value);
  if (prototype === null) return [];
  const keys = childKeysOf(prototype);
  const values: unknown[] = [];
  for (const key of keys) {
    values.push(Reflect.get(value, key));
  }
  return values;
};
```

(Verify `prototype === null` guard so null-prototype objects cannot throw in
`WeakMap.get`.)

**Verify**: `deno check src/ast.ts && deno test -A tests/robustness_test.ts` ->
exits 0.

### Step 2: Memoize `valueBindingQuery` per `Deno.lint.Program` in `src/ast.ts`

In `src/ast.ts`, memoize the query function on `sourceCode.ast`:

```ts
const bindingQueries = new WeakMap<
  Deno.lint.Program,
  (node: Deno.lint.Identifier) => boolean
>();

export const valueBindingQuery = (
  sourceCode: Deno.lint.SourceCode,
): (node: Deno.lint.Identifier) => boolean => {
  const cached = bindingQueries.get(sourceCode.ast);
  if (cached !== undefined) return cached;
  const scopes = new WeakMap<SyntaxNode, Set<string>>();
  collectBindings(sourceCode, (scope, name) => {
    const names = scopes.get(scope) ?? new Set<string>();
    names.add(name);
    scopes.set(scope, names);
  }, false);
  const query = (node: Deno.lint.Identifier): boolean => {
    let child: SyntaxNode = node;
    while (
      child.type !== "Program" && child.type !== "Line" &&
      child.type !== "Block"
    ) {
      const parent: SyntaxNode = child.parent;
      if (
        (parent.type !== "SwitchStatement" || parent.discriminant !== child) &&
        scopes.get(parent)?.has(node.name)
      ) return true;
      child = parent;
    }
    return false;
  };
  bindingQueries.set(sourceCode.ast, query);
  return query;
};
```

Verify empirically in `deno test` that Deno passes the same `sourceCode.ast`
object identity across rules within a single file lint (or, if `sourceCode.ast`
differs per rule in `Deno.lint.runPlugin`, check `sourceCode` identity too and
record the observation — see STOP condition!).

### Step 3: Make `no-hidden-rejection` and `no-discarded-values` lazy

1. In `src/rules/no_hidden_rejection.ts`:
   - Replace eager `const isBound = valueBindingQuery(context.sourceCode);`
     with:

     ```ts
     let isBound: ((node: Deno.lint.Identifier) => boolean) | undefined;
     ```

   - Inside `check()`, check `!root || !HOST_APIS.has(root.name)` **first**,
     then compute `(isBound ??= valueBindingQuery(context.sourceCode))(root)`.
2. In `src/rules/discarded_values.ts`:
   - Replace eager `const unitCalls = allowedUnitCalls(...)` with a lazy getter:

     ```ts
     let unitCalls: ReadonlySet<UnitUse> | undefined;
     const getUnitCalls = (): ReadonlySet<UnitUse> =>
       unitCalls ??= allowedUnitCalls(
         context.sourceCode.ast,
         context.sourceCode,
       );
     ```

   - In `ExpressionStatement(node)`, check `AssignmentExpression`,
     `UpdateExpression`, `YieldExpression`, `super()`, `void expr`, and
     `isDirective` **before** calling `getUnitCalls()`, and only invoke
     `getUnitCalls()` when
     `expression.type === "CallExpression" ||
     expression.type === "AwaitExpression"`.

**Verify**:
`deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0 with identical diagnostics on every test.

### Step 4: Measure before/after benchmark

Run an ephemeral scratch benchmark (outside the repo, e.g. in `/tmp`) linting a
1,600-line domain file (800 comments, 400 exports, 400 statements) with the full
plugin across 10 iterations and confirm a substantial reduction from the
`~393 ms/run` baseline (expected: >3x faster from prototype caching + lazy
walks + shared `valueBindingQuery`). Confirm also whether `sourceCode.ast` is
shared across rules inside `Deno.lint.runPlugin` and CLI `deno lint`.

**Verify**: Measured runtime is substantially lower than the `393 ms/run`
baseline and all 1,335+ tests pass.

## Test plan

- Existing 1,335+ tests across `tests/` verify 100% behavior preservation
  (including `tests/robustness_test.ts`, `tests/effects_purity_test.ts`,
  `tests/ambient_names_test.ts`, `tests/hidden_rejection_test.ts`,
  `tests/record_forms_test.ts`, `tests/examples_test.ts`).
- Ephemeral benchmark verifies measured speedup on a 1,600-line domain file.

## Done criteria

All must hold:

- [ ] `childValuesOf` caches filtered prototype keys via `WeakMap` and guards
      `prototype === null`
- [ ] `valueBindingQuery` memoizes per `sourceCode.ast` via `WeakMap`
- [ ] `no-hidden-rejection` and `no-discarded-values` compute their full-AST
      walks lazily only when needed
- [ ] Measured full-plugin benchmark on a 1,600-line domain file shows a
      verified speedup over the `393 ms/run` baseline
- [ ] `deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
      exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 007 updated to `DONE`

## STOP conditions

Stop and report back if:

- Plans 003 and 006 have not landed yet (avoid merge conflicts in `src/ast.ts`).
- Deno's lint runner creates a fresh `sourceCode.ast` wrapper per rule so the
  `WeakMap<Deno.lint.Program, ...>` hit rate is 0% (if so, verify whether
  `sourceCode` itself is shared, or report the finding and measure the
  prototype-cache + lazy-walk gains separately before committing to a different
  keying strategy).
- Any existing test changes diagnostic count or order.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- Follow-up: `PERF-02` (`module-forms` and `no-empty-statement` quadratic scans)
  and `PERF-03` (`ratchet.ts` `O(N^2)` dedup) are independent Wave 2 performance
  plans.
- Never key `bindingQueries` on `filename` or `sourceCode.text` in a strong
  `Map` — that would leak memory in long-running LSP sessions.
