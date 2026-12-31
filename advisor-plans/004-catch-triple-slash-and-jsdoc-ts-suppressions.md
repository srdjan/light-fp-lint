# Plan 004: Catch triple-slash and JSDoc `@ts-*` suppressions in `no-unsafe-cast`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- src/rules/no_unsafe_cast.ts` If any in-scope file
> changed since this plan was written, compare the Current state excerpts
> against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

The Light FP gate relies on `deno check` proving everything the syntactic linter
cannot. Currently, `no-unsafe-cast` checks comments with
`/^\s*@ts-(ignore|expect-error|nocheck)\b/`, which misses leading `/` characters
on triple-slash comments (`/// @ts-nocheck: reason`, `/// @ts-ignore: reason`,
`/// @ts-expect-error: reason`) and leading `*` on JSDoc comments
(`/** @ts-ignore */`). Verified on Deno 2.9.10 / TypeScript 6.0.3: all of these
forms disable type checking (`deno check` exits 0) while passing `deno lint`
with zero diagnostics from both `light-fp/no-unsafe-cast` and Deno's built-in
`ban-ts-comment`.

## Current state

- `src/rules/no_unsafe_cast.ts:5`:

  ```ts
  const SUPPRESSIONS = /^\s*@ts-(ignore|expect-error|nocheck)\b/;
  ```

- `src/rules/no_unsafe_cast.ts:96-107`:

  ```ts
  Program() {
    for (const comment of context.sourceCode.getAllComments()) {
      const match = SUPPRESSIONS.exec(comment.value);
      if (!match) continue;
      context.report({
        range: comment.range,
        message: `\`@ts-${match[1]}\` switches the type checker off.`,
        hint:
          "The gate depends on `deno check` proving what the linter cannot. Fix the type instead.",
      });
    }
  },
  ```

- Measured Deno 2.9.10 `comment.type` and `comment.value`:
  - `// @ts-ignore` -> `Line`, `" @ts-ignore"`
  - `/// @ts-ignore: reason` -> `Line`, `"/ @ts-ignore: reason"`
  - `//// @ts-nocheck: reason` -> `Line`, `"// @ts-nocheck: reason"`
  - `/* @ts-ignore */` -> `Block`, `" @ts-ignore "`
  - `/** @ts-ignore */` -> `Block`, `"* @ts-ignore "`
  - `// Never write @ts-expect-error here` -> `Line`,
    `" Never write @ts-expect-error here"` (tested as allowed prose in
    `tests/data_rules_test.ts:381-387`)
- Governance constraint (`AGENTS.md`): this changes lint rule behavior and
  requires explicit user approval before execution.

## Commands you will need

| Purpose        | Command                                                                                                        | Expected on success     |
| -------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Targeted tests | `deno test -A tests/data_rules_test.ts tests/rules_test.ts`                                                    | All tests pass          |
| Typecheck      | `deno check src tests tools`                                                                                   | Exits 0                 |
| Format & lint  | `deno fmt --check && deno lint`                                                                                | Exits 0                 |
| Full suite     | `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All checks & tests pass |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/no_unsafe_cast.ts` - accept leading `/` on line comments and
  leading `*` on block comments before `@ts-(ignore|expect-error|nocheck)`
- `tests/data_rules_test.ts` - add positive and negative regression cases for
  triple-slash and JSDoc comment forms
- `advisor-plans/README.md` - update Plan 004 status row when complete

**Out of scope, do not touch even if related:**

- `src/rules/require_ignore_reason.ts` - separate rule; Deno's own linter does
  not honor block `/* deno-lint-ignore */` comments
- `README.md` - already states `no-unsafe-cast` reports comments whose body
  starts with `@ts-ignore`, `@ts-expect-error`, or `@ts-nocheck`

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(rules): catch triple-slash and jsdoc ts suppression comments`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Match leading `/` on line comments and leading `*` on block comments

In `src/rules/no_unsafe_cast.ts`, replace `SUPPRESSIONS` with explicit
comment-type-aware patterns (or one helper function):

```ts
const LINE_SUPPRESSION = /^\/*\s*@ts-(ignore|expect-error|nocheck)\b/;
const BLOCK_SUPPRESSION = /^\**\s*@ts-(ignore|expect-error|nocheck)\b/;
```

In `Program()` (`src/rules/no_unsafe_cast.ts:97-99`), select the pattern by
`comment.type`:

```ts
const pattern = comment.type === "Line" ? LINE_SUPPRESSION : BLOCK_SUPPRESSION;
const match = pattern.exec(comment.value);
```

Verify that both patterns remain strictly linear-time (`^\/*\s*` and `^\**\s*`
are disjoint character classes with zero catastrophic backtracking) and that
prose comments like `// Never write @ts-expect-error here` and
`/** Documents why @ts-ignore is banned */` still do not match.

**Verify**: `deno test -A tests/data_rules_test.ts tests/rules_test.ts` ->
existing tests pass.

### Step 2: Add regression tests in `tests/data_rules_test.ts`

Next to `tests/data_rules_test.ts:381-387`, add tests asserting:

- Reported (1 diagnostic each):
  - `/// @ts-ignore: reason\nexport const x: number = 1;`
  - `//// @ts-ignore\nexport const x: number = 1;`
  - `/// @ts-expect-error: reason\nexport const x: number = 1;`
  - `/// @ts-nocheck: reason\nexport const x: number = 1;`
  - `/* @ts-ignore */\nexport const x: number = 1;`
  - `/** @ts-ignore */\nexport const x: number = 1;`
  - `/** @ts-expect-error */\nexport const x: number = 1;`
  - `/** @ts-nocheck */\nexport const x: number = 1;`
- Not reported (0 diagnostics):
  - `/// Never write @ts-ignore here\nexport const x: number = 1;`
  - `/** Avoid @ts-ignore here */\nexport const x: number = 1;`

**Verify**: `deno test -A tests/data_rules_test.ts tests/rules_test.ts` -> exits
0, all tests pass.

### Step 3: Run full verification gate

**Verify**:
`deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0.

## Test plan

- Regression tests in `tests/data_rules_test.ts` covering `///`, `////`,
  `/* ... */`, and `/** ... */` forms of `@ts-ignore`, `@ts-expect-error`, and
  `@ts-nocheck`, plus negative prose comments with `///` and `/** ... */`.
- Verification command: `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`

## Done criteria

All must hold:

- [ ] Explicit user approval recorded for this rule change (per `AGENTS.md`)
- [ ] All new triple-slash and JSDoc regression tests pass
- [ ] `deno fmt --check && deno check src tests tools && deno lint` exits 0
- [ ] `deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
      exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 004 updated to `DONE`

## STOP conditions

Stop and report back if:

- The user has not explicitly approved executing this rule change (per
  `AGENTS.md`).
- Current-state excerpts in `src/rules/no_unsafe_cast.ts` do not match live
  code.
- Any existing file in `src/`, `examples/`, or `tests/` triggers a false
  positive on a legitimate JSDoc or triple-slash comment.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- If TypeScript ever begins honoring multiline `/**\n * @ts-ignore\n */` block
  comments inside `deno check`, extend `BLOCK_SUPPRESSION` to inspect leading
  `*` lines as well (verified on TypeScript 6.0.3 that multiline block forms are
  not honored today).
