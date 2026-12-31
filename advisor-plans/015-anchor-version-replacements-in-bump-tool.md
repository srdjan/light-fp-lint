# Plan 015: Replace unanchored `replaceAll` in `tools/bump.ts` with structural/anchored updates

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- tools/bump.ts deno.json .codex-plugin/plugin.json` If any
> in-scope file changed since this plan was written, compare the Current state
> excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `7fcd968` and `2026-12-31`

## Why this matters

`tools/bump.ts:46-52` currently runs `before.replaceAll(current, next)` across
`deno.json`, `README.md`, and `.codex-plugin/plugin.json`. Both `deno.json`
(`jsr:@std/assert@^1.0.0`, `jsr:@std/path@^1.0.0`) and `README.md` (lines 815
and 873) pin `@std/*` dependencies at `1.0.0`. The moment
`@srdjan/light-fp-lint` reaches `1.0.0` and bumps to `1.0.1` or `1.1.0` (or ever
shares a version number with a Deno or dependency version mentioned in prose),
`deno task bump` will silently corrupt dependency pins and unrelated prose.

Replacing unanchored `replaceAll` with targeted top-level `"version"` JSON
rewrites and anchored Light FP version replacements in `README.md` (backed by
pure exported helpers and unit tests) makes release bumps safe across all future
versions.

## Current state

- `tools/bump.ts` (adapter module, 62 lines):
  - Lines 43–57:
    ```ts
    let changed = 0;
    for (const file of FILES) {
      const path = join(root, file);
      const before = await Deno.readTextFile(path);
      const after = before.replaceAll(current, next);
      if (after === before) {
        console.warn(`${file}: no reference to ${current}`);
        continue;
      }
      await Deno.writeTextFile(path, after);
      changed += 1;
      console.log(`${file}: ${current} -> ${next}`);
    }
    ```
  - Currently executes top-level CLI side effects directly at module load
    (`Deno.args`, `Deno.exit`, `Deno.writeTextFile`), making it impossible to
    unit-test without wrapping the CLI entrypoint in `if (import.meta.main)`.
- Exact current version references across the three target files (verified at
  commit `7fcd968`):
  - `deno.json`:
    - Line 3: `"version": "0.16.0",`
    - Lines 39–40 (must NEVER be modified by bump):
      `"@std/assert": "jsr:@std/assert@^1.0.0",` and
      `"@std/path": "jsr:@std/path@^1.0.0"`
  - `.codex-plugin/plugin.json`:
    - Line 3: `"version": "0.16.0",`
  - `README.md`:
    - Line 3:
      `[![Version](https://img.shields.io/badge/version-0.16.0-blue)](deno.json)`
    - Line 64: `"plugins": ["jsr:@srdjan/light-fp-lint@^0.16.0"]`
    - Line 814: `} from "jsr:@srdjan/light-fp-lint@^0.16.0";`
    - Line 815 (must NEVER be modified):
      `import { join, relative, SEPARATOR } from "jsr:@std/path@^1.0.0";`
    - Line 873 (must NEVER be modified):
      `import { assert, assertEquals } from "jsr:@std/assert@^1.0.0";`
    - Lines 912, 913, 920:
      `$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@0.16.0/hook install|status|uninstall`
    - Line 1072:
      `` `v0.16.0` and the subjects that Git writes for merges, reverts, and fixups. ``
- `tests/package_test.ts:103-114` asserts that `README.md` contains
  `version-${config.version}-blue`,
  `jsr:@srdjan/light-fp-lint@^${config.version}`, and the three
  `jsr:@srdjan/light-fp-lint@${config.version}/hook ...` commands, and that
  `.codex-plugin/plugin.json` matches `deno.json`'s `version`.
- `deno.json` `tasks["ci:base"]` runs `deno check src tests tools`, `deno lint`,
  and `deno test -A tests`.

## Commands you will need

| Purpose              | Command                                                 | Expected on success |
| -------------------- | ------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                            | Exits 0             |
| Focused tests        | `deno test -A tests/bump_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                         | Exits 0             |
| Full CI verification | `deno task ci`                                          | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `tools/bump.ts` - replace unanchored `replaceAll` with exported pure helpers
  `rewriteJsonVersion` and `rewriteReadmeVersion`, guard CLI execution under
  `if (import.meta.main)`
- `tests/bump_test.ts` - new unit test file verifying JSON and README rewrites,
  including the `1.0.0 -> 1.1.0` collision case against `@std/assert@^1.0.0` /
  `@std/path@^1.0.0`, half-bumped repair idempotency, and real current repo
  files in-memory

**Out of scope, do not touch even if related:**

- `deno.json` - do NOT bump the actual repository version in this plan
- `README.md` - do NOT modify `README.md`
- `.codex-plugin/plugin.json` - do NOT modify manifest version

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(tools): anchor version replacements in bump script`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Refactor `tools/bump.ts` with structural JSON and anchored README rewriters

1. Add a helper `escapeRegex(text: string): string` (escaping
   `[.*+?^${}()|[\]\\]`) so prerelease versions like `1.0.0-rc.1` are safely
   escaped.
2. Export
   `rewriteJsonVersion(source: string, current: string, next: string): string`:
   - Parse `const parsed: unknown = JSON.parse(source);` and verify it is a
     non-null plain object whose own `"version"` string property equals
     `current`. If `parsed.version !== current`, return `source` unchanged
     (preserving the existing half-done repair behavior where `deno.json` may
     already read `next` while `.codex-plugin/plugin.json` still reads
     `current`!).
   - Replace only the top-level `"version"` field line (anchored to the
     `"version"` key at 2-space indent or top-level JSON line, single
     replacement, NOT global `replaceAll`):
     ```ts
     const versionField = new RegExp(
       `^([ \\t]*"version"[ \\t]*:[ \\t]*)"${escapeRegex(current)}"`,
       "m",
     );
     const updated = source.replace(versionField, `$1"${next}"`);
     ```
   - Verify structurally before returning: parse `JSON.parse(updated)`, confirm
     `after.version === next`, and confirm every other key in `after` equals the
     original `parsed` object (throw an explicit `Error` if not, so a
     malformed/unexpected JSON layout fails loudly instead of silently
     corrupting anything).
3. Export
   `rewriteReadmeVersion(source: string, current: string, next: string): string`:
   - Replace ONLY the anchored Light FP release references:
     1. Badge: `https://img.shields.io/badge/version-${current}-blue` ->
        `https://img.shields.io/badge/version-${next}-blue` (or
        `badge/version-${escaped}-blue`)
     2. JSR package specifiers:
        `new RegExp(\`(jsr:@srdjan/light-fp-lint@\\^?)${escaped}(?=[/"'\\s]|$)\`,
        "g")`->` $1${next}`
     3. Backticked release-tag example: `` `v${current}` `` -> `` `v${next}` ``
   - Confirm NONE of these match `jsr:@std/assert@^1.0.0`,
     `jsr:@std/path@^1.0.0`, Deno versions, or arbitrary prose numbers.
4. Keep `FILES` mapping each file to its rewriter:
   - `"deno.json"` -> `rewriteJsonVersion`
   - `".codex-plugin/plugin.json"` -> `rewriteJsonVersion`
   - `"README.md"` -> `rewriteReadmeVersion`
5. Wrap the CLI execution (`Deno.args`, reading/writing files, `Deno.exit`)
   inside `if (import.meta.main) { ... }` so importing `tools/bump.ts` from
   `tests/bump_test.ts` has zero side effects.
   - Make sure `tools/bump.ts` still has `// @light-fp adapter` at the top and
     passes `deno lint` and `deno check tools/bump.ts` cleanly.

**Verify**: `deno check src tests tools && deno lint tools/bump.ts` -> exits 0.

### Step 2: Add unit tests in `tests/bump_test.ts`

Create `tests/bump_test.ts` covering:

1. `rewriteJsonVersion`:
   - Bumps `"version": "1.0.0"` -> `"1.1.0"` in a `deno.json` fixture containing
     `"@std/assert": "jsr:@std/assert@^1.0.0"` and
     `"@std/path": "jsr:@std/path@^1.0.0"`, proving both `@std/*` pins remain
     `"^1.0.0"` and formatting is preserved byte-for-byte elsewhere.
   - Bumps `.codex-plugin/plugin.json` fixture cleanly.
   - Leaves a file already at `next` unchanged (supporting the documented
     half-done repair flow).
   - Handles prerelease semver (`1.0.0-rc.1` -> `1.0.0`).
2. `rewriteReadmeVersion`:
   - Bumps a README fixture from `1.0.0` to `1.1.0` containing the badge,
     `jsr:@srdjan/light-fp-lint@^1.0.0`,
     `jsr:@srdjan/light-fp-lint@1.0.0/hook install`, `` `v1.0.0` ``, AND
     `jsr:@std/path@^1.0.0` + `jsr:@std/assert@^1.0.0` + prose mentioning
     `1.0.0`: proves all Light FP references update to `1.1.0` while `@std/*`
     pins and unrelated prose stay `1.0.0`.
3. Live-repo dry-run test (in-memory only, no writes):
   - Reads the real `deno.json`, `.codex-plugin/plugin.json`, and `README.md`,
     runs `rewriteJsonVersion`/`rewriteReadmeVersion` from `config.version` to
     `"9.9.9"`, asserts zero occurrences of `config.version` remain in the three
     rewritten texts (catching any future new README reference format before a
     release!), and asserts every `tests/package_test.ts` release reference for
     `"9.9.9"` is present while `@std/assert@^1.0.0` and `@std/path@^1.0.0`
     remain intact.

**Verify**: `deno test -A tests/bump_test.ts tests/package_test.ts` -> all tests
pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures (confirm `git status` shows
only `tools/bump.ts`, `tests/bump_test.ts`, and `advisor-plans/README.md` if
updated).

## Test plan

- New file: `tests/bump_test.ts` (unit tests for `rewriteJsonVersion`,
  `rewriteReadmeVersion`, `1.0.0` collision safety, half-done idempotency,
  prerelease versions, and in-memory live-repo dry-run).
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/bump_test.ts tests/package_test.ts` exits 0
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified (`deno.json`, `README.md`,
      `.codex-plugin/plugin.json` remain unchanged)
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `tools/bump.ts`.
- The in-memory live-repo dry-run finds an unexpected version reference in
  `README.md` not covered by the anchored patterns (inspect and report before
  widening the pattern).
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- If a future release adds another version-pinned URL or command in `README.md`,
  the in-memory live-repo test in `tests/bump_test.ts` will immediately flag it
  so `rewriteReadmeVersion` stays in sync.
