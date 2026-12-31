# Project facts and effect reach - Plan

Status: approved on 2026-12-31, option A for both decisions of
`2026-12-31-semguard-direction-proposal.md`. The labels come from that proposal:

- F1 (project facts) returns the layer of each file and each resolved import.
- E1 (effect reach) reports a strict file that refers to an effect in an
  adapter.

A strict file has the layer `domain` or `prelude`.

## Constraints

- U3 (the release of F1) is not approved. Add nothing to `src/`, to `exports`,
  or to `publish.include`.
- No unit edits another project. The trials read `preferans`, `bassmate`,
  `metadoor`, and `nextreg-demo`, or they use a scratch copy.
- Do not use `any` or a cast to it. An expected failure is a `Result` value.
- Commit only a test that states a contract and that failed against broken code.

## U1. F1 in `tools/`

Model: Sonnet. Turn budget: not measured, stop at 60 turns.

### Interface

`tools/project_facts.ts` starts with `// @light-fp adapter` and exports these
names and no others:

```ts
export type Result<T> =
  | { readonly _tag: "Ok"; readonly value: T }
  | { readonly _tag: "Err"; readonly error: string };

export type ImportTarget =
  | { readonly _tag: "File"; readonly path: string }
  | { readonly _tag: "Package"; readonly name: string }
  | { readonly _tag: "Unresolved"; readonly reason: string }
  | { readonly _tag: "Computed" };

export type ImportEdge = {
  readonly from: string;
  readonly specifier: string;
  readonly kind: "value" | "type" | "inline-type" | "data";
  readonly dynamic: boolean;
  readonly to: ImportTarget;
};

export type ProjectFile = { readonly path: string; readonly layer: Layer };

export type Project = {
  readonly root: string;
  readonly files: readonly ProjectFile[];
  readonly edges: readonly ImportEdge[];
};

export function readProject(options: {
  readonly root: string | URL;
  readonly sources: readonly string[];
}): Promise<Result<Project>>;

export function sourceFilesUnder(
  directory: string,
): Promise<Result<readonly string[]>>;
```

### Behavior

1. `root` holds the `deno.json` or `deno.jsonc` of the project. `Project.root`
   is its real path. `path` and `from` are POSIX paths relative to it.
2. An entry of `sources` is a file or a directory, relative to `root`. A
   directory gives each source file below it. The extensions are those of
   `tools/project_inventory.ts`. The walk skips `node_modules`. Files are sorted
   and occur once.
3. The result is `Err` when `sources` is empty, when an entry does not exist or
   matches no source file, or when the walk finds a symbolic link. It is also
   `Err` when a file does not parse, when `deno info` fails, or when its report
   has an unknown shape. The text names the entry or the file. One `Err` can
   hold several file names.
4. The syntax tree gives the edges, in source order, one for each occurrence.
   `Deno.lint.runPlugin` reads it. The forms are `ImportDeclaration`,
   `ExportNamedDeclaration` with a source, `ExportAllDeclaration`,
   `ImportExpression`, and `TSImportType`.
5. `kind` is `type` for `import type`, `export type`, and `import("x").T`. It is
   `inline-type` when the declaration has at least one specifier and each one
   has its own `type` keyword. It is `data` when the declaration has an import
   attribute, such as `with { type: "text" }`, because such an import runs no
   code. It is `value` for all other forms, and for each `import()`.
6. `dynamic` is true only for `import()`. A string literal and a template
   without a substitution give the specifier. Any other argument gives
   `Computed`, and `specifier` is then the source text of the argument.
7. `layer` is `layerOf(path, sourceCode)` with the relative path.
8. One run of `deno info --json --frozen-lockfile --config <config> <entry>`
   gives the targets. The entry is a temporary file that imports the file URL of
   each source file. Remove it after the run, also when the run fails. The
   working directory is the root.
9. Look up the target by file and specifier. For a `value` or `inline-type` edge
   use `code`, and then `type`. For a `type` edge use `type`, and then `code`.
   Follow `redirects`, and stop at a repeated name.
   - A `file:` target is `File` with the real path relative to the root. It can
     start with `../`.
   - A target whose module is absent or has an `error` is `Unresolved`. The same
     applies to a dependency with an `error`, and to a specifier that the report
     does not list.
   - Each other target is `Package`. Take the name before the redirects.
     `npm:ts-pattern@5/types` gives `npm:ts-pattern`, and
     `jsr:@std/assert@^1.0.0/equals` gives `jsr:@std/assert`. A `node:` or
     `https:` target keeps its full text.

These forms stay invisible, and a comment above `readProject` names them:
`new Worker(new URL(...))`, `import.meta.resolve(...)`, `require(...)`,
`/// <reference>`, and `@ts-types`.

### Tests

`tools/project_facts_test.ts` calls only `readProject`. It writes one fixture
project to a temporary directory and compares the complete `edges` and `files`
with `assertEquals`. The fixture holds each of these cases:

- `import type`, `import { type X }`, a mixed import, a side-effect import,
  `export *`, `export { type X } from`, `export type { X } from`, and
  `import("./x.ts").X` in a type.
- A static and a dynamic import of one specifier, and the same specifier in two
  declarations. Each occurrence is one edge.
- An alias to a local file, an alias that looks like a package name but names a
  local file, and `../HTTP/x.ts` for a file in `http/`. All give the same
  `File`. The case with the wrong letters applies only when the file system
  accepts it.
- `fs`, `node:fs/promises`, a JSR package through an alias, and the same package
  with a subpath.
- A missing file, an unknown bare name, `import(name)`, and a template import
  with and without a substitution.
- A JSON import, a `.tsx` file with a `jsxImportSource`, a file that starts with
  `#!`, an import through a symbolic link that is outside `sources`, and a
  target outside the root.
- A workspace member with its own import map, and an import of that member by
  name.
- One file for each layer: by header, by path, and by default.

Separate tests give an `Err` for a missing entry, for a directory without a
source file, for a file that does not parse, and for a symbolic link in
`sources`. Each asserts that the text names the cause.

### Repository check

`tools/project_graph_test.ts` uses `readProject` and keeps no resolver. Remove
`graphProblems`, `checkGraph`, and their helpers. The policy is a short function
over `Project`. It reports each edge that leaves a strict file, has a kind other
than `type`, and is neither of these:

- A `File` that is one of the checked files and has a strict layer.
- A `Package` whose name is in the allowlist.

The first test applies it to `examples/` and to the positive examples of
`projectFiles`. The second test applies it to a small fixture. The fixture
covers an adapter by header and by path, a prelude that hides an adapter, a type
import, an external module, a missing file, and a computed import.

`tools/project_inventory.ts` uses `sourceFilesUnder` and loses its own walk. It
continues to throw for a symbolic link. The tasks `ci:base` and
`check:project-graph` also run `tools/project_facts_test.ts`. Update the README
text that names `checkGraph`.

### Accepted when

`deno task ci` returns exit code 0. The implementer then breaks each of these
parts in turn, and sees the fixture test fail: the real path, the redirect, the
missing-file check, the `inline-type` kind, and the parse check.

## U2. Trial on four projects

Owner: main session. The scripts stay in `demos/semguard-direction/`.

1. **`preferans`, migration.** In a scratch copy, `check_import_boundaries.ts`
   gets its edges from F1. The table `RULES` does not change. Each of the 19
   import rules reports one forbidden import by path and by alias, and accepts
   one permitted import. The project's own tests pass. Record each test that
   needed a change.
2. **`preferans`, `metadoor`, and `nextreg-demo`, comparison.** Compare the
   edges of F1 with the edges that the project's own import reader finds.
   Explain each difference.
3. **`bassmate`, rule table.** Its Deno lint plugin has a table of 21 import
   patterns. Apply that table to the edges of F1, and compare the verdicts on
   one planted import for each pattern. The plugin leaves import cycles to
   review, so also report the cycles.
4. Record files, edges, targets by tag, and time for each project.

### Result on 2026-12-31

The trial passed on all four projects. No project file changed.

| Project        | Files |  Edges | Unresolved | Time in ms |
| -------------- | ----: | -----: | ---------: | ---------: |
| `metadoor`     | 1,826 | 11,429 |          1 |      1,836 |
| `nextreg-demo` | 1,395 | 12,274 |          1 |      1,235 |
| `preferans`    |   475 |  2,851 |          0 |        473 |
| `bassmate`     |   506 |  2,433 |          0 |        662 |

- **Oracle.** The TypeScript compiler finds the same 28,987 imports, with the
  same kinds.
- **`metadoor` and `nextreg-demo`.** F1 finds each import that their own readers
  find. Their readers also report 9 and 19 specifiers that are not imports.
- **`bassmate`.** One import was planted for each of the 21 patterns.

| Form of the import      | Its own plugin | F1       |
| ----------------------- | -------------- | -------- |
| Relative path           | 21 of 21       | 21 of 21 |
| Alias                   | 9 of 21        | 21 of 21 |
| Template in `import()`  | 0 of 21        | 21 of 21 |
| `import("x").T`         | 0 of 21        | 21 of 21 |
| Wrong letters in a path | 7 of 20        | 20 of 20 |

- **`preferans` migration.** Each of the 19 import rules reports its forbidden
  imports by path and by alias, and the project's 1,511 tests pass. The checker
  went from 424 to 339 lines, and its test from 200 to 267 lines.

The migration showed two costs. Three entries of `RULES` named a package by its
alias, and they now use the resolved name. F1 reads files and not text in
memory, so the test must write each planted import to a temporary project.

## U4. E1 in `tools/`

Model: Sonnet, after U2. Turn budget: not measured, stop at 80 turns. The
corrected probe `demos/semguard-direction/reach2_test.ts` is the reference for
the behavior and not for the style.

### Interface

`tools/effect_reach.ts` exports `EffectReport` and this function:

```ts
export function effectReach(project: Project): Promise<Result<EffectReport>>;

export type EffectReport = {
  readonly crossings: readonly {
    readonly file: string;
    readonly line: number;
    readonly declaration: string;
    readonly path: readonly string[];
    readonly effect: string;
  }[];
  readonly loads: readonly {
    readonly file: string;
    readonly module: string;
    readonly effect: string;
  }[];
  readonly direct: readonly {
    readonly declaration: string;
    readonly effect: string;
    readonly reach: number;
  }[];
  readonly outside: readonly string[];
  readonly untraced: readonly string[];
};
```

Each list is sorted. A declaration has the form `file#name`.

- **`crossings`:** a strict declaration refers to an adapter declaration that
  reaches an effect. `path` goes from that adapter declaration to the
  declaration with the effect. A reference to a host module, or to a host name
  that an adapter exports again, has only the module name in `path`.
- **`loads`:** a strict file imports a module that runs an effect on import, or
  whose own imports lead to one. Each pair of strict file and module with the
  effect gives one entry.
- **`direct`:** a strict declaration has an effect itself. `deno lint` reports
  it, or a comment suppresses it. `reach` is the number of other strict
  declarations that reach it. The effect does not spread further, but another
  crossing in the same declaration is still reported.
- **`outside`:** each package, and each file outside `project.files`, that a
  traced file uses. E1 does not look inside it. A host module such as `node:fs`
  is an effect, so it is not listed. A `data` import is not listed.
- **`untraced`:** each reference that E1 cannot resolve, as `file:line name`.

### Behavior

1. E1 traces the strict files and each file that they reach through edges of the
   kinds `value` and `inline-type`. The edges of F1 give each target. E1 does
   not run `deno info`.
2. One `runPlugin` pass per file gives the declarations, their references, and
   the effects. The effects come from the rule `noAmbientEffects`. That rule is
   silent in an adapter, so the pass puts `// @light-fp domain` before the text.
   The layer of the file still comes from F1.
3. An effect is a report of that rule inside a declaration, an `import()`, or a
   value from a host module. `Deno.errors` and `import.meta` give constants, so
   they are not effects. The rule file exports its `isHostModule` for this
   purpose. No rule behavior changes.
4. A reference is a use of a top-level declaration or of an import, by its
   binding and not by its name. A type position is not a reference.
5. The search starts at the effects and goes back along the references. It has
   no cache of partial results, so recursion gives the correct answer.

### Tests

`tools/effect_reach_test.ts` writes a control project to a temporary directory
and compares the complete report. The cases are those of
`demos/semguard-direction/control-reviews/`. The test groups and names the known
misses and the known false reports, so that a later repair changes the expected
value. The test gives an error for a project without a strict file.

`tools/effect_report.ts` prints the report of one project. The task is
`deno task report:effects <project> <source>...`. It fails when a source matches
no file. It does not fail for a finding.

### Accepted when

`deno task ci` returns exit code 0, and the control gives the exact report. On
`metadoor`, `nextreg-demo`, and `preferans`, the crossings agree with those of
the probe on the same tree, or each difference has an explanation. The report on
`bassmate` states that this project does not use the layers.

### Result on 2026-12-31

The report ran on four projects, and it changed no file. The time includes the
start of Deno.

| Project        | Strict files | Crossings | Loads | Direct | Untraced | Time |
| -------------- | -----------: | --------: | ----: | -----: | -------: | ---: |
| `metadoor`     |          436 |        48 |     7 |     23 |        0 |  5 s |
| `nextreg-demo` |          815 |        11 |     0 |    136 |        1 |  5 s |
| `preferans`    |          150 |         2 |     0 |     43 |        0 |  1 s |
| `bassmate`     |          297 |         0 |     0 |    196 |        0 |  6 s |

- **Crossings.** They agree with the probe in `nextreg-demo` and `preferans`. In
  `metadoor`, the probe has two more, and both read only `import.meta`.
- **Loads.** All 7 are one false report. `engine_registry.ts` calls a factory on
  import, and only a returned method has the effect. The trial therefore found
  no true load in any of the four projects.
- **`bassmate`.** It does not use the layers, so its files are strict only by
  default. With the layers that its own lint table states, the 16 files of its
  three music packages reach no effect. A planted import of `getConfig` in
  `packages/harmony/` passed its lint, and E1 reported it.
- **Size.** `effect_reach.ts` has about 670 lines. The estimate was 300 to 450.

The trial changed three points of the first design. `import.meta` is not an
effect, code under `if (import.meta.main)` does not run on import, and F1 has
the kind `data`.

## After the units

Report the results and ask for a decision about U3. The user classifies the
`metadoor` findings.

## Decisions on 2026-12-31

The user approved four changes:

1. **F1.** It moves to `src/` and becomes the export
   `@srdjan/light-fp-lint/project`. The user publishes it. The code is in
   `src/project_facts.ts`, and its test is `tests/project_test.ts`.
2. **E1.** It stays in `tools/`, and the list `loads` is removed, because it
   found no true case in four projects. An effect that runs on import is now a
   known miss of the control project.
3. **`metadoor`.** `answerStudioQuestion` takes the edit ID as a parameter.
4. **Finding 14.** `no-ambient-effects` reports only the effect members that an
   object pattern takes.

## Classification of E1 crossings on 2026-12-31

After `answerStudioQuestion` moved its edit ID to a parameter, `metadoor.txt`
reports 47 crossings. All 60 crossings across `metadoor`, `nextreg-demo`, and
`preferans` were inspected against live source files:

| Project        | Crossings | Defects | Accepted | Breakdown                                                                                                                         |
| -------------- | --------: | ------: | -------: | --------------------------------------------------------------------------------------------------------------------------------- |
| `metadoor`     |        47 |      19 |       28 | Defects: 13 domain/DI leaks, 6 ambient-clock (`new Date()`) leaks. Accepted: 2 excluded demo, 13 pure adapters, 13 I/O workflows. |
| `nextreg-demo` |        11 |       0 |       11 | 2 `infrastructure/persistence/` KV adapters (`node:timers`); 9 helpers under `tests/` outside `domain/` and `application/`.       |
| `preferans`    |         2 |       0 |        2 | `tests/route_http.ts` test helper wrapping `http/router.ts` (`loadAssets`, `routeHttp`).                                          |
| `bassmate`     |         0 |       0 |        0 | Does not use Light FP layers (0 crossings).                                                                                       |

- **`metadoor` defects (19 across 13 files).**
  - _6 ambient-clock leaks:_ `analyze_evidence.ts:61`,
    `create_from_starter.ts:118`, `run_generation.ts:208,229`, and
    `run_studio.ts:357` already take `nowIso: string` yet drop it inside
    `persistWorkspaceFilesUnlocked`, `recordWorkspaceEvidence`, or
    `replaceWorkspaceEvidence` (even though `publishRevisionEvidence` already
    accepts `now?: () => string`); `scaffold_write.ts:38` stamps
    `new Date().toISOString()` in `writeCodegenManifest`.
  - _3 explicit `packages/ui/domain/` leaks:_ `proof/checks.ts:493,509` read and
    replay proof artifacts directly from disk; `studio/build_report.ts:72`
    injects `effectsForRoot` for writes but reads directly with
    `Deno.readTextFile`.
  - _10 domain / incomplete-DI leaks:_ `preview.ts:403,414,666` (dynamic
    `import()`, `Deno.readTextFile`, `Deno.readDir` in an 831-line planner),
    `generation.ts:96,101` (bypasses `WorkspaceGenerationCaps`),
    `scaffold_to_disk.ts:56` (`installVendorScripts` emits `console.warn` and
    defaults `readImpl` to `Deno.readTextFile`), `effect_evidence.ts:170,171`
    (disk reads inside pure chain folding), `sign_workspace_proof.ts:63`
    (adapter wiring co-located with pure `constructSignedWorkspaceProof`), and
    `packages/semir/src/smt/check.ts:80` (hardcoded `runZ3` with no solver port
    or adapter header).
- **`metadoor` accepted cases (28 across 11 files).** 2 in
  `apps/governed-demo/auth-demo.ts` (excluded from `metadoor/deno.json` lint),
  13 in 5 pure adapter/loader files missing `// @light-fp adapter`
  (`effects_at.ts`, `inbox_load.ts`, `reconcile_trace.ts`, `seal_permit.ts`,
  `scaffold_write.ts:31`), and 13 disk/lock calls in 5 workspace I/O
  orchestrators (`canonical_reconcile.ts`, `analyze_evidence.ts`,
  `create_from_starter.ts`, `run_generation.ts`, `run_studio.ts`) kept strict to
  retain syntax rules.
- **`nextreg-demo` and `preferans` (13 of 13 accepted).** Both have zero
  crossings in enforced domain or application directories. Eleven of the 13 are
  non-`*_test.ts` helper files under `tests/`, and two are KV persistence
  adapters under `nextreg-demo/infrastructure/persistence/` (note also
  `tests/e2e/browser-errors.ts:30` imports only the pure `STATUS_CODES` table
  from `node:http`).
- **U4 verdict.** The `metadoor` classification gate is closed. Only one project
  (`metadoor`) produced defects calling for code changes, so E1 does not yet
  meet the second-project bar for publishing and remains in `tools/`.

## Resolution in `metadoor` on 2026-12-31

All 19 defects, the 5 pure adapter factories, the 5 workspace I/O orchestrators
(with pure reconciliation, generation-policy, and Studio-summary logic extracted
into strict modules), and `authoring/analysis.ts#defaultDecisionId` were fixed
across 8 commits on `metadoor` local `main` (`08e71071e..b2947ca9a`).

Refreshed `demos/semguard-direction/reports/metadoor.txt`:

- `files 1757, strict 428, crossings 2, direct 19, outside 4, untraced 0` (down
  from `crossings 47, direct 23`).
- `packages/` and `scripts/` now have **0 crossings**; only the 2 crossings in
  excluded demo `apps/governed-demo/auth-demo.ts` remain.
- `direct` dropped `checks.ts#readBytes`, `proof-semir/mod.ts#z3Starts`,
  `seal_permit.ts#recordSealedPermitBundle`, and
  `analysis.ts#defaultDecisionId`; the only remaining strict
  non-standalone/non-vendor direct effect in `packages/` is
  `workspace/paths.ts#resolveWorkspaceRoot` (`Deno.cwd`, documented under
  D-250).
