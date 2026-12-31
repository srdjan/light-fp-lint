// @light-fp adapter
import { join } from "node:path";
import { bindingOf, memberName, patternNames } from "../src/ast.ts";
import {
  isHostModule,
  noAmbientEffects,
} from "../src/rules/ambient_effects.ts";
import type { ImportTarget, Project, Result } from "./project_facts.ts";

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

type Reference = {
  readonly name: string;
  readonly member: string | undefined;
  readonly offset: number;
  readonly callsOnImport: boolean;
};

type Declaration = {
  readonly effects: { readonly what: string; readonly onImport: boolean }[];
  readonly references: Reference[];
};

// `specifier` is absent for a local export. The name `*` is the whole module.
type Binding = { readonly specifier?: string; readonly name: string };

type Module = {
  readonly text: string;
  readonly declarations: Map<string, Declaration>;
  readonly imports: Map<string, Required<Binding>>;
  readonly exports: Map<string, Binding>;
  readonly stars: string[];
};

type Graph = {
  readonly modules: ReadonlyMap<string, Module>;
  readonly targets: ReadonlyMap<string, ImportTarget>;
};

type Target =
  // `file#name` for a declaration, and the module name for a host module.
  | { readonly _tag: "Node"; readonly id: string }
  | { readonly _tag: "Module"; readonly path: string }
  | { readonly _tag: "Outside" };

type Span = {
  readonly names: readonly string[];
  readonly range: Deno.lint.Range;
};

type Name = Deno.lint.Identifier | Deno.lint.JSXIdentifier;

// The first pragma wins, so this one makes the ambient rule read every file.
const pragma = "// @light-fp domain\n";

const contains = (outer: Deno.lint.Range, inner: Deno.lint.Range): boolean =>
  outer[0] <= inner[0] && inner[1] <= outer[1];

const nameOf = (node: Deno.lint.Identifier | Deno.lint.Literal): string =>
  node.type === "Identifier" ? node.name : String(node.value);

function declarationsIn(
  node: Deno.lint.Node,
  textOf: (node: Deno.lint.Node) => string,
): readonly Span[] {
  switch (node.type) {
    case "VariableDeclaration":
      return node.declarations.map((it) => ({
        names: patternNames(it.id, textOf),
        range: it.range,
      }));
    case "FunctionDeclaration":
    case "ClassDeclaration":
    case "TSEnumDeclaration":
    case "TSModuleDeclaration":
      return node.id?.type === "Identifier"
        ? [{ names: [node.id.name], range: node.range }]
        : [];
    default:
      return [];
  }
}

// Records the imports and exports of one top-level statement, and returns what
// it declares.
function readStatement(
  module: Module,
  node: Deno.lint.Program["body"][number],
  textOf: (node: Deno.lint.Node) => string,
): readonly Span[] {
  switch (node.type) {
    case "ImportDeclaration":
      // An import with attributes, such as JSON, holds no code.
      if (node.importKind === "type" || node.attributes.length) return [];
      for (const it of node.specifiers) {
        if (it.type === "ImportSpecifier" && it.importKind === "type") continue;
        module.imports.set(it.local.name, {
          specifier: node.source.value,
          name: it.type === "ImportSpecifier"
            ? nameOf(it.imported)
            : it.type === "ImportDefaultSpecifier"
            ? "default"
            : "*",
        });
      }
      return [];
    case "ExportNamedDeclaration": {
      if (node.exportKind === "type") return [];
      for (const it of node.specifiers) {
        if (it.exportKind === "type") continue;
        module.exports.set(nameOf(it.exported), {
          specifier: node.source?.value,
          name: nameOf(it.local),
        });
      }
      const spans = node.declaration
        ? declarationsIn(node.declaration, textOf)
        : [];
      for (const name of spans.flatMap((it) => it.names)) {
        module.exports.set(name, { name });
      }
      return spans;
    }
    case "ExportAllDeclaration":
      if (node.exportKind === "type") return [];
      if (node.exported) {
        module.exports.set(nameOf(node.exported), {
          specifier: node.source.value,
          name: "*",
        });
      } else module.stars.push(node.source.value);
      return [];
    case "ExportDefaultDeclaration": {
      // A named function or class keeps its name for the local references.
      const named = declarationsIn(node.declaration, textOf);
      const spans = named.length
        ? named
        : [{ names: ["default"], range: node.declaration.range }];
      module.exports.set("default", { name: spans[0]?.names[0] ?? "default" });
      return spans;
    }
    default: {
      const spans = declarationsIn(node, textOf);
      return spans.length
        ? spans
        : [{ names: ["<module>"], range: node.range }];
    }
  }
}

// The type syntax around a value.
const typeWrapper =
  /^(TSTypeAssertion|TS(As|Satisfies|NonNull|Instantiation)Expression)$/;

// A use of a value, and not a property name or a type. Import and export
// specifiers are in no declaration, so they need no case.
function isUse(node: Name): boolean {
  const { parent } = node;
  switch (parent.type) {
    case "MemberExpression":
      return parent.object === node || parent.computed;
    case "Property":
      return parent.key !== node || parent.computed || parent.shorthand;
    case "MethodDefinition":
    case "PropertyDefinition":
      return parent.key !== node || parent.computed;
    case "JSXMemberExpression":
      return parent.object === node;
    case "JSXOpeningElement":
    case "JSXClosingElement":
      // A lower-case tag such as `<title>` is an element and not a binding.
      return !/^[a-z]/.test(node.name);
    case "JSXAttribute":
    case "MetaProperty":
      return false;
    case "TSEnumMember":
      return parent.initializer === node;
    default:
      return !parent.type.startsWith("TS") || typeWrapper.test(parent.type);
  }
}

const isCallee = (node: Name | Deno.lint.MemberExpression): boolean =>
  (node.parent.type === "CallExpression" ||
    node.parent.type === "NewExpression") && node.parent.callee === node;

function referenceOf(
  node: Name,
  deferred: readonly Deno.lint.Range[],
): Reference {
  const parent = node.parent;
  const read = parent.type === "MemberExpression" && parent.object === node
    ? parent
    : undefined;
  return {
    name: node.name,
    member: read
      ? memberName(read)
      : parent.type === "JSXMemberExpression"
      ? parent.property.name
      : undefined,
    offset: node.range[0],
    callsOnImport: (isCallee(node) || read !== undefined && isCallee(read)) &&
      !deferred.some((it) => contains(it, node.range)),
  };
}

// Deno.lint.runPlugin works only inside `deno test`.
function parseModule(filename: string, source: string): Module {
  // A shebang parses only on the first line, which the pragma takes.
  const text = pragma +
    source.replace(/^#!.*/, (line) => " ".repeat(line.length));
  const module: Module = {
    text,
    declarations: new Map(),
    imports: new Map(),
    exports: new Map(),
    stars: [],
  };
  const spans: Span[] = [];
  // The code that an import does not run.
  const deferred: Deno.lint.Range[] = [];
  const dynamicImports: Deno.lint.Range[] = [];
  const names: Name[] = [];
  const declarationsAt = (range: Deno.lint.Range): readonly Declaration[] =>
    spans.find((it) => contains(it.range, range))?.names.flatMap((name) =>
      module.declarations.get(name) ?? []
    ) ?? [];
  const addFunction = (node: Deno.lint.Node) => {
    deferred.push(node.range);
  };

  const diagnostics = Deno.lint.runPlugin(
    {
      name: "effect-reach",
      rules: {
        ambient: noAmbientEffects,
        facts: {
          create(context) {
            const textOf = (node: Deno.lint.Node) =>
              context.sourceCode.getText(node);
            return {
              Program(node) {
                for (const statement of node.body) {
                  spans.push(...readStatement(module, statement, textOf));
                }
                for (const name of spans.flatMap((it) => it.names)) {
                  module.declarations.set(name, {
                    effects: [],
                    references: [],
                  });
                }
              },
              FunctionDeclaration: addFunction,
              FunctionExpression: addFunction,
              ArrowFunctionExpression: addFunction,
              IfStatement(node) {
                if (textOf(node.test) === "import.meta.main") {
                  deferred.push(node.consequent.range);
                }
              },
              ImportExpression(node) {
                dynamicImports.push(node.range);
              },
              Identifier(node) {
                names.push(node);
              },
              JSXIdentifier(node) {
                names.push(node);
              },
              "Program:exit"() {
                for (const node of names) {
                  const { name } = node;
                  if (
                    !module.imports.has(name) && !module.declarations.has(name)
                  ) continue;
                  if (!isUse(node)) continue;
                  const binding = bindingOf(node, name);
                  if (binding && binding.scope.type !== "Program") continue;
                  const reference = referenceOf(node, deferred);
                  for (const declaration of declarationsAt(node.range)) {
                    declaration.references.push(reference);
                  }
                }
              },
            };
          },
        },
      },
    },
    filename,
    text,
  );

  const effects = [
    ...dynamicImports.map((range) => ({ range, what: "import()" })),
    ...diagnostics.filter((it) => it.id === "effect-reach/ambient").map(
      ({ range }) => ({
        range,
        what: text.slice(range[0], Math.min(range[1], range[0] + 40))
          .split(/\r?\n/)[0] ?? "",
      }),
    ),
  ].toSorted((a, b) => a.range[0] - b.range[0]);
  for (const { range, what } of effects) {
    // These give constants: an error class, and the location of the module.
    if (/^(Deno\.errors|import\.meta)\b/.test(what)) continue;
    const onImport = !deferred.some((it) => contains(it, range));
    for (const declaration of declarationsAt(range)) {
      declaration.effects.push({ what, onImport });
    }
  }
  return module;
}

async function readModule(
  root: string,
  path: string,
): Promise<Result<readonly [string, Module]>> {
  try {
    const filename = join(root, path);
    const source = await Deno.readTextFile(filename);
    return { _tag: "Ok", value: [path, parseModule(filename, source)] };
  } catch (error) {
    return { _tag: "Err", error: `${path}: ${String(error)}` };
  }
}

const targetKey = (from: string, specifier: string): string =>
  `${from}\0${specifier}`;

// The result is undefined when E1 cannot resolve the name.
function follow(
  graph: Graph,
  from: string,
  { specifier, name }: Required<Binding>,
  seen: Set<string>,
): Target | undefined {
  const to = graph.targets.get(targetKey(from, specifier));
  switch (to?._tag) {
    case "File":
      return graph.modules.has(to.path)
        ? exported(graph, to.path, name, seen)
        : { _tag: "Outside" };
    case "Package":
      return isHostModule(to.name)
        ? { _tag: "Node", id: to.name }
        : { _tag: "Outside" };
    case "Unresolved":
    case "Computed":
    case undefined:
      return undefined;
  }
}

function exported(
  graph: Graph,
  path: string,
  name: string,
  seen: Set<string> = new Set(),
): Target | undefined {
  if (name === "*") return { _tag: "Module", path };
  const module = graph.modules.get(path);
  const visit = `${path}\0${name}`;
  if (!module || seen.has(visit)) return undefined;
  seen.add(visit);
  const entry = module.exports.get(name);
  if (entry) {
    const { specifier } = entry;
    if (specifier !== undefined) {
      return follow(graph, path, { specifier, name: entry.name }, seen);
    }
    const imported = module.imports.get(entry.name);
    if (imported) return follow(graph, path, imported, seen);
    return module.declarations.has(entry.name)
      ? { _tag: "Node", id: `${path}#${entry.name}` }
      : undefined;
  }
  // `export *` does not give the default export.
  if (name === "default") return undefined;
  const found = module.stars.flatMap((specifier) =>
    follow(graph, path, { specifier, name }, seen) ?? []
  );
  // A package or a host module answers for any name, so a project file is first.
  // The id of a host module has no `#`.
  return found.find((it) =>
    it._tag === "Module" || it._tag === "Node" && it.id.includes("#")
  ) ?? found[0];
}

function exportNames(
  graph: Graph,
  path: string,
  seen: Set<string> = new Set(),
): readonly string[] {
  const module = graph.modules.get(path);
  if (!module || seen.has(path)) return [];
  seen.add(path);
  const starred = module.stars.flatMap((specifier) => {
    const to = graph.targets.get(targetKey(path, specifier));
    return to?._tag === "File" ? exportNames(graph, to.path, seen) : [];
  }).filter((name) => name !== "default");
  return [...new Set([...module.exports.keys(), ...starred])];
}

// A module that is used as a value refers to each of its exports.
function expand(
  graph: Graph,
  target: Target,
  seen: Set<string> = new Set(),
): readonly Target[] {
  if (target._tag !== "Module") return [target];
  if (seen.has(target.path)) return [];
  seen.add(target.path);
  return exportNames(graph, target.path).flatMap((name) => {
    const found = exported(graph, target.path, name);
    return found ? expand(graph, found, seen) : [];
  });
}

// The error is the name that E1 cannot resolve.
function targetsOf(
  graph: Graph,
  path: string,
  { name, member }: Reference,
): Result<readonly Target[]> {
  const imported = graph.modules.get(path)?.imports.get(name);
  if (!imported) {
    return {
      _tag: "Ok",
      value: [{ _tag: "Node", id: `${path}#${name}` }],
    };
  }
  const target = follow(graph, path, imported, new Set());
  if (!target) return { _tag: "Err", error: name };
  if (target._tag !== "Module" || member === undefined) {
    return { _tag: "Ok", value: expand(graph, target) };
  }
  const found = exported(graph, target.path, member);
  return found
    ? { _tag: "Ok", value: expand(graph, found) }
    : { _tag: "Err", error: `${name}.${member}` };
}

const lineOf = (text: string, offset: number): number =>
  text.slice(0, offset).split("\n").length - 1;

const compare = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

function solve(
  graph: Graph,
  strictFiles: ReadonlySet<string>,
  staticImports: ReadonlyMap<string, readonly string[]>,
): Omit<EffectReport, "outside"> {
  type Use = { readonly from: string; readonly offset: number };
  const files = new Map<string, string>();
  const users = new Map<string, Use[]>();
  const importCalls: { readonly path: string; readonly id: string }[] = [];
  const untraced = new Set<string>();
  const direct = new Map<string, string>();
  const reached = new Map<
    string,
    { readonly effect: string; readonly next?: string }
  >();
  const onImport = new Map<string, string>();
  const isStrict = (id: string) => strictFiles.has(files.get(id) ?? "");
  // The hosts come first, so a reference to one is a shortest path.
  for (const to of graph.targets.values()) {
    if (to._tag === "Package" && isHostModule(to.name)) {
      reached.set(to.name, { effect: to.name });
    }
  }

  for (const [path, module] of graph.modules) {
    for (const [name, { effects, references }] of module.declarations) {
      const from = `${path}#${name}`;
      files.set(from, path);
      const [first] = effects;
      if (first && strictFiles.has(path)) direct.set(from, first.what);
      else if (first) reached.set(from, { effect: first.what });
      const atImport = effects.find((it) => it.onImport);
      if (atImport && !onImport.has(path)) onImport.set(path, atImport.what);

      for (const reference of references) {
        const { offset } = reference;
        const targets = targetsOf(graph, path, reference);
        if (targets._tag === "Err") {
          untraced.add(
            `${path}:${lineOf(module.text, offset)} ${targets.error}`,
          );
          continue;
        }
        for (const target of targets.value) {
          if (target._tag !== "Node") continue;
          const uses = users.get(target.id) ?? [];
          users.set(target.id, uses);
          uses.push({ from, offset });
          if (reference.callsOnImport) {
            importCalls.push({ path, id: target.id });
          }
        }
      }
    }
  }

  // Breadth first, so each path is a shortest one. The iteration of a Map also
  // visits the entries that the loop adds.
  for (const [id, { effect }] of reached) {
    for (const { from } of users.get(id) ?? []) {
      if (!reached.has(from) && !direct.has(from)) {
        reached.set(from, { effect, next: id });
      }
    }
  }
  const route = (id: string): readonly string[] => {
    const next = reached.get(id)?.next;
    return next === undefined || !files.has(next) ? [id] : [id, ...route(next)];
  };

  const crossings = new Map<string, EffectReport["crossings"][number]>();
  const cross = (
    { from, offset }: Use,
    path: readonly string[],
    effect: string,
  ) => {
    const key = `${from} ${path[0]}`;
    const file = files.get(from) ?? "";
    const text = graph.modules.get(file)?.text ?? "";
    if (crossings.has(key)) return;
    crossings.set(key, {
      file,
      line: lineOf(text, offset),
      declaration: from,
      path,
      effect,
    });
  };
  for (const [to, uses] of users) {
    const end = reached.get(to);
    if (!end || isStrict(to)) continue;
    for (const use of uses) {
      if (isStrict(use.from)) cross(use, route(to), end.effect);
    }
  }

  const reach = (id: string): number => {
    const seen = new Set([id]);
    for (const next of seen) {
      for (const { from } of users.get(next) ?? []) seen.add(from);
    }
    seen.delete(id);
    return [...seen].filter(isStrict).length;
  };

  for (const { path, id } of importCalls) {
    const effect = reached.get(id)?.effect;
    if (effect !== undefined && !onImport.has(path)) {
      onImport.set(path, effect);
    }
  }
  const loads: EffectReport["loads"][number][] = [];
  for (const file of strictFiles) {
    // A strict file that it imports has its own entries.
    const chain = new Set(
      staticImports.get(file)?.filter((it) => !strictFiles.has(it)),
    );
    for (const module of chain) {
      const effect = onImport.get(module);
      if (effect !== undefined && !strictFiles.has(module)) {
        loads.push({ file, module, effect });
      }
      for (const next of staticImports.get(module) ?? []) chain.add(next);
    }
  }

  return {
    crossings: [...crossings.values()].toSorted((a, b) =>
      compare(a.file, b.file) || a.line - b.line ||
      compare(a.declaration, b.declaration) ||
      compare(a.path.join(), b.path.join())
    ),
    loads: loads.toSorted((a, b) =>
      compare(a.file, b.file) || compare(a.module, b.module)
    ),
    direct: [...direct].toSorted(([a], [b]) => compare(a, b)).map(
      ([declaration, effect]) => ({
        declaration,
        effect,
        reach: reach(declaration),
      }),
    ),
    untraced: [...untraced].toSorted(),
  };
}

export async function effectReach(
  project: Project,
): Promise<Result<EffectReport>> {
  const paths = new Set(project.files.map((it) => it.path));
  const strictFiles = new Set(
    project.files.filter((it) => it.layer !== "adapter").map((it) => it.path),
  );
  if (!strictFiles.size) {
    return { _tag: "Err", error: `No strict file in ${project.root}` };
  }

  const runtime = project.edges.filter(({ kind }) =>
    kind === "value" || kind === "inline-type"
  );
  const targets = new Map(
    runtime.map((it) => [targetKey(it.from, it.specifier), it.to]),
  );
  const local = Map.groupBy(
    runtime.flatMap(({ from, dynamic, to }) =>
      to._tag === "File" && paths.has(to.path)
        ? [{ from, dynamic, path: to.path }]
        : []
    ),
    (it) => it.from,
  );
  // The iteration of a Set also visits the files that the loop adds.
  const traced = new Set(strictFiles);
  for (const file of traced) {
    for (const { path } of local.get(file) ?? []) traced.add(path);
  }
  const staticImports = new Map(
    [...local].map(([from, imports]) => [
      from,
      imports.flatMap((it) => it.dynamic ? [] : [it.path]),
    ]),
  );

  const read = await Promise.all(
    [...traced].toSorted().map((path) => readModule(project.root, path)),
  );
  const failures = read.flatMap((it) => it._tag === "Err" ? [it.error] : []);
  if (failures.length) return { _tag: "Err", error: failures.join("\n") };
  const modules = new Map(
    read.flatMap((it) => it._tag === "Ok" ? [it.value] : []),
  );

  const outside = runtime.flatMap(({ from, to }) => {
    if (!traced.has(from)) return [];
    // A host module is an effect, so E1 has already judged it.
    if (to._tag === "Package") return isHostModule(to.name) ? [] : [to.name];
    return to._tag === "File" && !paths.has(to.path) ? [to.path] : [];
  });
  return {
    _tag: "Ok",
    value: {
      ...solve({ modules, targets }, strictFiles, staticImports),
      outside: [...new Set(outside)].toSorted(),
    },
  };
}
