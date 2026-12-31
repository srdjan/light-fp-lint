# Plan 008: Unwrap optional-chain and TS wrappers in `no-hidden-rejection`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/no_hidden_rejection.ts tests/hidden_rejection_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `7fcd968` and `2026-12-31`

> **Approval gate (`AGENTS.md`)**: This plan changes lint rule behavior
> (`light-fp/no-hidden-rejection`). Confirm explicit user approval before
> executing.

## Why this matters

`no-hidden-rejection` protects `Promise<Result<...>>` functions (especially
adapters, where no other effect rule runs) from awaiting unhandled rejections
from `Deno`, `fetch`, or `crypto`. Currently, `chainRoot` stops at any optional
chain (`ChainExpression`) or TypeScript assertion/satisfaction wrapper
(`TSAsExpression`, `TSSatisfiesExpression`, `TSTypeAssertion`,
`TSNonNullExpression`), and short-circuits on _any_ `.catch()`/`.then(ok, err)`
anywhere inside a chain rather than requiring the outermost awaited call to
handle rejection.

As a result, `await Deno?.readTextFile(p)`, `await fetch(u)!`,
`await (fetch(u) as Promise<Response>)`, and
`await fetch(u).catch(fallback).then(r => r.json())` all silently pass without a
diagnostic even though they can still reject out of a `Promise<Result<...>>`
function. Unwrapping expression wrappers and checking rejection handling only at
the outermost awaited call closes all of those bypasses while preserving every
existing handled-chain pattern.

## Current state

- `src/rules/no_hidden_rejection.ts` (adapter module, 104 lines):
  - Lines 28–50:
    ```ts
    const handlesRejection = (call: Deno.lint.CallExpression): boolean => {
      if (call.callee.type !== "MemberExpression") return false;
      const member = memberName(call.callee);
      return member === "catch" ||
        (member === "then" && call.arguments.length > 1);
    };

    /** The name a call chain starts from, unless a link handles the rejection. */
    const chainRoot = (
      node: Deno.lint.Node,
    ): Deno.lint.Identifier | undefined => {
      switch (node.type) {
        case "Identifier":
          return node;
        case "MemberExpression":
          return chainRoot(node.object);
        case "NewExpression":
          return chainRoot(node.callee);
        case "CallExpression":
          return handlesRejection(node) ? undefined : chainRoot(node.callee);
        default:
          return undefined;
      }
    };
    ```
  - Lines 77–90 (`check`): calls `const root = chainRoot(awaited);` on
    `AwaitExpression.argument` and `ForOfStatement.right` (when `node.await`).
- Verified Deno 2.9.10 AST shapes:
  - `await Deno?.readTextFile("a")` -> `argument.type === "ChainExpression"`,
    `.expression` is `CallExpression`.
  - `await (fetch("a") as Promise<Response>)` ->
    `argument.type === "TSAsExpression"`, `.expression` is `CallExpression`.
  - `await (fetch("a") satisfies Promise<Response>)` ->
    `argument.type === "TSSatisfiesExpression"`, `.expression` is
    `CallExpression`.
  - `await (<Promise<Response>>fetch("a"))` ->
    `argument.type === "TSTypeAssertion"`, `.expression` is `CallExpression`.
  - `await fetch("a")!` -> `argument.type === "TSNonNullExpression"`,
    `.expression` is `CallExpression`.
  - `await (fetch("a").catch(() => null) as Promise<Response>)` ->
    `TSAsExpression` wrapping `CallExpression` (`.catch(...)`).
  - `await Deno.readTextFile("a")?.catch(() => "")` -> `ChainExpression`
    wrapping `CallExpression` (`.catch(...)`).
  - `await fetch("a").catch(() => null).then((r) => r?.json())` -> outer
    `CallExpression` (`.then` with 1 arg) wrapping `MemberExpression` wrapping
    inner `CallExpression` (`.catch`).
- `tests/hidden_rejection_test.ts` (135 lines) holds all unit tests for
  `no-hidden-rejection`, using `check`, `reader`, `ADAPTER`, `DOMAIN`, `fires`,
  `silent`.
- `tests/package_test.ts` verifies that `src/mod.ts` compiles under
  `noUncheckedIndexedAccess: true` and `exactOptionalPropertyTypes: true`.

## Commands you will need

| Purpose              | Command                                                             | Expected on success                                                 |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Typecheck            | `deno check src tests tools`                                        | Exits 0 with no diagnostics                                         |
| Focused tests        | `deno test -A tests/hidden_rejection_test.ts tests/package_test.ts` | All tests pass                                                      |
| Lint/format check    | `deno fmt --check && deno lint`                                     | Exits 0 with no errors                                              |
| Full CI verification | `deno task ci`                                                      | Exits 0 (all tests, coverage, graph, strict check, publish dry-run) |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/no_hidden_rejection.ts` - unwrap transparent expression wrappers
  and require outermost rejection handling
- `tests/hidden_rejection_test.ts` - add regression tests for wrappers, handled
  wrapped chains, and post-`.catch()` chains

**Out of scope, do not touch even if related:**

- `src/ast.ts` - no shared AST helper changes needed
- `src/rules/ambient_effects.ts` or other rules - unrelated to
  `no-hidden-rejection`
- `README.md` or `docs/findings.md` - handled separately once Wave 2 is decided

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): unwrap wrappers and check outermost catch in no-hidden-rejection`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/hidden_rejection_test.ts`

Add test cases to `check("no-hidden-rejection", [...])` in
`tests/hidden_rejection_test.ts` covering:

- Reported (`fires("no-hidden-rejection")`):
  - `await Deno?.readTextFile(path)` (`ChainExpression`)
  - `await (fetch(path) as Promise<Response>)` (`TSAsExpression`)
  - `await (fetch(path) satisfies Promise<Response>)` (`TSSatisfiesExpression`)
  - `await (<Promise<Response>>fetch(path))` (`TSTypeAssertion`)
  - `await fetch(path)!` (`TSNonNullExpression`)
  - `await (Deno?.readTextFile(path)!)` (nested wrappers)
  - `await fetch(path).catch(fallback).then((r) => r.json())` (rejection handled
    before a subsequent `.then(onFulfilled)` that can reject)
  - `await fetch(path).then(ok, err).then((r) => r.json())` (two-arg `.then`
    followed by one-arg `.then`)
  - `for await (const entry of Deno?.readDir(path)!)` (`for await` with
    wrappers)
- Silent (`silent`):
  - `await (fetch(path).catch(() => null) as Promise<Response | null>)` (handled
    rejection wrapped in `as`)
  - `await Deno.readTextFile(path)?.catch(() => "")` (optional `.catch` at the
    outermost call)
  - `await fetch(path).catch(fallback).then(ok, err)` (outermost call handles
    rejection)
  - `await fetch(path)!.catch(() => null)` (non-null assertion inside chain,
    outermost `.catch` handles rejection)

**Verify**: `deno test -A tests/hidden_rejection_test.ts` -> fails on the new
reported cases before implementation.

### Step 2: Update `chainRoot` and `handlesRejection` in `src/rules/no_hidden_rejection.ts`

1. Add a helper `unwrap(node: Deno.lint.Node): Deno.lint.Node` that strips
   transparent wrapper nodes in a loop or recursion:
   - `ChainExpression` -> `node.expression`
   - `TSAsExpression` -> `node.expression`
   - `TSSatisfiesExpression` -> `node.expression`
   - `TSTypeAssertion` -> `node.expression`
   - `TSNonNullExpression` -> `node.expression` (Use an explicit
     `switch (node.type)` rather than `"expression" in node`, because Deno
     2.9.10 shares one prototype across AST nodes.)
2. Update `handlesRejection(call: Deno.lint.CallExpression): boolean` so
   `callee` is unwrapped first (`const callee = unwrap(call.callee);`), handling
   cases like `(Deno.readTextFile(p).catch)!(() => "")` cleanly without breaking
   `call.callee.type === "MemberExpression"`.
3. Split root resolution cleanly into:
   - `hostRoot(node: Deno.lint.Node): Deno.lint.Identifier | undefined` —
     unwraps transparent wrappers at every step and walks
     `MemberExpression.object`, `NewExpression.callee`, `CallExpression.callee`
     down to `Identifier` (without short-circuiting on inner `.catch()`).
   - `unhandledHostRoot(awaited: Deno.lint.Node): Deno.lint.Identifier | undefined`
     — computes `const outer = unwrap(awaited);`. If
     `outer.type === "CallExpression" && handlesRejection(outer)`, return
     `undefined`; otherwise return `hostRoot(outer)`.
4. Call `unhandledHostRoot(awaited)` inside `check` in `noHiddenRejection`.
   - Confirm `for await (const x of Deno.readDir(p)?.catch(...))` still respects
     outermost rejection handling if present and reports otherwise.
   - Note: `await Deno.readTextFile(p).catch(h).finally(cleanup)` — `outer` is
     `.finally(...)`, which is not a rejection handler (`cleanup` can reject),
     so it will be reported; confirm no existing test expects
     `.catch().finally()` to be silent (verified: none does in
     `tests/hidden_rejection_test.ts` or `examples/`).

**Verify**:
`deno check src tests tools && deno test -A tests/hidden_rejection_test.ts tests/cli_test.ts tests/examples_test.ts tests/package_test.ts`
-> all tests pass with 0 errors.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with all tests passing (including
`check:coverage`, `tools/project_graph_test.ts`, `deno lint`, `check:strict`,
`deno publish --dry-run --allow-dirty`, and
`LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`).

## Test plan

- File: `tests/hidden_rejection_test.ts`, following the existing
  `check("no-hidden-rejection", [...])` table style using `reader(...)`,
  `ADAPTER`, `fires("no-hidden-rejection")`, and `silent`.
- Cases listed in Step 1 covering all 5 wrapper types, nested wrappers,
  `for await`, wrapped `.catch()` chains, and post-`.catch()`
  `.then(onFulfilled)` chains.
- Run `deno test -A tests/hidden_rejection_test.ts` and `deno task ci`.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/hidden_rejection_test.ts` exits 0 with all new cases
      passing
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] Existing handled-chain and local-shadowing tests stay green without change
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/no_hidden_rejection.ts`.
- Any existing test in `tests/examples_test.ts`, `tests/cli_test.ts`, or
  `deno lint` on this repo starts failing unexpectedly due to a
  `.catch(...).finally(...)` or `.catch(...).then(...)` pattern in the repo or
  examples.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Do not use `"expression" in node` to detect wrappers; Deno 2.9.10 exposes AST
  fields on a single shared prototype, so always switch on `node.type`.
- Future work: if a `try` or `Promise.all([Deno.readTextFile(p)])` wrapper is
  ever added to scope, it belongs in a separate approved rule change.
