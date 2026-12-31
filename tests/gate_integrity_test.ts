import { assertEquals, assertStringIncludes } from "@std/assert";
import { cp, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import plugin from "../src/mod.ts";
import { expectedExampleDiagnostics } from "./example_expectations.ts";

const diagnosticIds = (
  filename: string,
  source: string,
): readonly string[] =>
  Deno.lint.runPlugin(plugin, filename, source).map((diagnostic) =>
    diagnostic.id
  ).toSorted();

Deno.test("gate integrity: a bare file ignore is reported", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/domain/a.ts",
      "// deno-lint-ignore-file\nexport function f(): undefined { return undefined; }\n",
    ),
    ["light-fp/require-ignore-reason"],
  );
});

Deno.test("gate integrity: a reason cannot authorize a bare file ignore", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/domain/a.ts",
      "// deno-lint-ignore-file -- legacy file\nexport function f(): undefined { return undefined; }\n",
    ),
    ["light-fp/require-ignore-reason"],
  );
});

Deno.test("gate integrity: a foreign named file ignore is allowed", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/domain/a.ts",
      "// deno-lint-ignore-file no-explicit-any\nexport function f(): undefined { return undefined; }\n",
    ),
    [],
  );
});

Deno.test("gate integrity: infra imports cross the layer boundary", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/domain/a.ts",
      'import { query } from "../infra/db.ts";\n',
    ),
    ["light-fp/layer-boundary"],
  );
});

Deno.test("gate integrity: every adapter path convention crosses the boundary", () => {
  for (
    const specifier of [
      "../main.ts",
      "../adapter.ts",
      "../adapters/http.ts",
      "../infra.ts?worker",
      "../scripts/task.mts#entry",
      "../bin/tool.cts",
    ]
  ) {
    assertEquals(
      diagnosticIds(
        "/repo/src/domain/a.ts",
        `import { effect } from "${specifier}";\n`,
      ),
      ["light-fp/layer-boundary"],
      specifier,
    );
  }
});

Deno.test("gate integrity: prelude imports cannot cross into adapters", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/prelude/a.ts",
      '// @light-fp prelude\nimport { query } from "../adapters/db.ts";\n',
    ),
    ["light-fp/layer-boundary"],
  );
});

Deno.test("gate integrity: an invalid pragma stays strict on an adapter path", () => {
  assertEquals(
    diagnosticIds(
      "/repo/src/adapters/a.ts",
      "// @light-fp bogus\nexport const now = Date.now();\nexport class Service {}\n",
    ),
    [
      "light-fp/layer-boundary",
      "light-fp/no-ambient-effects",
      "light-fp/no-oo",
      // The initializer call runs at import; pure-module owns that.
      "light-fp/pure-module",
    ],
  );
});

Deno.test("gate integrity: layer resolution passes its own relative-path gate", async () => {
  const source = await Deno.readTextFile("src/layer.ts");
  assertEquals(diagnosticIds("src/layer.ts", source), [
    "light-fp/ambient-names",
    "light-fp/no-ambient-effects",
    "light-fp/no-throw",
  ]);
});

Deno.test("gate integrity: project coverage and strict CLI in a tree without Git", async (test) => {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "light-fp-coverage-test-" }),
  );
  const runner = "tools/project_coverage_test.ts";
  const write = async (path: string, text: string) => {
    const file = join(root, path);
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, text);
  };
  const run = async (mode: readonly string[] = []) => {
    const output = await new Deno.Command(Deno.execPath(), {
      args: ["test", "-A", runner, ...mode],
      cwd: root,
      env: { NO_COLOR: "1" },
    }).output();
    const decoder = new TextDecoder();
    return {
      code: output.code,
      text: decoder.decode(output.stdout) + decoder.decode(output.stderr),
    };
  };

  const pluginPath = fileURLToPath(new URL("../src/mod.ts", import.meta.url));
  const lint = { plugins: [pluginPath] };
  const config = JSON.stringify({ lint });
  const examplesConfig = JSON.stringify({
    lint,
    compilerOptions: { strict: true, noUncheckedIndexedAccess: true },
  });
  const clean = "export const value = 1;\n";
  const source = "src/proof.ts";
  const positive = "examples/src/domain/auth_flow.good.ts";
  const newExample = "examples/src/domain/unclassified.ts";
  try {
    for (
      const path of [
        runner,
        "tools/project_inventory.ts",
        "tools/project_facts.ts",
        "tests/example_expectations.ts",
        "src/layer.ts",
        "src/rules/require_ignore_reason.ts",
      ]
    ) {
      await cp(
        fileURLToPath(new URL(`../${path}`, import.meta.url)),
        join(root, path),
      );
    }
    await write("deno.json", config);
    await write("examples/deno.json", examplesConfig);
    for (
      const [name, diagnostics] of Object.entries(expectedExampleDiagnostics)
    ) {
      await write(
        `examples/src/${name}`,
        diagnostics.length ? "export const invalid: string = 0;\n" : clean,
      );
    }

    await test.step("reports missing and unclassified files together", async () => {
      await Deno.remove(join(root, positive));
      await write(newExample, clean);
      const result = await run();
      await Deno.remove(join(root, newExample));
      await write(positive, clean);
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        `Missing example: ${join(root, positive)}`,
      );
      assertStringIncludes(
        result.text,
        `Unclassified example: ${join(root, newExample)}`,
      );
    });

    await test.step("preflight reports prohibited suppressions and invalid layers", async () => {
      await write(
        source,
        '// deno-lint-ignore-file\nexport function hidden(): never { throw "hidden"; }\n',
      );
      await write(
        positive,
        "// deno-lint-ignore-file light-fp/no-throw\n" + clean,
      );
      await write(
        "src/adapters/classified.mts",
        "// @light-fp other\n" + clean,
      );
      const result = await run();
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        `${source}: A whole file cannot opt out of light-fp rules this way.`,
      );
      assertStringIncludes(
        result.text,
        `${positive}: A whole file cannot opt out of light-fp rules this way.`,
      );
      assertStringIncludes(
        result.text,
        'src/adapters/classified.mts: Unknown light-fp layer "other".',
      );
    });

    await test.step("accepts a named foreign ignore, string marker, and pragma override", async () => {
      await write(
        source,
        '// deno-lint-ignore-file no-unused-vars\nconst unused = 1;\nexport const marker = "// deno-lint-ignore-file";\n',
      );
      await write(positive, clean);
      await write(
        "src/adapters/classified.mts",
        "// @light-fp prelude\n" + clean,
      );
      const result = await run();
      assertEquals(result.code, 0, result.text);
      assertStringIncludes(result.text, "src/adapters/classified.mts: prelude");
    });

    await test.step("detects a config that silently skips an explicit root", async () => {
      await write(
        "deno.json",
        JSON.stringify({ lint: { ...lint, exclude: [source] } }),
      );
      const result = await run();
      await write("deno.json", config);
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        "deno.json: expected lint to check 4 files.",
      );
      assertStringIncludes(result.text, "Checked 3 files");
    });

    await test.step("detects a config without the Light FP plugin", async () => {
      await write("examples/deno.json", "{}");
      const result = await run();
      await write("examples/deno.json", examplesConfig);
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        "examples/deno.json: the Light FP activation probe did not report light-fp/no-throw.",
      );
    });

    await test.step("rejects an example root below a linked directory", async () => {
      const examples = join(root, "examples");
      const target = join(root, "linked-examples");
      await Deno.rename(examples, target);
      await symlink(target, examples, "junction");
      const result = await run();
      await Deno.remove(examples);
      await Deno.rename(target, examples);
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        `Unexpected symbolic link in project root: ${join(examples, "src")}`,
      );
    });

    await test.step("checks positive roots with the strict profile", async () => {
      const cleanResult = await run(["--", "strict"]);
      assertEquals(cleanResult.code, 0, cleanResult.text);
      await write(positive, 'export const first: string = ["one"][0];\n');
      const result = await run(["--", "strict"]);
      assertEquals(result.code, 1, result.text);
      assertStringIncludes(
        result.text,
        "Type 'string | undefined' is not assignable to type 'string'.",
      );
      assertStringIncludes(result.text, positive);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
