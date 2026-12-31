# Plan 005: Normalize percent-encoding and case in `src/layer.ts`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- src/layer.ts src/rules/layer_boundary.ts` If any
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

`layer-boundary` delegates adapter detection to `isAdapterPath` in
`src/layer.ts`, which compares raw path segments case-sensitively without URL
percent-decoding. Verified end-to-end on Deno 2.9.10 (`deno lint` exit 0,
`deno check` exit 0, `deno eval` runs the imported value):
`import { secret } from "../%61dapters/http.ts"` bypasses `layer-boundary` on
every OS because Deno percent-decodes ESM specifiers, and
`import { secret } from "../Adapters/http.ts"` bypasses it on case-insensitive
filesystems (macOS APFS and Windows NTFS). Normalizing percent-encoded ASCII
bytes and matching adapter/test path conventions case-insensitively closes both
bypasses at the single authority in `src/layer.ts`.

## Current state

- `src/layer.ts` is **domain code** (no `// @light-fp adapter` header): it is
  linted by all 21 Light FP rules! In particular:
  - No `throw`/`try`, no `new`, no regex literals, no `++`, no `+=`, no
    `decodeURIComponent` (`decodeURIComponent` is NOT in `ambient-names`
    `ALLOWED_NAMES`), no C-style `for` or `while` loops (`for...of` is allowed),
    no `let f = ...` function bindings.
  - Follow the pure functional style already used in `src/layer.ts:85-124` and
    `src/git_hook.ts:80-115` (`for...of`, `String.fromCharCode`, `parseInt`,
    `slice`, `toLowerCase`).
- `src/layer.ts:85-124`:

  ```ts
  function pathWithoutDecoration(filename: string): string {
    const beforeQuery = toPosix(filename).split("?")[0] ?? "";
    return beforeQuery.split("#")[0] ?? "";
  }

  function lintableStem(filename: string): string | undefined {
    const dot = filename.lastIndexOf(".");
    if (dot === -1) return undefined;
    return LINTABLE_EXTENSIONS.includes(filename.slice(dot + 1))
      ? filename.slice(0, dot)
      : undefined;
  }

  export function isAdapterPath(
    filename: FileName,
    root: FileName | undefined,
  ): Answer {
    const segments = pathWithinRoot(pathWithoutDecoration(filename), root)
      .split("/")
      .filter(Boolean);
    const basename = segments.at(-1) ?? "";
    const stem = lintableStem(basename) ??
      (basename.includes(".") ? "" : basename);
    return stem === "main" || ADAPTER_SEGMENTS.includes(stem) ||
      segments.slice(0, -1).some((segment) =>
        ADAPTER_SEGMENTS.includes(segment)
      );
  }

  export function isTestFile(filename: FileName): Answer {
    const posix = toPosix(filename);
    const stem = lintableStem(posix);
    if (!stem) return false;
    return TEST_MARKERS.some((marker) => stem.endsWith(marker));
  }
  ```

- `src/rules/layer_boundary.ts:14-16`:

  ```ts
  export const namesAdapter = (specifier: string): boolean =>
    !/^(?:data|https?|jsr|node|npm):/.test(specifier) &&
    isAdapterPath(specifier, undefined);
  ```

- Governance constraint (`AGENTS.md`): this changes lint rule behavior and
  requires explicit user approval before execution.

## Commands you will need

| Purpose        | Command                                                                                                                            | Expected on success                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Targeted tests | `deno test -A tests/layer_test.ts tests/rules_test.ts`                                                                             | All tests pass                                            |
| Self-lint      | `deno lint`                                                                                                                        | Exits 0 (verifies `src/layer.ts` stays clean domain code) |
| Typecheck      | `deno check src tests tools`                                                                                                       | Exits 0                                                   |
| Full suite     | `deno fmt --check && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All checks & tests pass                                   |

## Scope

**In scope, the only files/directories to modify:**

- `src/layer.ts` - add pure percent-decoding for ASCII `%XX` sequences (leaving
  malformed or non-ASCII escapes intact) and case-insensitive segment/stem/ext
  matching in `isAdapterPath`, `lintableStem`, and `isTestFile`
- `tests/layer_test.ts` - add unit tests for percent-encoded paths (`%61`,
  `%2F`, `%5C`, malformed `%ZZ`) and mixed-case adapter/test paths
- `tests/rules_test.ts` - add `layer-boundary` regression cases for
  `../%61dapters/http.ts`, `../Adapters/http.ts`, `../Main.ts`, and
  `../adapters%2Fhttp.ts`
- `advisor-plans/README.md` - update Plan 005 status row when complete

**Out of scope, do not touch even if related:**

- `src/rules/layer_boundary.ts` - delegates to `isAdapterPath` (keep
  `namesAdapter` exempting `data|https?|jsr|node|npm:` — note `file:` is already
  NOT exempted, so `file:///.../adapters/http.ts` is already checked!)
- `pathWithinRoot` in `src/layer.ts` - do not alter prefix matching behavior
  unless required; keep `pathWithinRoot` tests green

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(layer): decode percent escapes and normalize case in adapter paths`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add pure domain-compliant percent-decoding in `src/layer.ts`

Because `src/layer.ts` must pass all 21 Light FP domain rules without adding new
`deno-lint-ignore` suppressions, write a small pure helper
`decodeAsciiPercent(text: string): string` using only `ALLOWED_NAMES`
(`String.fromCharCode`, `parseInt`), `for...of`, and plain arithmetic:

- Split on `"%"` (`const parts = text.split("%");`).
- Keep `parts[0]` unchanged; for each subsequent `part` in `parts.slice(1)`:
  - Read `const hex = part.slice(0, 2);`.
  - If `hex.length === 2` and both characters are in `"0123456789abcdefABCDEF"`:
    - Parse `const code = parseInt(hex, 16);`.
    - If `code >= 0x20 && code <= 0x7e` (printable ASCII, which covers all
      adapter names, `"main"`, `"/"`, `"\\"`, `"."`, and extensions): emit
      `String.fromCharCode(code) + part.slice(2)`.
    - Otherwise keep `"%" + part`.
  - Otherwise keep `"%" + part` (malformed escapes never throw).
- Join and return.

Apply `decodeAsciiPercent` inside `pathWithoutDecoration` **after** stripping
`?` query and `#` fragment, then pass the result through `toPosix` so `%5C`
(encoded backslash) and `%2F` (encoded slash) split as path separators too!

Wait: preserve the existing invariant tested in `tests/layer_test.ts:204-214`:
`?` and `#` must still be stripped **before** decoding `%3F`/`%23`, so a query
like `x.ts?v=1#adapters/y` remains non-adapter!

### Step 2: Normalize case in `lintableStem`, `isAdapterPath`, and `isTestFile`

- In `lintableStem(filename: string)`: compare
  `LINTABLE_EXTENSIONS.includes(filename.slice(dot + 1).toLowerCase())`.
- In `isAdapterPath(filename, root)`: lowercase each segment before checking
  `stem === "main"`, `ADAPTER_SEGMENTS.includes(stem)`, and
  `ADAPTER_SEGMENTS.includes(segment)` (note: `pathWithinRoot` runs before
  lowercasing so root stripping preserves existing `pathWithinRoot` behavior).
- In `isTestFile(filename)`: compare `stem.toLowerCase().endsWith(marker)`.
- Also check `src/rules/layer_boundary.ts:15`:
  `!/^(?:data|https?|jsr|node|npm):/i.test(specifier)`? Wait: keep
  `layer_boundary.ts` untouched (out of scope); scheme matching on lowercase is
  standard, and `HTTP:` isn't an adapter path bypass.

**Verify**: `deno lint && deno test -A tests/layer_test.ts` -> exits 0
(`src/layer.ts` passes all domain rules with zero new suppressions, and all
layer tests pass).

### Step 3: Add regression tests in `tests/layer_test.ts` and `tests/rules_test.ts`

1. In `tests/layer_test.ts`:
   - `isAdapterPath("../%61dapters/http.ts", undefined)` -> `true`
   - `isAdapterPath("../%41dapters/http.ts", undefined)` -> `true`
   - `isAdapterPath("../adapters%2Fhttp.ts", undefined)` -> `true`
   - `isAdapterPath("../Adapters/http.ts", undefined)` -> `true`
   - `isAdapterPath("../INFRA/db.ts", undefined)` -> `true`
   - `isAdapterPath("../Main.TS", undefined)` -> `true`
   - `isAdapterPath("../%ZZinvalid/core.ts", undefined)` -> `false` (no throw)
   - `isAdapterPath("/repo/src/core/x.ts?v=1#%61dapters/y", undefined)` ->
     `false`
   - Test file casing: `layerOf("/repo/src/domain/Foo_TEST.ts", ...)` ->
     `"adapter"`
2. In `tests/rules_test.ts` under `check("layer-boundary", [...])`:
   - `import { x } from "../%61dapters/http.ts";` -> `fires("layer-boundary")`
   - `import { x } from "../Adapters/http.ts";` -> `fires("layer-boundary")`
   - `import { x } from "../Main.ts";` -> `fires("layer-boundary")`

**Verify**:
`deno fmt --check && deno check src tests tools && deno lint && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0.

## Test plan

- Unit tests in `tests/layer_test.ts` covering percent-encoded letters, encoded
  slashes, mixed case, malformed `%` sequences, and query/fragment isolation.
- Rule tests in `tests/rules_test.ts` covering `layer-boundary` enforcement on
  percent-encoded and mixed-case adapter specifiers.
- Self-lint via `deno lint` confirming `src/layer.ts` remains pure domain code
  with zero new suppressions.

## Done criteria

All must hold:

- [ ] Explicit user approval recorded for this rule change (per `AGENTS.md`)
- [ ] `src/layer.ts` passes `deno lint` with zero new `deno-lint-ignore`
      comments
- [ ] All new tests in `tests/layer_test.ts` and `tests/rules_test.ts` pass
- [ ] `deno fmt --check && deno check src tests tools && deno task check:project-graph && deno task check:strict && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
      exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 005 updated to `DONE`

## STOP conditions

Stop and report back if:

- The user has not explicitly approved executing this rule change (per
  `AGENTS.md`).
- Current-state excerpts in `src/layer.ts` do not match live code.
- Any existing test in `tests/layer_test.ts` or `tests/rules_test.ts` asserts
  that uppercase `Adapters/` or `Main.ts` must stay in the `domain` layer.
- `deno lint` flags any new suppression or rule violation in `src/layer.ts`.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- `decodeAsciiPercent` decodes printable ASCII `%20`–`%7E`, which is sufficient
  for every ASCII adapter segment (`adapters`, `adapter`, `infra`, `scripts`,
  `bin`, `main`), separators, and lintable extensions without relying on
  `decodeURIComponent` or exception handling.
- Does not change `pathWithinRoot` case-sensitivity on Windows drive letters
  (out of scope here; can be addressed separately if Windows drive-case drift is
  reported).
