// @light-fp adapter
import { assertEquals } from "@std/assert";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { toPosix } from "../src/layer.ts";
import {
  type ImportTarget,
  type Project,
  readProject,
} from "./project_facts.ts";
import { projectFiles } from "./project_inventory.ts";

// A strict file takes runtime values only from checked strict files and from
// allowed packages.
function violations(
  { files, edges }: Project,
  allowed: readonly string[],
): readonly string[] {
  const strict = new Set(
    files.flatMap(({ path, layer }) => layer === "adapter" ? [] : [path]),
  );
  const permitted = (to: ImportTarget): boolean => {
    switch (to._tag) {
      case "File":
        return strict.has(to.path);
      case "Package":
        return allowed.includes(to.name);
      case "Unresolved":
      case "Computed":
        return false;
    }
  };
  return edges
    .filter(({ from, kind, to }) =>
      strict.has(from) && kind !== "type" && !permitted(to)
    )
    .map(({ from, specifier, to }) => `${from} -> ${specifier}: ${to._tag}`);
}

async function check(
  root: string,
  sources: readonly string[],
  allowed: readonly string[] = [],
): Promise<readonly string[]> {
  const result = await readProject({ root, sources });
  return result._tag === "Ok"
    ? violations(result.value, allowed)
    : [result.error];
}

Deno.test("example runtime imports follow the resolved project policy", async () => {
  const root = await Deno.realPath(Deno.cwd());
  const { examples } = await projectFiles(root);
  const project = join(root, "examples");
  const sources = examples.map((path) => relative(project, path));
  assertEquals(await check(project, sources), []);
});

Deno.test("the project policy reports each forbidden runtime import", async () => {
  const project = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "light-fp-graph-" }),
  );
  try {
    const plugin = fileURLToPath(new URL("../src/mod.ts", import.meta.url));
    for (
      const [name, contents] of Object.entries({
        "deno.json": JSON.stringify({ lint: { plugins: [plugin] } }),
        "vendor/pure.ts": "export const pure = 0;",
        "src/clock.ts": "// @light-fp adapter\nexport const clock = 0;",
        "src/adapters/clock.ts": "export const clock = 0;",
        "src/adapters/files.ts": 'export { statSync } from "node:fs";',
        "src/wrapper.ts":
          '// @light-fp prelude\nexport { clock } from "./clock.ts";',
        "src/by_header.ts": 'export { clock } from "./clock.ts";',
        "src/by_path.ts": 'export { clock } from "./adapters/clock.ts";',
        "src/by_prelude.ts": 'export { clock } from "./wrapper.ts";',
        "src/named_type.ts":
          'import type { clock } from "./adapters/clock.ts";\nexport type Clock = typeof clock;',
        "src/external.ts":
          'export { basename } from "node:path";\nexport { statSync } from "node:fs";',
        "src/missing.ts": 'export { value } from "./absent.ts";',
        "src/unchecked.ts": 'export { pure } from "../vendor/pure.ts";',
        "src/computed.ts":
          "export const load = (target: string): Promise<unknown> => import(target);",
      })
    ) {
      await Deno.mkdir(dirname(join(project, name)), { recursive: true });
      await Deno.writeTextFile(join(project, name), contents);
    }

    assertEquals(await check(project, ["src"], ["node:path"]), [
      "src/by_header.ts -> ./clock.ts: File",
      "src/by_path.ts -> ./adapters/clock.ts: File",
      "src/computed.ts -> target: Computed",
      "src/external.ts -> node:fs: Package",
      "src/missing.ts -> ./absent.ts: Unresolved",
      "src/unchecked.ts -> ../vendor/pure.ts: File",
      "src/wrapper.ts -> ./clock.ts: File",
    ]);

    // The lint rule sees only the specifier, so it also refuses these two files.
    const lint = await new Deno.Command(Deno.execPath(), {
      args: [
        "lint",
        "--json",
        "--config",
        "deno.json",
        "src/named_type.ts",
        "src/computed.ts",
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
      ) => [toPosix(relative(project, fileURLToPath(filename))), code])
        .toSorted(),
      [
        ["src/computed.ts", "light-fp/layer-boundary"],
        ["src/named_type.ts", "light-fp/layer-boundary"],
      ],
    );
  } finally {
    await Deno.remove(project, { recursive: true });
  }
});
