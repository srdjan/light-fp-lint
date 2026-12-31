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
  readonly kind: "value" | "type" | "inline-type";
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
   has its own `type` keyword. It is `value` for all other forms, and for each
   `import()`.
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

## U4. E1 in `tools/`

Model: Sonnet, after U2. Turn budget: not measured, stop at 80 turns. The
corrected probe `demos/semguard-direction/reach2_test.ts` is the reference for
the behavior and not for the style.

### Interface

`tools/effect_reach.ts` exports `effectReach(project: Project)`. It returns
`Promise<Result<EffectReport>>`, and it takes the import targets from F1.

```ts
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
  readonly suppressed: readonly {
    readonly declaration: string;
    readonly effect: string;
    readonly reach: number;
  }[];
  readonly packages: readonly string[];
  readonly untraced: readonly string[];
};
```

- A crossing is a reference from a strict file to an adapter declaration that
  reaches an effect. `path` lists the declarations as `file#name`.
- A load is a strict file that imports a module which runs an effect on import.
- `suppressed` lists each suppressed effect in a strict file, and the number of
  strict declarations that reach it. The effect does not spread further.
- `packages` lists each external package that a traced file uses. E1 does not
  look inside it.
- `untraced` lists each reference that E1 cannot resolve.

### Tests

`tools/effect_reach_test.ts` writes the control project to a temporary directory
and compares the complete report. The cases are those of
`demos/semguard-direction/control-reviews/`, with the known misses and the known
false reports. The test names each known error, so that a later repair changes
the expected value.

`tools/effect_report.ts` prints the report of one project. The task is
`deno task report:effects <project> <source>...`. It fails when a source matches
no file.

### Accepted when

`deno task ci` returns exit code 0, and the control gives the exact report. On
`metadoor` and `nextreg-demo`, the crossings agree with the saved results of the
probe, or each difference has an explanation. The report on `bassmate` states
that this project has no layers yet.

## After the units

Report the results and ask for a decision about U3. The user classifies the
`metadoor` findings.
