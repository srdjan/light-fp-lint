// @light-fp adapter -- this test drives the real Deno CLI.
import { assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import lightFpPlugin from "../src/mod.ts";
import { expectedExampleDiagnostics } from "./example_expectations.ts";

const decoder = new TextDecoder();

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type PluginDiagnostic =
  & Readonly<Record<string, unknown>>
  & Readonly<{ code: string }>;

const isPluginDiagnostic = (
  diagnostic: Readonly<Record<string, unknown>>,
): diagnostic is PluginDiagnostic =>
  typeof diagnostic.code === "string" &&
  diagnostic.code.startsWith("light-fp/");

const pluginDiagnostics = (stdout: Uint8Array): readonly PluginDiagnostic[] => {
  const parsed: unknown = JSON.parse(decoder.decode(stdout));
  if (
    !isRecord(parsed) || !Array.isArray(parsed.diagnostics) ||
    !Array.isArray(parsed.errors)
  ) {
    throw new Error("deno lint returned an invalid JSON envelope");
  }
  assertEquals(parsed.errors, []);
  const diagnostics = parsed.diagnostics.map((diagnostic) => {
    if (!isRecord(diagnostic)) {
      throw new Error("deno lint returned an invalid diagnostic");
    }
    return diagnostic;
  });
  return diagnostics.filter(isPluginDiagnostic);
};

const pluginCodes = (stdout: Uint8Array): readonly string[] =>
  pluginDiagnostics(stdout).map((diagnostic) => diagnostic.code).toSorted();

const runLint = (directory: string, file: string) =>
  new Deno.Command(Deno.execPath(), {
    args: ["lint", "--json", `--config=${join(directory, "deno.json")}`, file],
    cwd: directory,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();

const exampleDiagnostics = (
  stdout: Uint8Array,
  sourceRoot: string,
): Readonly<Record<string, readonly string[]>> => {
  const found = new Map<string, string[]>(
    Object.keys(expectedExampleDiagnostics).map((name): [string, string[]] => [
      name,
      [],
    ]),
  );
  for (const diagnostic of pluginDiagnostics(stdout)) {
    if (typeof diagnostic.filename !== "string") {
      throw new Error("deno lint returned a diagnostic without a filename");
    }
    const path = diagnostic.filename.startsWith("file:")
      ? fromFileUrl(diagnostic.filename)
      : diagnostic.filename;
    const name = relative(sourceRoot, path).replaceAll("\\", "/");
    const codes = found.get(name);
    if (!codes) throw new Error(`unexpected example diagnostic file: ${name}`);
    codes.push(diagnostic.code);
  }
  return Object.fromEntries(
    [...found].map(([name, codes]) => [name, codes.toSorted()]),
  );
};

Deno.test("CLI: the real CLI loads every rule and honors comments", async () => {
  const directory = await Deno.makeTempDir({ prefix: "light fp cli " });
  try {
    const plugin = new URL("../src/mod.ts", import.meta.url).href;
    await Deno.writeTextFile(
      join(directory, "deno.json"),
      JSON.stringify({ lint: { plugins: [plugin] } }),
    );
    const domain = join(directory, "domain.ts");
    const probe = await Deno.readTextFile(
      new URL("../hooks/activation_probe.ts", import.meta.url),
    );
    await Deno.writeTextFile(domain, probe);

    const output = await runLint(directory, domain);
    assertEquals(output.code, 1, decoder.decode(output.stderr));
    assertEquals(
      pluginCodes(output.stdout),
      Object.keys(lightFpPlugin.rules).map((rule) => `light-fp/${rule}`)
        .toSorted(),
    );

    assertEquals(probe.split(/\r?\n/, 1)[0], "// @light-fp domain");
    const layerCases = [
      {
        layer: "prelude",
        expected: [
          "light-fp/layer-boundary",
          "light-fp/no-ambient-effects",
          "light-fp/no-discarded-values",
          "light-fp/no-empty-statement",
          "light-fp/no-hidden-rejection",
          "light-fp/no-oo",
          "light-fp/prefer-type-for-data",
          "light-fp/pure-module",
          "light-fp/readonly-data",
          "light-fp/require-ignore-reason",
        ],
      },
      {
        layer: "adapter",
        expected: [
          "light-fp/no-empty-statement",
          "light-fp/no-hidden-rejection",
          "light-fp/require-ignore-reason",
        ],
      },
    ];
    for (const { layer, expected } of layerCases) {
      const file = join(directory, `${layer}_probe.ts`);
      await Deno.writeTextFile(
        file,
        probe.replace("// @light-fp domain", `// @light-fp ${layer}`),
      );
      const result = await runLint(directory, file);
      assertEquals(result.code, 1, decoder.decode(result.stderr));
      assertEquals(
        pluginCodes(result.stdout),
        expected,
        `${layer} diagnostics`,
      );
    }

    const adapter = join(directory, "adapter.ts");
    await Deno.writeTextFile(
      adapter,
      [
        "// @light-fp adapter",
        "const shared = 0;",
        "export class Service {}",
        "export const fail = (): never => { throw new Error(String(shared)); };",
      ].join("\n"),
    );
    const adapterOutput = await runLint(directory, adapter);
    assertEquals(adapterOutput.code, 0, decoder.decode(adapterOutput.stderr));
    assertEquals(pluginCodes(adapterOutput.stdout), []);

    const hidden = join(directory, "hidden.ts");
    await Deno.writeTextFile(
      hidden,
      [
        "// @light-fp adapter",
        ";",
        'export const fail = (): never => { throw new Error("x"); };',
      ].join("\n"),
    );
    const hiddenOutput = await runLint(directory, hidden);
    assertEquals(pluginCodes(hiddenOutput.stdout), [
      "light-fp/no-empty-statement",
    ]);

    const edgeCases = join(directory, "edge_cases.ts");
    await Deno.writeTextFile(
      edgeCases,
      [
        'import type { Missing } from "./infra.ts?worker";',
        'import { accept, Box, reject } from "./ports.ts";',
        "export const cache = new Box<string, string>();",
        "export type Port = { readonly load: (input: { id: string }) => { value: Missing } };",
        "type Ready = boolean;",
        "type Count = number;",
        "export function discard(ready: Ready): Count {",
        "  ready && accept();",
        "  ready ? accept() : reject();",
        "  new Box();",
        "  return 1;",
        "}",
      ].join("\n"),
    );
    const edgeOutput = await runLint(directory, edgeCases);
    assertEquals(pluginCodes(edgeOutput.stdout), [
      "light-fp/layer-boundary",
      "light-fp/no-discarded-values",
      "light-fp/no-discarded-values",
      "light-fp/no-discarded-values",
      "light-fp/operator-forms",
      "light-fp/operator-forms",
      "light-fp/pure-module",
    ]);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("CLI: the real CLI matches the exact example corpus", async () => {
  const examplesRoot = fromFileUrl(new URL("../examples", import.meta.url));
  const output = await runLint(examplesRoot, "src");

  assertEquals(output.code, 1, decoder.decode(output.stderr));
  assertEquals(
    exampleDiagnostics(output.stdout, join(examplesRoot, "src")),
    expectedExampleDiagnostics,
  );
});

Deno.test("CLI: the README activation probe reports the documented rules", async () => {
  const readme = (await Deno.readTextFile(
    new URL("../README.md", import.meta.url),
  )).replaceAll("\r\n", "\n");
  const source = readme.split("### Verify activation\n")[1]?.split("```ts\n")[1]
    ?.split("\n```")[0];
  if (source === undefined) {
    throw new Error("README activation probe is missing");
  }

  const directory = await Deno.makeTempDir({ prefix: "light fp activation " });
  try {
    const plugin = new URL("../src/mod.ts", import.meta.url).href;
    await Deno.writeTextFile(
      join(directory, "deno.json"),
      JSON.stringify({ lint: { plugins: [plugin] } }),
    );
    const file = join(directory, "light_fp_probe.ts");
    await Deno.writeTextFile(file, source);
    const active = await runLint(directory, file);
    assertEquals(active.code, 1, decoder.decode(active.stderr));
    assertEquals(pluginCodes(active.stdout), [
      "light-fp/no-ambient-effects",
      "light-fp/pure-module",
    ]);

    await Deno.writeTextFile(file, source.replace("Date.now()", "0"));
    const clean = await runLint(directory, file);
    assertEquals(clean.code, 0, decoder.decode(clean.stderr));
    assertEquals(pluginCodes(clean.stdout), []);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});
