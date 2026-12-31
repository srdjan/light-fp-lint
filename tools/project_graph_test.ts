// @light-fp adapter
import { assertEquals } from "@std/assert";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { toPosix } from "../src/layer.ts";
import { projectFiles, sourceFacts } from "./project_inventory.ts";

Deno.test("example runtime imports follow the resolved project policy", async () => {
  const root = await Deno.realPath(Deno.cwd());
  const { examples } = await projectFiles(root);
  const project = join(root, "examples");
  const problems: string[] = [];
  for (const entry of examples) {
    problems.push(...await checkGraph(project, entry));
  }
  assertEquals([...new Set(problems)], []);
});

Deno.test("resolved imports use code edges and classify their real local targets", async () => {
  const temporary = await Deno.makeTempDir({ prefix: "light-fp-graph-" });
  try {
    const project = join(await Deno.realPath(temporary), "example");
    const plugin = fileURLToPath(new URL("../src/mod.ts", import.meta.url));
    await Deno.mkdir(join(project, "adapters"), { recursive: true });
    await Promise.all(
      Object.entries({
        "deno.json": JSON.stringify({
          imports: {
            "@ports/clock": "./clock.ts",
            "@ports/wrapper": "./wrapper.ts",
            "@ports/named": "./adapters/clock.ts",
          },
          lint: { plugins: [plugin] },
        }),
        "clock.ts": "// @light-fp adapter\nexport const clock = 0;",
        "adapters/clock.ts": "export const clock = 0;",
        "wrapper.ts":
          '// @light-fp prelude\nexport { clock } from "@ports/clock";',
        "mapped.ts": 'export { clock } from "@ports/wrapper";',
        "named.ts": 'export { clock } from "@ports/named";',
        "types.ts": 'export type { clock } from "@ports/clock";',
        "named_type.ts":
          'import type { clock } from "./adapters/clock.ts";\nexport type Clock = typeof clock;',
        "mixed.ts":
          'import type { Stats } from "node:fs";\nimport { statSync } from "node:fs";\nexport type Info = Stats;\nexport const stat = statSync;',
        "cycle.ts": 'export { value } from "./pure.ts";',
        "pure.ts":
          'export * from "./cycle.ts";\nexport { basename as value } from "node:path";',
        "missing.ts": 'export { value } from "./absent.ts";',
        "bare.ts": 'export { value } from "@absent/value";',
        "computed.ts":
          "export const load = (target: string): Promise<unknown> => import(target);",
        "linked.ts": 'export { clock } from "./link.ts";',
        "unsupported.ts":
          'export { value } from "./data.json" with { type: "json" };',
        "data.json": '{"value":0}',
        "adapter.ts": 'export { statSync } from "node:fs";',
        "../outside.ts": "export const clock = 0;",
        "outside.ts": 'export { clock } from "../outside.ts";',
        "escaped.ts": 'export { clock } from "./escaped_link.ts";',
      }).map(([name, contents]) =>
        Deno.writeTextFile(join(project, name), contents)
      ),
    );
    await Deno.symlink(
      join(project, "adapters", "clock.ts"),
      join(project, "link.ts"),
    );
    await Deno.symlink(
      join(project, "../outside.ts"),
      join(project, "escaped_link.ts"),
    );

    const check = (name: string) =>
      checkGraph(project, join(project, name), ["node:path"]);
    assertEquals(await check("mapped.ts"), [
      'wrapper.ts imports "@ports/clock" -> clock.ts: adapter runtime dependency',
    ]);
    assertEquals(await check("named.ts"), [
      'named.ts imports "@ports/named" -> adapters/clock.ts: adapter runtime dependency',
    ]);
    assertEquals(await check("types.ts"), []);
    assertEquals(await check("named_type.ts"), []);
    assertEquals(await check("mixed.ts"), [
      'mixed.ts imports "node:fs" -> node:fs: external runtime dependency is outside the allowlist',
    ]);
    assertEquals(await check("cycle.ts"), []);
    assertEquals(await check("missing.ts"), [
      'missing.ts imports "./absent.ts" -> absent.ts: module is unresolved',
    ]);
    assertEquals(await check("bare.ts"), [
      'bare.ts imports "@absent/value" -> @absent/value: dependency is unresolved',
    ]);
    assertEquals(await check("linked.ts"), [
      'linked.ts imports "./link.ts" -> adapters/clock.ts: adapter runtime dependency',
    ]);
    assertEquals(await check("unsupported.ts"), [
      'unsupported.ts imports "./data.json" -> data.json: unsupported local module',
    ]);
    assertEquals(await check("computed.ts"), []);
    assertEquals(await check("adapter.ts"), []);
    assertEquals(await check("outside.ts"), [
      'outside.ts imports "../outside.ts" -> ../outside.ts: module is outside the example project',
    ]);
    assertEquals(await check("escaped.ts"), [
      'escaped.ts imports "./escaped_link.ts" -> ../outside.ts: module is outside the example project',
    ]);

    const lint = await new Deno.Command(Deno.execPath(), {
      args: [
        "lint",
        "--json",
        "--config",
        "deno.json",
        "named_type.ts",
        "computed.ts",
      ],
      cwd: project,
    }).output();
    const report: {
      readonly diagnostics: readonly {
        readonly code: string;
        readonly filename: string;
      }[];
    } = JSON.parse(new TextDecoder().decode(lint.stdout));
    assertEquals(lint.code, 1);
    assertEquals(
      report.diagnostics.map((
        { code, filename },
      ) => [displayPath(project, fileURLToPath(filename)), code]).toSorted(),
      [
        ["computed.ts", "light-fp/layer-boundary"],
        ["named_type.ts", "light-fp/layer-boundary"],
      ],
    );

    const entry = join(project, "mapped.ts");
    const root = pathToFileURL(entry).href;
    const receipt = {
      version: 1,
      roots: [root],
      modules: [{
        kind: "esm",
        specifier: root,
        local: entry,
        mediaType: "TypeScript",
        dependencies: [{
          specifier: "@ports/clock",
          code: { specifier: "node:alias" },
        }],
      }, { kind: "node", specifier: "node:path" }],
      redirects: { "node:alias": "node:path" },
    };
    assertEquals(
      await graphProblems(project, entry, receipt, ["node:path"]),
      [],
    );
    assertEquals(await graphProblems(project, entry, receipt, ["node:alias"]), [
      'mapped.ts imports "@ports/clock" -> node:path: external runtime dependency is outside the allowlist',
    ]);
    assertEquals(
      await graphProblems(project, entry, { ...receipt, redirects: {} }, []),
      ['mapped.ts imports "@ports/clock" -> node:alias: module is absent from the graph'],
    );
    assertEquals(
      await graphProblems(project, entry, {
        ...receipt,
        redirects: { "node:alias": "node:alias" },
      }, []),
      ['mapped.ts imports "@ports/clock" -> node:alias: invalid module redirect'],
    );
    assertEquals(
      await graphProblems(project, entry, { ...receipt, modules: null }, []),
      ["mapped.ts: unsupported Deno graph report"],
    );
  } finally {
    await Deno.remove(temporary, { recursive: true });
  }
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const isResolution = (value: unknown): value is Readonly<
  Record<string, unknown> & { specifier?: string; error?: string }
> =>
  isRecord(value) &&
  (isText(value.specifier) && value.error === undefined ||
    isText(value.error) && value.specifier === undefined);

const mediaTypes = [
  "TypeScript",
  "Mts",
  "Cts",
  "Tsx",
  "JavaScript",
  "Mjs",
  "Cjs",
  "Jsx",
];

function localPath(specifier: string): string | undefined {
  if (!specifier.startsWith("file:")) return undefined;
  return fileURLToPath(specifier);
}

function isInside(project: string, path: string): boolean {
  const location = relative(project, path);
  return location !== "" && location !== ".." &&
    !location.startsWith(`..${sep}`) && !isAbsolute(location);
}

const displayPath = (project: string, path: string): string =>
  toPosix(relative(project, path));

async function graphProblems(
  project: string,
  entry: string,
  report: unknown,
  allowed: readonly string[],
): Promise<readonly string[]> {
  const root = pathToFileURL(entry).href;
  if (
    !isRecord(report) || report.version !== 1 ||
    !Array.isArray(report.roots) || report.roots.length !== 1 ||
    report.roots[0] !== root ||
    !Array.isArray(report.modules) || !isRecord(report.redirects)
  ) return [`${displayPath(project, entry)}: unsupported Deno graph report`];

  const redirects = report.redirects;
  const modules = new Map<string, Readonly<Record<string, unknown>>>();
  for (const module of report.modules as readonly unknown[]) {
    if (
      !isRecord(module) || !isText(module.specifier) ||
      modules.has(module.specifier)
    ) {
      return [`${displayPath(project, entry)}: invalid Deno graph module list`];
    }
    modules.set(module.specifier, module);
  }

  const describe = (specifier: string) => {
    try {
      const path = localPath(specifier);
      return path === undefined ? specifier : displayPath(project, path);
    } catch {
      return specifier;
    }
  };
  const seen = new Set<string>();
  const problems: string[] = [];

  const visit = async (
    identity: string,
    source?: string,
    raw?: string,
  ): Promise<void> => {
    let target = identity;
    const chain = new Set<string>();
    const fail = (message: string, actual = describe(target)) => {
      problems.push(
        source === undefined
          ? `${actual}: ${message}`
          : `${source} imports ${JSON.stringify(raw)} -> ${actual}: ${message}`,
      );
    };

    while (Object.hasOwn(redirects, target)) {
      const next = redirects[target];
      if (chain.has(target) || !isText(next)) {
        return fail("invalid module redirect");
      }
      chain.add(target);
      target = next;
    }

    const module = modules.get(target);
    if (!module) return fail("module is absent from the graph");
    if (module.error !== undefined) {
      return fail(
        isText(module.error) ? "module is unresolved" : "invalid module error",
      );
    }
    if (!target.startsWith("file:")) {
      if (source === undefined || !allowed.includes(target)) {
        return fail("external runtime dependency is outside the allowlist");
      }
      if (
        typeof module.kind !== "string" ||
        !["esm", "npm", "node"].includes(module.kind)
      ) {
        return fail("unsupported external module");
      }
      return;
    }

    if (
      module.kind !== "esm" || typeof module.mediaType !== "string" ||
      !mediaTypes.includes(module.mediaType)
    ) return fail("unsupported local module");
    if (seen.has(target)) return;

    let filename: string;
    let facts: ReturnType<typeof sourceFacts>;
    try {
      const path = fileURLToPath(target);
      if (path !== module.local) return fail("invalid local module path");
      if (!isInside(project, path)) {
        return fail("module is outside the example project");
      }
      const canonical = await Deno.realPath(path);
      if (!isInside(project, canonical)) {
        return fail(
          "module is outside the example project",
          displayPath(project, canonical),
        );
      }
      filename = displayPath(project, canonical);
      const text = await Deno.readTextFile(canonical);
      facts = sourceFacts(filename, text);
      if (path !== canonical && facts.layer !== "adapter") {
        facts = sourceFacts(displayPath(project, path), text);
      }
    } catch (error) {
      return fail(`cannot classify local module (${String(error)})`);
    }

    if (facts.problems.length) return fail(facts.problems.join(", "), filename);
    if (facts.layer === "adapter") {
      if (source !== undefined) {
        return fail("adapter runtime dependency", filename);
      }
      return;
    }
    seen.add(target);

    const dependencies = module.dependencies;
    if (dependencies === undefined) return;
    if (!Array.isArray(dependencies)) return fail("invalid dependency list");
    for (const dependency of dependencies as readonly unknown[]) {
      if (!isRecord(dependency) || !isText(dependency.specifier)) {
        fail("invalid dependency");
        continue;
      }
      const { specifier, code, type } = dependency;
      if (code === undefined && isResolution(type)) continue;
      if (!isResolution(code) || type !== undefined && !isResolution(type)) {
        problems.push(
          `${filename} imports ${
            JSON.stringify(specifier)
          } -> ${specifier}: invalid dependency resolution`,
        );
        continue;
      }
      if (code.specifier === undefined) {
        problems.push(
          `${filename} imports ${
            JSON.stringify(specifier)
          } -> ${specifier}: dependency is unresolved`,
        );
        continue;
      }
      await visit(code.specifier, filename, specifier);
    }
  };

  await visit(root);
  return problems;
}

async function checkGraph(
  project: string,
  entry: string,
  allowed: readonly string[] = [],
): Promise<readonly string[]> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: [
      "info",
      "--json",
      "--config",
      join(project, "deno.json"),
      "--frozen-lockfile",
      pathToFileURL(entry).href,
    ],
    cwd: project,
  }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes).trim();
  if (!result.success) {
    return [
      `${displayPath(project, entry)}: deno info failed (${result.code}): ${
        decode(result.stderr)
      }`,
    ];
  }

  let report: unknown;
  try {
    report = JSON.parse(decode(result.stdout));
  } catch {
    return [`${displayPath(project, entry)}: deno info did not return JSON`];
  }
  return graphProblems(project, entry, report, allowed);
}
