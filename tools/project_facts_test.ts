// @light-fp adapter
import { assertEquals, assertStringIncludes } from "@std/assert";
import { dirname, join } from "node:path";
import {
  type ImportEdge,
  type ImportTarget,
  readProject,
} from "./project_facts.ts";

async function withFiles(
  files: Readonly<Record<string, string>>,
  run: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = await Deno.makeTempDir({ prefix: "light-fp-facts-test-" });
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(directory, name);
      await Deno.mkdir(dirname(path), { recursive: true });
      await Deno.writeTextFile(path, text);
    }
    await run(directory);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
}

const file = (path: string): ImportTarget => ({ _tag: "File", path });
const external = (name: string): ImportTarget => ({ _tag: "Package", name });
const computed: ImportTarget = { _tag: "Computed" };
// The reason is the text of Deno, so the test checks it apart from the edges.
const unresolved: ImportTarget = { _tag: "Unresolved", reason: "" };

const edge = (
  from: string,
  specifier: string,
  to: ImportTarget,
  kind: ImportEdge["kind"] = "value",
  dynamic = false,
): ImportEdge => ({ from, specifier, kind, dynamic, to });

Deno.test("readProject gives the layer of each file and each resolved import", async () => {
  await withFiles({
    "outside.ts": "export const outside = 1;\n",
    "project/deno.json": JSON.stringify({
      lock: false,
      workspace: ["./member"],
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "view-library" },
      imports: {
        "view-library/jsx-runtime": "./jsx_runtime.ts",
        "@app/x": "./src/http/x.ts",
        "lodash": "./src/http/x.ts",
        "@std/assert": "jsr:@std/assert@^1.0.0",
      },
    }),
    "project/jsx_runtime.ts": "export const jsx = 1;\n",
    "project/data.json": "{}\n",
    "project/member/deno.json": JSON.stringify({
      name: "@own/member",
      version: "1.0.0",
      exports: "./mod.ts",
      imports: { "@member/inner": "./inner.ts" },
    }),
    "project/member/mod.ts": 'export * from "@member/inner";\n',
    "project/member/inner.ts": "export const inner = 1;\n",
    "project/src/adapters/db.ts": "export const db = 1;\n",
    "project/src/header.ts": "// @light-fp adapter\nexport const header = 1;\n",
    "project/src/prelude.ts":
      "// @light-fp prelude\nexport const prelude = 1;\n",
    "project/src/http/x.ts":
      "export type X = number;\nexport const x: X = 1;\n",
    "project/src/forms.ts": [
      'import type { X } from "./http/x.ts";',
      'import { type X as Inline } from "./http/x.ts";',
      'import { type X as Mixed, x } from "./http/x.ts";',
      'import "./prelude.ts";',
      'export * from "./prelude.ts";',
      'export { type X as Inlined } from "./http/x.ts";',
      'export type { X as Typed } from "./http/x.ts";',
      'export type Queried = import("./http/x.ts").X;',
      'export const load = () => import("./http/x.ts");',
    ].join("\n"),
    "project/src/use/alias.ts": [
      'import "@app/x";',
      'import "lodash";',
      'import "../http/x.ts";',
    ].join("\n"),
    "project/src/packages.ts": [
      'import "fs";',
      'import "node:fs/promises";',
      'import "@std/assert";',
      'import "@std/assert/equals";',
      'import "@own/member";',
    ].join("\n"),
    "project/src/broken.ts": [
      'import "./absent.ts";',
      'import "unknown-name";',
      "export const load = (name: string) => [",
      "  import(name),",
      "  import(`./http/x.ts`),",
      "  import(`./http/${name}.ts`),",
      "];",
    ].join("\n"),
    "project/src/files.ts": [
      "#!/usr/bin/env -S deno run",
      'import data from "../data.json" with { type: "json" };',
      'import text from "./http/x.ts" with { type: "text" };',
      'import type shape from "../data.json" with { type: "json" };',
      'import "./view.tsx";',
      'import "../link.ts";',
      'import "../../outside.ts";',
    ].join("\n"),
    "project/src/view.tsx": "export const view = () => <div />;\n",
    "project/src/notes.md": "Not a source file.\n",
    "project/src/node_modules/skipped.ts": "export const skipped = 1;\n",
    "project/src/.hidden/found.ts": "export const found = 1;\n",
  }, async (directory) => {
    const project = join(directory, "project");
    await Deno.symlink(
      join(project, "src/http/x.ts"),
      join(project, "link.ts"),
    );
    // Only a file system that ignores case can load the wrong letters.
    const ignoresCase = await Deno.stat(join(project, "src/HTTP/x.ts")).then(
      () => true,
      () => false,
    );
    if (ignoresCase) {
      await Deno.writeTextFile(
        join(project, "src/use/alias.ts"),
        '\nimport "../HTTP/x.ts";\n',
        { append: true },
      );
    }

    const result = await readProject({
      root: project,
      sources: [
        "src",
        "member",
        "src/http/x.ts",
        ...ignoresCase ? ["src/HTTP/x.ts"] : [],
      ],
    });
    if (result._tag === "Err") throw new Error(result.error);
    const { root, files, edges } = result.value;

    assertEquals(root, await Deno.realPath(project));
    assertEquals(files, [
      { path: "member/inner.ts", layer: "domain" },
      { path: "member/mod.ts", layer: "domain" },
      { path: "src/.hidden/found.ts", layer: "domain" },
      { path: "src/adapters/db.ts", layer: "adapter" },
      { path: "src/broken.ts", layer: "domain" },
      { path: "src/files.ts", layer: "domain" },
      { path: "src/forms.ts", layer: "domain" },
      { path: "src/header.ts", layer: "adapter" },
      { path: "src/http/x.ts", layer: "domain" },
      { path: "src/packages.ts", layer: "domain" },
      { path: "src/prelude.ts", layer: "prelude" },
      { path: "src/use/alias.ts", layer: "domain" },
      { path: "src/view.tsx", layer: "domain" },
    ]);

    const x = file("src/http/x.ts");
    const prelude = file("src/prelude.ts");
    const assertion = external("jsr:@std/assert");
    assertEquals(
      edges.map((it) =>
        it.to._tag === "Unresolved" ? { ...it, to: unresolved } : it
      ),
      [
        edge("member/mod.ts", "@member/inner", file("member/inner.ts")),
        edge("src/broken.ts", "./absent.ts", unresolved),
        edge("src/broken.ts", "unknown-name", unresolved),
        edge("src/broken.ts", "name", computed, "value", true),
        edge("src/broken.ts", "./http/x.ts", x, "value", true),
        edge("src/broken.ts", "`./http/${name}.ts`", computed, "value", true),
        edge("src/files.ts", "../data.json", file("data.json"), "data"),
        edge("src/files.ts", "./http/x.ts", x, "data"),
        edge("src/files.ts", "../data.json", file("data.json"), "type"),
        edge("src/files.ts", "./view.tsx", file("src/view.tsx")),
        edge("src/files.ts", "../link.ts", x),
        edge("src/files.ts", "../../outside.ts", file("../outside.ts")),
        edge("src/forms.ts", "./http/x.ts", x, "type"),
        edge("src/forms.ts", "./http/x.ts", x, "inline-type"),
        edge("src/forms.ts", "./http/x.ts", x),
        edge("src/forms.ts", "./prelude.ts", prelude),
        edge("src/forms.ts", "./prelude.ts", prelude),
        edge("src/forms.ts", "./http/x.ts", x, "inline-type"),
        edge("src/forms.ts", "./http/x.ts", x, "type"),
        edge("src/forms.ts", "./http/x.ts", x, "type"),
        edge("src/forms.ts", "./http/x.ts", x, "value", true),
        edge("src/packages.ts", "fs", external("node:fs")),
        edge(
          "src/packages.ts",
          "node:fs/promises",
          external("node:fs/promises"),
        ),
        edge("src/packages.ts", "@std/assert", assertion),
        edge("src/packages.ts", "@std/assert/equals", assertion),
        edge("src/packages.ts", "@own/member", file("member/mod.ts")),
        edge("src/use/alias.ts", "@app/x", x),
        edge("src/use/alias.ts", "lodash", x),
        edge("src/use/alias.ts", "../http/x.ts", x),
        ...ignoresCase ? [edge("src/use/alias.ts", "../HTTP/x.ts", x)] : [],
      ],
    );

    const reasons = edges.flatMap((it) =>
      it.to._tag === "Unresolved" ? [it.to.reason] : []
    );
    assertStringIncludes(reasons[0] ?? "", "absent.ts");
    assertStringIncludes(reasons[1] ?? "", "unknown-name");
  });
});

const errorOf = async (
  root: string,
  sources: readonly string[],
): Promise<string> => {
  const result = await readProject({ root, sources });
  return result._tag === "Err" ? result.error : "no error";
};

Deno.test("readProject names a source entry that does not exist", async () => {
  await withFiles({ "deno.json": "{}" }, async (root) => {
    assertStringIncludes(await errorOf(root, ["absent"]), "absent");
  });
});

Deno.test("readProject refuses a list that gives no source file", async () => {
  await withFiles(
    { "deno.json": "{}", "docs/notes.md": "text\n" },
    async (root) => {
      assertEquals(await errorOf(root, []), "No sources");
      assertEquals(await errorOf(root, ["docs"]), "No source file in docs");
    },
  );
});

Deno.test("readProject names each file that does not parse", async () => {
  await withFiles({
    "deno.json": "{}",
    "src/one.ts": "export const = ;\n",
    "src/two.ts": "import {\n",
  }, async (root) => {
    const error = await errorOf(root, ["src"]);
    assertStringIncludes(error, "src/one.ts");
    assertStringIncludes(error, "src/two.ts");
  });
});

Deno.test("readProject refuses a symbolic link in the sources", async () => {
  await withFiles({
    "deno.json": "{}",
    "real.ts": "export const real = 1;\n",
    "src/plain.ts": "export const plain = 1;\n",
  }, async (root) => {
    await Deno.symlink(join(root, "real.ts"), join(root, "src/linked.ts"));
    for (const source of ["src", "src/linked.ts"]) {
      const error = await errorOf(root, [source]);
      assertStringIncludes(error, "Unexpected symbolic link");
      assertStringIncludes(error, "linked.ts");
    }
  });
});
