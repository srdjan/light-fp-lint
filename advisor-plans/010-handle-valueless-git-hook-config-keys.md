# Plan 010: Handle valueless boolean Git config keys in `light-fp hook`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/git_hook.ts src/cli/hook.ts tests/git_hook_test.ts tests/hook_cli_e2e_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `7fcd968` and `2026-12-31`

## Why this matters

Git config natively supports valueless boolean keys (for example
`[hook "light-fp"]\n\tenabled\n`), which `git config --null --get-regexp` emits
as `hook.light-fp.enabled\0` (and with `--show-scope` as
`local\0hook.light-fp.enabled\0`) without a `\n` separator.

Currently `namedValue` in `src/cli/hook.ts:81-85` rejects any entry lacking
`\n`, causing both `light-fp hook status` and `light-fp hook uninstall` to fail
with exit code `1` (`failed to read hook configuration`) instead of reporting a
local `Conflict` (exit `4`) for `status` and removing the local section (exit
`0`) for `uninstall`. Representing valueless entries explicitly as
`value: undefined` fixes both commands while keeping `""` (explicit empty value
`enabled =`) distinct from `undefined` (valueless `enabled`) during the
local/effective consistency check.

## Current state

- `src/git_hook.ts` (**domain** module — linted by all 21 rules; no `new`, no
  `try/catch`, no regex literals, no `for`/`while`, no `?` optional properties
  where explicit `| undefined` is used):
  - Lines 35–39:
    ```ts
    export type HookConfigEntry = {
      readonly scope: string;
      readonly key: string;
      readonly value: string;
    };
    ```
  - Lines 139–170 (`hookState`): compares
    `observedCommand === lightFpHook.command` (`"deno lint"`) and
    `observedEvents[0] === lightFpHook.event` (`"pre-commit"`), and counts
    `otherEntries: entries.length - commands.length - events.length`.
  - `src/git_hook.ts` is internal (not exported by `src/mod.ts` or
    `src/cli/hook.ts`).
- `src/cli/hook.ts` (adapter module):
  - Lines 59–63:
    ```ts
    type ConfigEntry = Readonly<{
      key: string;
      value: string;
      scope?: string;
    }>;
    ```
  - Lines 81–104:
    ```ts
    const namedValue = (raw: string): ConfigEntry | undefined => {
      const separator = raw.indexOf("\n");
      if (separator <= 0) return undefined;
      return { key: raw.slice(0, separator), value: raw.slice(separator + 1) };
    };

    const sameConfig = (
      left: readonly ConfigEntry[],
      right: readonly ConfigEntry[],
    ): boolean => {
      const configKey = (entry: ConfigEntry): string =>
        `${entry.key}\u0000${entry.value}`;
      const a = left.map(configKey).toSorted();
      const b = right.map(configKey).toSorted();
      return a.length === b.length &&
        a.every((key, index) => key === b[index]);
    };
    ```
  - Lines 106–127 (`parseLocalEntries`, `parseScopedEntries`) call
    `namedValue(...)`.
- `tests/git_hook_test.ts` tests pure `hookState` / `decideHookAction`.
- `tests/hook_cli_e2e_test.ts` tests both `runHookCli` with `fakeGit` stubs
  (lines 470–798) and real `git` repos (lines 1–469, gated by Git >= 2.55 via
  `LIGHT_FP_REQUIRE_NAMED_HOOKS=1`).
- `tests/ratchet_test.ts` pins `SRC_BASELINE = { "src/layer.ts": 3 }` —
  `src/git_hook.ts` must continue to have 0 diagnostics.

## Commands you will need

| Purpose              | Command                                                                                                                                     | Expected on success |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Typecheck            | `deno check src tests tools`                                                                                                                | Exits 0             |
| Focused tests        | `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests/git_hook_test.ts tests/hook_cli_e2e_test.ts tests/ratchet_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                                                                                             | Exits 0             |
| Full CI verification | `deno task ci`                                                                                                                              | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/git_hook.ts` - widen `HookConfigEntry.value` to `string | undefined`
- `src/cli/hook.ts` - parse valueless Git config entries in `namedValue` and
  distinguish `undefined` vs `""` in `sameConfig`
- `tests/git_hook_test.ts` - add pure unit tests for valueless `HookConfigEntry`
  values (`enabled`, `command`)
- `tests/hook_cli_e2e_test.ts` - add `runHookCli` stub tests (valueless key
  conflict/uninstall, `undefined` vs `""` mismatch detection, empty-key
  rejection) and a real `git` repo test with `[hook "light-fp"]\n\tenabled\n`

**Out of scope, do not touch even if related:**

- `src/mod.ts` - public plugin API does not export `git_hook.ts`
- `src/cli/hook.ts` exported `GitResult`, `RunGit`, `CliResult`, `runHookCli`,
  `runGitProcess` signatures - preserve unchanged

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(hook): handle valueless boolean git config keys`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add failing tests in `tests/git_hook_test.ts` and `tests/hook_cli_e2e_test.ts`

1. In `tests/git_hook_test.ts`, add a test verifying `hookState` classifies
   valueless entries (`value: undefined`) as `Conflict`:
   - `{ scope: "local", key: "hook.light-fp.enabled", value: undefined }` ->
     `Conflict`, `ownership: "Local"`, `otherEntries: 1` (`Status` ->
     `RefuseConflict`, `Uninstall` -> `Remove`).
   - `{ scope: "local", key: "hook.light-fp.command", value: undefined }` ->
     `Conflict`, `ownership: "Local"`, `commandEntries: 1`, `otherEntries: 0`.
2. In `tests/hook_cli_e2e_test.ts`, add:
   - A `runHookCli` stub test where Git returns `hook.light-fp.enabled\0` /
     `local\0hook.light-fp.enabled\0`:
     - `status` exits `4` with `conflict:` and `other entries: 1`.
     - `install` exits `4` with `conflict:`.
     - `uninstall` calls `git config remove-section --local hook.light-fp` and
       exits `0` (`removed`).
   - A `runHookCli` stub test verifying that a valueless entry
     (`hook.light-fp.enabled\0`) and an explicit empty-string entry
     (`local\0hook.light-fp.enabled\n\0`) do NOT match in `sameConfig` (exits
     `1`, `"inconsistent Git configuration response"`).
   - A `runHookCli` stub test verifying malformed empty-key entries (`\0`,
     `\nvalue\0`) still fail with exit `1`
     (`"failed to read hook configuration"`).
   - A real-`git` E2E test (in the repo-backed suite using the existing `git`
     helper) writing `[hook "light-fp"]\n\tenabled\n` into `.git/config`,
     verifying `status` exits `4` (local conflict) and `uninstall` exits `0` and
     removes the section cleanly.

**Verify**:
`LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests/git_hook_test.ts tests/hook_cli_e2e_test.ts`
-> fails on the new valueless-key tests before implementation.

### Step 2: Update `src/git_hook.ts` and `src/cli/hook.ts`

1. In `src/git_hook.ts`:
   - Change `HookConfigEntry.value` from `readonly value: string;` to
     `readonly value: string | undefined;`.
   - Confirm `src/git_hook.ts` needs no other changes
     (`observedCommand === lightFpHook.command` and
     `observedEvents[0] === lightFpHook.event` already reject `undefined`).
2. In `src/cli/hook.ts`:
   - Change `ConfigEntry.value` from `value: string;` to
     `value: string | undefined;`.
   - Update `namedValue`:
     ```ts
     const namedValue = (raw: string): ConfigEntry | undefined => {
       if (raw.length === 0) return undefined;
       const separator = raw.indexOf("\n");
       if (separator === 0) return undefined;
       if (separator === -1) return { key: raw, value: undefined };
       return { key: raw.slice(0, separator), value: raw.slice(separator + 1) };
     };
     ```
   - Update `configKey` inside `sameConfig` so `value: undefined` is strictly
     distinct from `value: ""` and `value: "undefined"`:
     ```ts
     const configKey = (entry: ConfigEntry): string =>
       entry.value === undefined ? entry.key : `${entry.key}\n${entry.value}`;
     ```
     (Git config keys cannot contain `\n`, so omitting `\n` for `undefined` and
     including `\n` for defined strings is a lossless bijection with Git's own
     `--null` wire format.)
   - Confirm `src/cli/hook.ts` passes `deno check` under strict options
     (`exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` via
     `tests/package_test.ts`).

**Verify**:
`deno check src tests tools && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests/git_hook_test.ts tests/hook_cli_e2e_test.ts tests/ratchet_test.ts tests/package_test.ts`
-> all tests pass.

### Step 3: Run formatting and full verification gate

Run `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures and `src/git_hook.ts` stays
at 0 diagnostics.

## Test plan

- `tests/git_hook_test.ts`: pure `hookState` + `decideHookAction` coverage for
  `value: undefined`.
- `tests/hook_cli_e2e_test.ts`: `runHookCli` stub tests for valueless
  `status`/`install`/`uninstall`, `undefined` vs `""` mismatch, empty-key
  malformed output, plus a real `git` repo test with
  `[hook "light-fp"]\n\tenabled\n`.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests/git_hook_test.ts tests/hook_cli_e2e_test.ts`
      exits 0
- [ ] `tests/ratchet_test.ts` passes with `SRC_BASELINE` unchanged
      (`{ "src/layer.ts": 3 }`)
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/git_hook.ts` or `src/cli/hook.ts`.
- `src/git_hook.ts` incurs any new lint diagnostic in `tests/ratchet_test.ts` or
  `deno lint`.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- `src/git_hook.ts` is domain code — keep it free of adapter constructs (`new`,
  regex literals, `try/catch`, etc.).
- Note that `git config --null --get-regexp` also supports multi-valued keys
  (same key repeated); `sameConfig` sorts the full array of serialized entries
  so multiplicity and value presence/absence are both preserved accurately.
