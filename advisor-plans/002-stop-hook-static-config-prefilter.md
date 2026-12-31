# Plan 002: Pre-filter `deno.json` lint plugins statically in Codex Stop hook

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff --stat 9b23aab -- hooks/verify.ts hooks/hooks.json tests/agent_hook_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: `advisor-plans/001-fix-project-graph-baseline.md`
- **Category**: security
- **Planned at**: commit `9b23aab` and `2026-12-31`

## Why this matters

On Deno 2.9.10, lint plugins configured in `deno.json` execute with unrestricted
host permissions (`Deno.env`, filesystem read/write, and `Deno.Command`). Today,
`hooks/verify.ts` walks upward from Codex's `cwd` to any
`deno.json`/`deno.jsonc` and immediately spawns
`deno lint --json --config=<configPath> activationProbe` to detect whether Light
FP is enabled. Simply finishing a Codex turn inside an untrusted Deno repository
— even one that does not use `light-fp-lint` — automatically runs any plugin
listed in that repository's `lint.plugins` with full user privileges.
Pre-filtering the effective `lint.plugins` statically before spawning `deno`
eliminates arbitrary plugin execution on unrelated repositories and refuses
mixed configs containing unverified third-party plugins.

## Current state

- `hooks/hooks.json:8-10` invokes `verify.ts` with
  `deno run --quiet --allow-read --allow-run=deno "${PLUGIN_ROOT}/hooks/verify.ts"`.
- `hooks/verify.ts:66-82` discovers the nearest `deno.json` or `deno.jsonc`:

  ```ts
  const discoverConfig = async (
    cwd: string,
    capabilities: VerifyCapabilities,
  ): Promise<ConfigDiscovery> => {
    let directory = cwd;
    while (true) {
      for (const name of ["deno.json", "deno.jsonc"] as const) {
        const path = join(directory, name);
        const kind = await capabilities.fileKind(path);
        if (kind === "Failure") return { _tag: "DiscoveryFailure" };
        if (kind === "File") {
          return { _tag: "Config", directory, path };
        }
      }
      const parent = dirname(directory);
      if (parent === directory) return { _tag: "NoConfig" };
      directory = parent;
    }
  };
  ```

- `hooks/verify.ts:171-174` and `hooks/verify.ts:207-238`:

  ```ts
  const bundledConfigs: readonly string[] = [
    fileURLToPath(new URL("../deno.json", import.meta.url)),
    fileURLToPath(new URL("../deno.jsonc", import.meta.url)),
  ];
  ```

  `productionCapabilities.detectLightFp` skips probing only when
  `bundledConfigs.includes(configPath)` and otherwise immediately runs
  `new Deno.Command("deno", { args: ["lint", "--json",`--config=${configPath}`, activationProbe], cwd, ... })`.
- `tests/agent_hook_test.ts:57-83` builds temp fixtures with either `"Empty"`
  (`lint.plugins: ["./src/mod.ts"]`) or `"LightFp"`
  (`lint.plugins: [new URL("../src/mod.ts", import.meta.url).href]`).
- `tests/agent_hook_test.ts:320-346`
  (`missing PATH deno fails activation
  detection`) currently uses
  `writeLocalPluginFixture(directory, ...)` with the default `"Empty"` plugin
  and expects `DetectionFailure` when `deno` is missing from `PATH`.
- `tests/agent_hook_test.ts:388-420`
  (`effective workspace config activates
  Light FP`) places `lint.plugins` on
  the parent workspace root `deno.json` (`workspace: ["./member"]`) while
  `member/deno.json` has no `lint` key.
- `tests/agent_hook_test.ts:422-466` copies `hooks/verify.ts` and
  `hooks/activation_probe.ts` to a temp directory outside the checkout while
  `consumer/deno.json` points `lint.plugins` at the checkout's `src/mod.ts` via
  `file://` URL.
- `tools/verify_plugin.ts:75` writes
  `{ lint: { plugins: [join(installed, "src", "mod.ts")] } }` where `installed`
  is the directory containing `hooks/verify.ts` and `src/mod.ts`.
- Note: `hooks/verify.ts` is marked `// @light-fp adapter` and runs with
  `--allow-read --allow-run=deno` (no `--allow-env`, no `--allow-net`). All
  imports must stay Deno built-in (`node:path`, `node:url`) so the hook runs
  without an import map or external network fetch.

## Commands you will need

| Purpose         | Command                                             | Expected on success    |
| --------------- | --------------------------------------------------- | ---------------------- |
| Hook unit/E2E   | `deno test -A tests/agent_hook_test.ts`             | All tests pass         |
| Typecheck       | `deno check src tests tools hooks/verify.ts`        | Exits 0 with no errors |
| Format & lint   | `deno fmt --check && deno lint`                     | Exits 0                |
| Full test suite | `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` | All tests pass         |

## Suggested executor toolkit

- Inspect `tests/agent_hook_test.ts:57-109` and
  `tests/agent_hook_test.ts:288-517` before editing `hooks/verify.ts` to
  preserve all redaction and protocol invariants.
- Keep all responses redacted: never leak file paths, plugin specifiers, config
  contents, or stderr text into `StopResponse`.

## Scope

**In scope, the only files/directories to modify:**

- `hooks/verify.ts` - add JSONC parsing, workspace-aware static `lint.plugins`
  inspection, and trusted-plugin gating prior to spawning `deno lint`
- `tests/agent_hook_test.ts` - update the `"Empty"` missing-`PATH` test fixture
  to use a trusted Light FP specifier, update the copied-hook partial-rule test
  so the installed plugin matches its sibling `src/mod.ts` (or equivalent), and
  add security regression tests proving untrusted plugins never execute
- `README.md` - add one concise sentence under "Agent integration" documenting
  that the Stop hook runs `deno lint` only when effective `lint.plugins` names
  only trusted Light FP plugin entries
- `advisor-plans/README.md` - update Plan 002 status row when complete

**Out of scope, do not touch even if related:**

- `hooks/hooks.json` - permissions stay `--allow-read --allow-run=deno`
- `hooks/activation_probe.ts` - unchanged
- `src/*` - plugin rules are untouched
- `tools/verify_plugin.ts` - verify compatibility without changing it

## Git/workflow guidance

- Branch name: work directly on local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `fix(hook): prefilter deno lint plugins before running stop probe`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Add pure JSONC parser and plugin trust classifier to `hooks/verify.ts`

1. Implement a small, self-contained, zero-dependency JSONC stripper in
   `hooks/verify.ts` (handling double-quoted strings with escapes, `//` line
   comments, `/* ... */` block comments, and trailing commas before `}` or `]`,
   without using external packages) followed by `JSON.parse`.
2. Define the canonical bundled plugin path next to `verify.ts`:

   ```ts
   const bundledPlugin = fileURLToPath(
     new URL("../src/mod.ts", import.meta.url),
   );
   ```

3. Implement
   `isTrustedLightFpPlugin(specifier: string, configDir: string, realPath: (path: string) => Promise<string | undefined>): Promise<boolean>`:
   - Return `true` for JSR specifiers matching exact package identity:
     `/^jsr:@srdjan\/light-fp-lint(?:@[^/\s]+)?$/` (no subpath, no arbitrary
     scopes).
   - For local paths (`./...`, `../...`, `/...`, Windows drive paths) or `file:`
     URLs, resolve relative to `configDir` (via `fileURLToPath` or
     `resolve(configDir, specifier)`), canonicalize both the candidate and
     `bundledPlugin` with `Deno.realPath` (falling back to normalized path if
     `realPath` fails), and return `true` **only** when they match exactly.
   - Return `false` for every other specifier (including bare specifiers,
     `https:`, `npm:`, other `jsr:` packages, and any other local file).

**Verify**: `deno check hooks/verify.ts` -> exits 0.

### Step 2: Walk workspace-aware effective `lint.plugins` before spawning `deno`

1. In `hooks/verify.ts`, add a static preflight helper
   `inspectConfigPlugins(configPath: string, readTextFile, fileKind, realPath)`:
   - Read and parse `configPath` (failing closed as `"Failure"` on unreadable or
     invalid JSONC).
   - Collect `lint.plugins` entries (if `lint.plugins` exists and is not an
     array of strings, fail closed as `"Failure"`).
   - Walk upward to parent directories looking for an enclosing `deno.json` or
     `deno.jsonc` whose `workspace` array (strings) or `workspace.members`
     contains the child directory (check resolved/canonical path equality or
     child containment matching Deno workspace rules). If found, merge/inherit
     its `lint.plugins` (and keep walking if nested, stopping at filesystem
     root).
   - Evaluate the collected `(specifier, ownerConfigDir)` pairs:
     - If no entry is a trusted Light FP plugin -> return `"Inactive"` **without
       invoking `deno`**.
     - If at least one entry is a trusted Light FP plugin AND **any** entry is
       NOT a trusted Light FP plugin -> return `"UntrustedPlugin"` (do **not**
       spawn `deno lint`!).
     - Otherwise (every entry is a trusted Light FP plugin) -> return
       `"Trusted"` so `detectLightFp` runs the existing `activationProbe` check
       (or shortcuts for `bundledConfigs` using canonical `realPath` comparison)
       and `runLint` runs `deno lint`.
2. Map `"UntrustedPlugin"` to a fail-closed, redacted `StopResponse`:

   ```ts
   {
     continue: false,
     stopReason:
       "Light FP validation skipped automatic deno lint because the configuration declares additional unverified lint plugins. Run deno lint manually after reviewing them.",
   }
   ```

   Ensure the message contains zero file paths, config text, or plugin names.

**Verify**: `deno check hooks/verify.ts tests/agent_hook_test.ts` -> exits 0.

### Step 3: Update existing fixtures and add security regression tests

In `tests/agent_hook_test.ts`:

1. Update `agent hook: missing PATH deno fails activation detection` to pass
   `"LightFp"` to `writeLocalPluginFixture` (since an `"Empty"` non-Light-FP
   plugin now safely returns `{}` without ever looking for `deno`).
2. Update `agent hook: any enabled Light FP rule proves activation` so the
   copied hook directory has a matching `src/mod.ts` (or runs against the repo's
   own `verify.ts` / symlinks `src`) so the bundled-plugin canonical path check
   matches the installed layout tested by `tools/verify_plugin.ts`.
3. Add three security regression tests using a marker file written by a hostile
   local plugin (e.g., `Deno.writeTextFileSync(markerPath, "RAN")` inside
   `./evil.ts`):
   - **Untrusted plugin only** (`lint.plugins: ["./evil.ts"]`): `verifyStop`
     returns `{}` and `markerPath` does **not** exist.
   - **Mixed trusted + untrusted plugins**
     (`lint.plugins: [lightFpUrl,
     "./evil.ts"]`): `verifyStop` returns
     `{ continue: false, stopReason: ... }` redacted (no paths or `"evil.ts"`),
     and `markerPath` does **not** exist.
   - **JSONC config with comments & trailing commas** enabling Light FP:
     activates and blocks violations cleanly.
   - **Workspace member with untrusted plugin in root or member**: refuses
     execution and `markerPath` does **not** exist.

**Verify**: `deno test -A tests/agent_hook_test.ts` -> all tests pass, including
the new security regression tests.

### Step 4: Document the security boundary in `README.md`

Under `## Agent integration` in `README.md`, add one concise sentence stating
that the Stop hook inspects `deno.json`/`deno.jsonc` statically first and runs
`deno lint` only when `lint.plugins` names trusted Light FP entries with no
additional unverified plugins.

**Verify**:
`deno fmt --check && deno lint && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`
-> exits 0, all tests pass.

## Test plan

- New tests in `tests/agent_hook_test.ts`:
  - Untrusted local plugin in `deno.json` is never executed (verified via
    side-effect marker file absence) and returns `{}`.
  - Mixed Light FP + untrusted local plugin is never executed and fails closed
    with redacted `continue: false`.
  - JSONC config with comments and trailing commas activates Light FP.
  - Workspace root inheriting Light FP still activates; workspace root or member
    declaring an untrusted plugin never executes it.
  - `jsr:@srdjan/light-fp-lint@^0.16.0` is accepted by the pure trust classifier
    unit test while `jsr:@evil/light-fp-lint`, `npm:evil`, `https://...`, and
    `./evil.ts` are rejected.
- Verification command:
  `deno test -A tests/agent_hook_test.ts && LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests`

## Done criteria

All must hold:

- [ ] `deno test -A tests/agent_hook_test.ts` exits 0 with all existing and new
      security regression tests passing
- [ ] A hostile `./evil.ts` lint plugin in a temp repo (alone or alongside Light
      FP) never executes during `verify.ts`
- [ ] `deno fmt --check && deno check src tests tools hooks/verify.ts && deno lint`
      exits 0
- [ ] `LIGHT_FP_REQUIRE_NAMED_HOOKS=1 deno test -A tests` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] `advisor-plans/README.md` status row for Plan 002 updated to `DONE`

## STOP conditions

Stop and report back if:

- Current-state excerpts in `hooks/verify.ts` or `tests/agent_hook_test.ts` do
  not match live code.
- Deno's workspace config inheritance semantics (e.g., workspace globs or
  `package.json` workspaces) create an ambiguity not resolvable cleanly without
  introducing a new dependency.
- `tests/package_test.ts` fails due to hook manifest or README assertions.
- A step's verification fails twice after reasonable local correction.

## Maintenance notes

- If the Stop hook is ever changed to allow user-trusted custom plugins, gate
  that behind an explicit user-owned allowlist outside the repository (never
  configured inside the untrusted repo itself).
- Deferred follow-up: `SEC-09` (bounding `Deno.stdin.readable` byte size in
  `hooks/verify.ts:256`) can be folded in as a small follow-up plan or added
  once approved.
- Run `deno task verify:plugin` whenever Codex CLI is available on the host to
  end-to-end verify the installed plugin cache layout.
