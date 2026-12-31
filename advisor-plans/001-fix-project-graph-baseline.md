# Plan 001: Fix broken `check:project-graph` baseline and wire it into CI

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- tools/project_graph_test.ts deno.json` If any
> in-scope file changed since this plan was written, compare the Current state
> excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

`deno task check:project-graph` is documented in `README.md` as one of the
repository's three project checks, but it currently fails on clean `main`
(`1
failed`). In v0.16.0, `light-fp/function-forms` began reporting exported
arrow functions that lack a return type, which now fires on the `"computed.ts"`
fixture in `tools/project_graph_test.ts`. Because `deno task ci` does not run
`tools/project_graph_test.ts`, the regression went unnoticed before release.

## Current state

- `tools/project_graph_test.ts` tests resolved runtime imports for the positive
  example inventory and for synthetic fixture modules in a temporary project.
- `tools/project_graph_test.ts:53`:

  ```ts
  "computed.ts":
    "export const load = (target: string) => import(target);",
  ```

- `tools/project_graph_test.ts:127-136`:

  ```ts
  assertEquals(
    report.diagnostics.map((
      { code, filename },
    ) => [displayPath(project, fileURLToPath(filename)), code]).toSorted(),
    [
      ["computed.ts", "light-fp/layer-boundary"],
      ["named_type.ts", "light-fp/layer-boundary"],
    ],
  );
  ```

- `deno.json:48-54`:

  ```json
  "check:coverage": "deno test -A tools/project_coverage_test.ts",
  "check:strict": "deno test -A tools/project_coverage_test.ts -- strict",
  "check:project-graph": "deno task check:coverage && deno test -A tools/project_graph_test.ts",
  "verify:plugin": "deno run -A tools/verify_plugin.ts",
  "ci:base": "deno fmt --check && deno check src tests tools && deno task check:coverage && deno lint && deno task check:strict && deno publish --dry-run --allow-dirty",
  "ci": "deno task ci:base && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests"
  ```

- `.githooks/pre-commit` checks out the staged index into a temp directory and
  runs `deno task ci`. `tools/project_graph_test.ts` uses
  `deno info --json
  --frozen-lockfile` over local example files and temporary
  fixtures and completes in ~320 ms offline.
- Convention: work on local `main`; Conventional Commit subject (enforced by
  `.githooks/commit-msg`); no `git push`.

## Commands you will need

| Purpose           | Command                                                                                                                                                                       | Expected on success                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Graph check       | `deno task check:project-graph`                                                                                                                                               | `ok \| 2 passed \| 0 failed`               |
| Typecheck         | `deno check src tests tools`                                                                                                                                                  | Exits 0 with no errors                     |
| Format & lint     | `deno fmt --check && deno lint`                                                                                                                                               | Exits 0; all files formatted and clean     |
| Local CI (no net) | `deno fmt --check && deno check src tests tools && deno task check:project-graph && deno lint && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All checks and 1,335+ tests pass           |
| Full CI           | `deno task ci`                                                                                                                                                                | Exits 0 (requires network for `--dry-run`) |

## Scope

**In scope, the only files/directories to modify:**

- `tools/project_graph_test.ts` - add explicit return type annotation to the
  `"computed.ts"` fixture so it tests dynamic `import()` without triggering
  `light-fp/function-forms`
- `deno.json` - run `deno test -A tools/project_graph_test.ts` inside `ci:base`
  after `deno task check:coverage`
- `advisor-plans/README.md` - update Plan 001 status row when complete

**Out of scope, do not touch even if related:**

- `src/rules/function_forms.ts` - the exported-arrow rule is working as intended
- `README.md` - update only if `ci:base` change contradicts docs (verified:
  `README.md` says "The checkout pre-commit hook runs full staged CI"; adding
  graph verification strengthens CI without changing standalone tasks)
- `.githooks/pre-commit` - already runs `deno task ci`

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(tools): restore project-graph test and run it in ci`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Annotate the `"computed.ts"` fixture return type

In `tools/project_graph_test.ts:53`, update the `"computed.ts"` fixture from:

```ts
"computed.ts":
  "export const load = (target: string) => import(target);",
```

to:

```ts
"computed.ts":
  "export const load = (target: string): Promise<unknown> => import(target);",
```

Keep the assertion at `tools/project_graph_test.ts:127-136` unchanged so the
test continues proving `computed.ts` triggers only `light-fp/layer-boundary`.

**Verify**: `deno task check:project-graph` -> `ok | 2 passed | 0 failed`

### Step 2: Wire `tools/project_graph_test.ts` into `deno.json` `ci:base`

In `deno.json`, update `tasks["ci:base"]` so
`deno test -A
tools/project_graph_test.ts` runs immediately after
`deno task check:coverage` (avoiding running `check:coverage` twice while
keeping `check:project-graph` self-contained):

```json
"ci:base": "deno fmt --check && deno check src tests tools && deno task check:coverage && deno test -A tools/project_graph_test.ts && deno lint && deno task check:strict && deno publish --dry-run --allow-dirty"
```

**Verify**:
`deno fmt --check && deno check src tests tools && deno task check:project-graph && deno lint && deno task check:strict`
-> exits 0 with all checks passing.

### Step 3: Run full test suite

Run the full suite with named-hook enforcement enabled to ensure no regressions
in `tests/package_test.ts` or hook tests.

**Verify**: `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` -> exits 0 with
0 failed tests.

## Test plan

- Existing test
  `resolved imports use code edges and classify their real local
  targets` in
  `tools/project_graph_test.ts` is the regression test for the fixture fix.
- Verify both `deno task check:project-graph` and `tests/package_test.ts` pass.

## Done criteria

All must hold:

- [ ] `deno task check:project-graph` exits 0 (`2 passed | 0 failed`)
- [ ] `deno fmt --check && deno check src tests tools && deno lint && deno task check:strict`
      exits 0
- [ ] `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 001 updated to `DONE`

## STOP conditions

Stop and report back if:

- Current-state excerpts in `tools/project_graph_test.ts` or `deno.json` do not
  match live code.
- `tests/package_test.ts` asserts an exact string for `tasks["ci:base"]` that
  conflicts with adding `tools/project_graph_test.ts`.
- `deno task check:project-graph` fails on any file other than `computed.ts`
  (for example, a new dependency edge in `examples/`).
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- If `README.md` later documents exact `ci:base` subcommands, note that
  `tools/project_graph_test.ts` now runs automatically in `ci:base`.
- Follow-up: `deno publish --dry-run --allow-dirty` inside `deno task ci`
  requires network access to JSR unless cached; keep offline verification
  commands documented for sandboxed runs.
