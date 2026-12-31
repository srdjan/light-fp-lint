# Plan 016: Replace `O(N^2)` deduplication and guard prototype keys in `src/ratchet.ts`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/ratchet.ts tests/ratchet_test.ts` If any in-scope
> file changed since this plan was written, compare the Current state excerpts
> against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `7fcd968` and `2026-12-31`

## Why this matters

`deltas()` in `src/ratchet.ts:56-66` currently has two issues:

1. It deduplicates the union of `baseline` and `current` keys with
   `.filter((file, index, all) => all.indexOf(file) === index)`, which is
   `O(N^2)` (measured **15.01 ms** at 5,000 files and scaling quadratically for
   larger monorepos). Sorting first and deduplicating adjacent entries drops
   this to `O(N log N)`.
2. It reads `baseline[file] ?? 0` and `current[file] ?? 0` without
   `Object.hasOwn`. If a baseline or measurement ever contains a key present on
   `Object.prototype` (such as `"toString"` or `"constructor"`) on one side and
   not the other, `baseline[file]` resolves to an inherited function instead of
   `0`, corrupting the `FileDelta` and comparison.

Because `src/ratchet.ts` is a **domain** module (and `tests/ratchet_test.ts`
pins `SRC_BASELINE = { "src/layer.ts": 3 }`), the fix must stay 100% pure domain
code with zero lint violations and compile cleanly under
`noUncheckedIndexedAccess: true` (checked by `tests/package_test.ts`).

## Current state

- `src/ratchet.ts` (**domain** module, 103 lines — linted by all 21 rules; zero
  diagnostics required):
  - Lines 56–66:
    ```ts
    function deltas(
      baseline: Baseline,
      current: Baseline,
    ): readonly FileDelta[] {
      return [...Object.keys(baseline), ...Object.keys(current)]
        .filter((file, index, all) => all.indexOf(file) === index)
        .toSorted()
        .map((file) => ({
          file: file,
          was: baseline[file] ?? 0,
          now: current[file] ?? 0,
        }))
        .filter((d) => d.was !== d.now);
    }
    ```
  - Note on domain rules in `src/ratchet.ts`:
    - No `new` (so do NOT use `new Set(...)`!).
    - No `for`/`while`, no mutation, explicit property names (`file: file`),
      explicit parameter/return types on exported functions.
    - `Object.hasOwn(record, key)` IS permitted in domain code (and explicitly
      recommended by `function-forms`).
  - **Strict-typing note (`tests/package_test.ts`)**: `src/mod.ts` re-exports
    `src/ratchet.ts` and is checked with `noUncheckedIndexedAccess: true` and
    `exactOptionalPropertyTypes: true`. Under `noUncheckedIndexedAccess: true`,
    `baseline[file]` still has type `number | undefined` even inside
    `Object.hasOwn(baseline, file) ? ... : 0`, so write
    `Object.hasOwn(record, key) ? (record[key] ?? 0) : 0`.
- `tests/ratchet_test.ts` (151 lines) tests `measure`, `compare`, `explain`, and
  enforces `SRC_BASELINE = { "src/layer.ts": 3 }`.

## Commands you will need

| Purpose              | Command                                                    | Expected on success |
| -------------------- | ---------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                               | Exits 0             |
| Focused tests        | `deno test -A tests/ratchet_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                            | Exits 0             |
| Full CI verification | `deno task ci`                                             | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/ratchet.ts` - sort before adjacent deduplication and add
  `Object.hasOwn`-guarded lookup helper in `deltas`
- `tests/ratchet_test.ts` - add regression tests for `Object.prototype` key
  names (`toString`, `constructor`, `valueOf`) and large-baseline dedup
  correctness

**Out of scope, do not touch even if related:**

- `src/mod.ts` - public ratchet exports remain unchanged
- `tests/ratchet_test.ts` `SRC_BASELINE` constant - must remain
  `{ "src/layer.ts": 3 }`

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `perf(ratchet): use sorted dedup and Object.hasOwn lookups`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing regression tests in `tests/ratchet_test.ts`

Add tests in `tests/ratchet_test.ts`:

1. Prototype-property key names on only one side of `compare`:
   - `compare({}, { toString: 2, constructor: 0 })` ->
     `{ _tag: "Regressed", files: [{ file: "toString", was: 0, now: 2 }] }` (and
     `constructor: 0` against missing baseline is unchanged, NOT a delta against
     `Object.prototype.constructor`!).
   - `compare({ toString: 2, valueOf: 0 }, { "a.ts": 0 })` ->
     `{ _tag: "Improved", files: [{ file: "toString", was: 2, now: 0 }] }` (and
     `valueOf: 0` missing from `current` is unchanged, NOT compared against
     `Object.prototype.valueOf`!).
2. Duplicate keys across baseline and current stay sorted and deduplicated
   cleanly (e.g. a multi-thousand-entry baseline + current fixture confirming
   exact delta results in milliseconds).

**Verify**: `deno test -A tests/ratchet_test.ts` -> fails on the
prototype-property tests before implementation (`was` or `now` evaluates to
`Object.prototype.toString` / `Object.prototype.constructor` instead of `0`).

### Step 2: Update `deltas` in `src/ratchet.ts`

Add a small pure helper and update `deltas`:

```ts
function countOf(counts: Baseline, file: string): number {
  return Object.hasOwn(counts, file) ? (counts[file] ?? 0) : 0;
}

function deltas(baseline: Baseline, current: Baseline): readonly FileDelta[] {
  return [...Object.keys(baseline), ...Object.keys(current)]
    .toSorted()
    .filter((file, index, all) => index === 0 || all[index - 1] !== file)
    .map((file) => ({
      file: file,
      was: countOf(baseline, file),
      now: countOf(current, file),
    }))
    .filter((d) => d.was !== d.now);
}
```

Confirm:

- Pure domain code (no `new`, no `for`, no mutation, explicit field names).
- Under `noUncheckedIndexedAccess: true`: `counts[file] ?? 0` narrows to
  `number`, and `all[index - 1] !== file` compares `string | undefined` with
  `string` cleanly without any type error.

**Verify**:
`deno check src tests tools && deno test -A tests/ratchet_test.ts tests/package_test.ts`
-> all tests pass, including `tests/ratchet_test.ts`'s `SRC_BASELINE` check and
`tests/package_test.ts`'s strict compiler-options check.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures.

## Test plan

- `tests/ratchet_test.ts`: `Object.prototype` keys (`toString`, `constructor`,
  `valueOf`) present on only baseline or only current, plus multi-thousand-file
  comparison verifying sorted, deduplicated deltas.
- `tests/package_test.ts`: verifies `src/ratchet.ts` under
  `noUncheckedIndexedAccess: true` and `exactOptionalPropertyTypes: true`.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/ratchet_test.ts tests/package_test.ts` exits 0
- [ ] `SRC_BASELINE` in `tests/ratchet_test.ts` remains `{ "src/layer.ts": 3 }`
      (0 diagnostics in `src/ratchet.ts`)
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/ratchet.ts`.
- `src/ratchet.ts` incurs any new lint diagnostic in `deno lint` or
  `tests/ratchet_test.ts`.
- `tests/package_test.ts` fails under `noUncheckedIndexedAccess: true`.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Keep `src/ratchet.ts` free of adapter constructs (`new Set`, `for` loops,
  etc.); sorted adjacent deduplication keeps `O(N log N)` performance while
  staying 100% compliant with all 21 domain rules.
