// @light-fp adapter -- the reader needs the file system and `deno info`.
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Layer, layerOf, toPosix } from "./layer.ts";

/** A value, or the text of an error. */
export type Result<T> =
  | { readonly _tag: "Ok"; readonly value: T }
  | { readonly _tag: "Err"; readonly error: string };

/**
 * What an import resolves to. A `File` has its real path relative to the root,
 * also when an alias, a link, or other letter case hides it. A `Package` has its
 * resolved name without a version, such as `npm:ts-pattern` or `node:fs`. A
 * missing file is `Unresolved`. `Computed` is an `import()` whose argument is
 * not a constant text.
 */
export type ImportTarget =
  | { readonly _tag: "File"; readonly path: string }
  | { readonly _tag: "Package"; readonly name: string }
  | { readonly _tag: "Unresolved"; readonly reason: string }
  | { readonly _tag: "Computed" };

/**
 * One import, re-export, `import()`, or `import("x").T` in a source file. For a
 * computed import, `specifier` is the source text of the argument.
 */
export type ImportEdge = {
  readonly from: string;
  readonly specifier: string;
  /**
   * `inline-type` has a `type` keyword on each specifier. With the compiler
   * option `verbatimModuleSyntax`, it still loads the module. `data` has an
   * import attribute, so it loads JSON, text, or bytes and runs no code.
   */
  readonly kind: "value" | "type" | "inline-type" | "data";
  readonly dynamic: boolean;
  readonly to: ImportTarget;
};

/** A source file, with its POSIX path relative to the root. */
export type ProjectFile = { readonly path: string; readonly layer: Layer };

/** The facts of a project. `root` is its real path. */
export type Project = {
  readonly root: string;
  readonly files: readonly ProjectFile[];
  readonly edges: readonly ImportEdge[];
};

type Import = Pick<ImportEdge, "specifier" | "kind" | "dynamic"> & {
  readonly computed: boolean;
};

type Resolution = { readonly specifier?: string; readonly error?: string };

type Dependency = {
  readonly specifier: string;
  readonly code?: Resolution;
  readonly type?: Resolution;
};

type Module = {
  readonly specifier: string;
  readonly error?: string;
  readonly dependencies?: readonly Dependency[];
};

type Graph = {
  readonly modules: ReadonlyMap<string, Module>;
  readonly redirects: Readonly<Record<string, string>>;
};

const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/;

const ok = <T>(value: T): Result<T> => ({ _tag: "Ok", value });
const err = <T>(error: string): Result<T> => ({ _tag: "Err", error });

async function attempt<T>(
  subject: string,
  run: () => Promise<T>,
): Promise<Result<T>> {
  try {
    return ok(await run());
  } catch (error) {
    return err(`${subject}: ${String(error)}`);
  }
}

export async function sourceFilesUnder(
  directory: string,
): Promise<Result<readonly string[]>> {
  const entries = await attempt(
    directory,
    () => Array.fromAsync(Deno.readDir(directory)),
  );
  if (entries._tag === "Err") return entries;
  const files: string[] = [];
  for (const entry of entries.value) {
    if (entry.name === "node_modules") continue;
    const path = join(directory, entry.name);
    if (entry.isSymlink) return err(`Unexpected symbolic link: ${path}`);
    if (entry.isDirectory) {
      const nested = await sourceFilesUnder(path);
      if (nested._tag === "Err") return nested;
      files.push(...nested.value);
    } else if (sourceExtension.test(entry.name)) files.push(path);
  }
  return ok(files.toSorted());
}

async function entryFiles(path: string): Promise<Result<readonly string[]>> {
  const info = await attempt(path, () => Deno.lstat(path));
  if (info._tag === "Err") return info;
  if (info.value.isSymlink) return err(`Unexpected symbolic link: ${path}`);
  // The real path has the true letters on a file system that ignores case.
  const real = await attempt(path, () => Deno.realPath(path));
  if (real._tag === "Err") return real;
  if (info.value.isDirectory) return sourceFilesUnder(real.value);
  return ok(sourceExtension.test(real.value) ? [real.value] : []);
}

async function sourcePaths(
  root: string,
  sources: readonly string[],
): Promise<Result<readonly string[]>> {
  if (!sources.length) return err("No sources");
  const paths = new Set<string>();
  for (const source of sources) {
    const files = await entryFiles(join(root, source));
    if (files._tag === "Err") return files;
    if (!files.value.length) return err(`No source file in ${source}`);
    for (const file of files.value) paths.add(toPosix(relative(root, file)));
  }
  return ok([...paths].toSorted());
}

function specifierText(node: Deno.lint.Node): string | undefined {
  if (node.type === "TSLiteralType") return specifierText(node.literal);
  if (node.type === "TemplateLiteral") {
    return node.quasis.length === 1 ? node.quasis[0]?.cooked : undefined;
  }
  return node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : undefined;
}

function declarationKind(
  kind: "type" | "value",
  attributes: readonly Deno.lint.ImportAttribute[],
  specifierKinds: readonly ("type" | "value")[] = [],
): ImportEdge["kind"] {
  if (kind === "type") return "type";
  if (attributes.length > 0) return "data";
  return specifierKinds.length > 0 &&
      specifierKinds.every((it) => it === "type")
    ? "inline-type"
    : "value";
}

// Deno.lint.runPlugin works only inside `deno test`.
function parseSource(root: string, path: string, text: string) {
  let layer: Layer = "domain";
  const imports: Import[] = [];
  Deno.lint.runPlugin(
    {
      name: "project-facts",
      rules: {
        imports: {
          create(context) {
            layer = layerOf(path, context.sourceCode);
            const add = (
              source: Deno.lint.Node,
              kind: ImportEdge["kind"],
              dynamic = false,
            ) => {
              const specifier = specifierText(source);
              imports.push({
                specifier: specifier ?? context.sourceCode.getText(source),
                computed: specifier === undefined,
                kind,
                dynamic,
              });
            };
            return {
              ImportDeclaration(node) {
                const kinds = node.specifiers.map((it) =>
                  it.type === "ImportSpecifier" ? it.importKind : "value"
                );
                add(
                  node.source,
                  declarationKind(node.importKind, node.attributes, kinds),
                );
              },
              ExportNamedDeclaration(node) {
                if (!node.source) return;
                const kinds = node.specifiers.map((it) => it.exportKind);
                add(
                  node.source,
                  declarationKind(node.exportKind, node.attributes, kinds),
                );
              },
              ExportAllDeclaration(node) {
                add(
                  node.source,
                  declarationKind(node.exportKind, node.attributes),
                );
              },
              ImportExpression(node) {
                add(node.source, "value", true);
              },
              TSImportType(node) {
                add(node.argument, "type");
              },
            };
          },
        },
      },
    },
    join(root, path),
    text,
  );
  return { path, layer, imports };
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isOptionalText = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === "string";

const isRedirects = (value: unknown): value is Graph["redirects"] =>
  isRecord(value) &&
  Object.values(value).every((it) => typeof it === "string");

const isResolution = (value: unknown): value is Resolution | undefined =>
  value === undefined ||
  isRecord(value) && isOptionalText(value.specifier) &&
    isOptionalText(value.error);

const isDependency = (value: unknown): value is Dependency =>
  isRecord(value) && typeof value.specifier === "string" &&
  isResolution(value.code) && isResolution(value.type);

const isModule = (value: unknown): value is Module =>
  isRecord(value) && typeof value.specifier === "string" &&
  isOptionalText(value.error) &&
  (value.dependencies === undefined ||
    Array.isArray(value.dependencies) &&
      value.dependencies.every(isDependency));

async function moduleGraph(
  root: string,
  config: string,
  paths: readonly string[],
): Promise<Result<Graph>> {
  const run = await attempt("deno info", async () => {
    const entry = await Deno.makeTempFile({ suffix: ".ts" });
    try {
      await Deno.writeTextFile(
        entry,
        paths.map((path) =>
          `import ${JSON.stringify(pathToFileURL(join(root, path)).href)};\n`
        ).join(""),
      );
      return await new Deno.Command(Deno.execPath(), {
        args: [
          "info",
          "--json",
          "--frozen-lockfile",
          "--config",
          config,
          entry,
        ],
        cwd: root,
        env: { NO_COLOR: "1" },
      }).output();
    } finally {
      await Deno.remove(entry);
    }
  });
  if (run._tag === "Err") return run;
  const { success, stdout, stderr } = run.value;
  const decoder = new TextDecoder();
  if (!success) return err(`deno info failed: ${decoder.decode(stderr)}`);
  const report = await attempt<unknown>(
    "deno info",
    async () => await JSON.parse(decoder.decode(stdout)),
  );
  if (report._tag === "Err") return report;
  const value = report.value;
  if (
    !isRecord(value) || value.version !== 1 || !isRedirects(value.redirects) ||
    !Array.isArray(value.modules) || !value.modules.every(isModule)
  ) return err("deno info: unknown report shape");
  return ok({
    modules: new Map(value.modules.map((it) => [it.specifier, it])),
    redirects: value.redirects,
  });
}

function followRedirects(redirects: Graph["redirects"], name: string): string {
  const seen = new Set<string>();
  let target = name;
  while (!seen.has(target) && Object.hasOwn(redirects, target)) {
    seen.add(target);
    target = redirects[target] ?? target;
  }
  return target;
}

// Drops the version and the subpath of an npm or JSR specifier.
function packageName(specifier: string): string {
  const match = /^(npm|jsr):\/?((?:@[^/]+\/)?[^@/]+)/.exec(specifier);
  return match ? `${match[1]}:${match[2]}` : specifier;
}

function targetOf(
  root: string,
  graph: Graph,
  from: string,
  { specifier, kind, computed }: Import,
): ImportTarget {
  if (computed) return { _tag: "Computed" };
  const unresolved = (reason: string): ImportTarget => ({
    _tag: "Unresolved",
    reason,
  });
  const dependency = graph.modules.get(pathToFileURL(join(root, from)).href)
    ?.dependencies?.find((it) => it.specifier === specifier);
  const resolution = kind === "type"
    ? dependency?.type ?? dependency?.code
    : dependency?.code ?? dependency?.type;
  const name = resolution?.specifier;
  if (name === undefined) {
    return unresolved(
      resolution?.error ?? `deno info does not list ${specifier}`,
    );
  }
  const target = followRedirects(graph.redirects, name);
  const module = graph.modules.get(target);
  if (!module) return unresolved(`deno info has no module ${target}`);
  if (module.error !== undefined) return unresolved(module.error);
  if (!target.startsWith("file:")) {
    return { _tag: "Package", name: packageName(name) };
  }
  const path = Deno.realPathSync(fileURLToPath(target));
  return { _tag: "File", path: toPosix(relative(root, path)) };
}

async function configFile(root: string): Promise<Result<string>> {
  for (const name of ["deno.json", "deno.jsonc"]) {
    const path = join(root, name);
    const found = await attempt(path, () => Deno.stat(path));
    if (found._tag === "Ok") return ok(path);
  }
  return err(`No deno.json or deno.jsonc in ${root}`);
}

/**
 * Read the source files and the resolved imports of the project at `root`,
 * which holds its `deno.json` or `deno.jsonc`. Each entry of `sources` is a
 * file or a directory relative to `root`.
 *
 * The result is an `Err` when an entry gives no source file, when a file does
 * not parse, when a source is a symbolic link, or when `deno info` fails. An
 * empty result can therefore not pass as a clean project.
 *
 * The edges do not show `new Worker(new URL(...))`, `import.meta.resolve(...)`,
 * `require(...)`, `/// <reference>`, and `@ts-types`.
 */
export async function readProject(options: {
  readonly root: string | URL;
  readonly sources: readonly string[];
}): Promise<Result<Project>> {
  const real = await attempt(
    String(options.root),
    () => Deno.realPath(options.root),
  );
  if (real._tag === "Err") return real;
  const root = real.value;
  const config = await configFile(root);
  if (config._tag === "Err") return config;
  const paths = await sourcePaths(root, options.sources);
  if (paths._tag === "Err") return paths;

  const parsed = await Promise.all(paths.value.map((path) =>
    attempt(
      path,
      async () =>
        parseSource(root, path, await Deno.readTextFile(join(root, path))),
    )
  ));
  const failures = parsed.flatMap((it) => it._tag === "Err" ? [it.error] : []);
  if (failures.length) return err(failures.join("\n"));
  const files = parsed.flatMap((it) => it._tag === "Ok" ? [it.value] : []);

  const graph = await moduleGraph(root, config.value, paths.value);
  if (graph._tag === "Err") return graph;
  return ok({
    root,
    files: files.map(({ path, layer }) => ({ path, layer })),
    edges: files.flatMap(({ path: from, imports }) =>
      imports.map((it) => ({
        from,
        specifier: it.specifier,
        kind: it.kind,
        dynamic: it.dynamic,
        to: targetOf(root, graph.value, from, it),
      }))
    ),
  });
}
