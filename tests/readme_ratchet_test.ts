// @light-fp adapter -- this test reads the README and drives the real Deno CLI.
import { assertEquals, assertStringIncludes } from "@std/assert";

const readmeUrl = new URL("../README.md", import.meta.url);
const modUrl = new URL("../src/mod.ts", import.meta.url).href;
const readmeText = async (): Promise<string> =>
  (await Deno.readTextFile(readmeUrl)).replaceAll("\r\n", "\n");

const ratchetRecipe = (readme: string): string =>
  readme
    .slice(readme.indexOf("**By ratchet.**"))
    .split("```ts\n")[1]
    .split("\n```")[0]
    .replace(/jsr:@srdjan\/light-fp-lint@\^[0-9.]+/, modUrl);

Deno.test("README: the ratchet recipe typechecks", async () => {
  const directory = await Deno.makeTempDir({ prefix: "light fp ratchet " });
  try {
    const file = `${directory}/ratchet_test.ts`;
    await Deno.writeTextFile(
      file,
      ratchetRecipe(await readmeText()),
    );
    const output = await new Deno.Command(Deno.execPath(), {
      args: ["check", "--no-lock", file],
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(
      output.code,
      0,
      new TextDecoder().decode(output.stderr),
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

const throwing = "export function fail(): never { throw 1; }";
const coercing = "export function value(): number { return +1; }";
const baselineEntry =
  '  "src/legacy.ts": ["light-fp/no-throw", "light-fp/operator-forms"],';
const pathImport =
  'import { join, relative, SEPARATOR } from "jsr:@std/path@^1.0.0";';
const byRuleCases = [
  {
    name: "reordered diagnostics with Windows path keys pass",
    files: [`${coercing}\n${throwing}`],
    pathImport: [
      'import { join } from "jsr:@std/path@^1.0.0";',
      'import { relative, SEPARATOR } from "jsr:@std/path@^1.0.0/windows";',
    ].join("\n"),
    baselineEntry,
    code: 0,
    message: "ok | 1 passed | 0 failed",
  },
  {
    name: "a same-count rule swap fails",
    files: [`${throwing}\nexport type Shape = { value: number };`],
    baselineEntry,
    code: 1,
    message:
      'lint debt changed: {"src/legacy.ts":["light-fp/no-throw","light-fp/readonly-data"]}',
  },
  {
    name: "an extra finding under the same rule fails",
    files: [
      `${throwing}\n${coercing}\nexport function other(): never { throw 2; }`,
    ],
    baselineEntry,
    code: 1,
    message:
      'lint debt changed: {"src/legacy.ts":["light-fp/no-throw","light-fp/no-throw","light-fp/operator-forms"]}',
  },
  {
    name: "a reduction requires tightening the baseline",
    files: [throwing],
    baselineEntry,
    code: 1,
    message: 'lint debt changed: {"src/legacy.ts":["light-fp/no-throw"]}',
  },
  {
    name: "a clean nonempty scan passes",
    files: ["export const value = 0;"],
    baselineEntry: "",
    code: 0,
    message: "ok | 1 passed | 0 failed",
  },
  {
    name: "an empty scan fails",
    files: [],
    baselineEntry: "",
    code: 1,
    message: "no files were measured",
  },
];

for (const scenario of byRuleCases) {
  Deno.test(`README: rule-level ratchet ${scenario.name}`, async () => {
    const readme = await readmeText();
    const shared = ratchetRecipe(readme).split("const baseline:")[0];
    assertStringIncludes(shared, pathImport);
    const reader = shared.replace(
      pathImport,
      scenario.pathImport ?? pathImport,
    );
    const recipe = readme.split("### Ratchet by file and rule\n")[1]
      ?.split("```ts\n")[1]?.split("\n```")[0];
    if (recipe === undefined) {
      throw new Error("README rule-level ratchet is missing");
    }
    const directory = await Deno.makeTempDir({
      prefix: "light fp rule ratchet ",
    });
    try {
      await Deno.mkdir(`${directory}/src`);
      for (const source of scenario.files) {
        await Deno.writeTextFile(`${directory}/src/legacy.ts`, source);
      }
      const source = recipe.replace(baselineEntry, scenario.baselineEntry);
      await Deno.writeTextFile(`${directory}/ratchet_test.ts`, reader + source);
      const output = await new Deno.Command(Deno.execPath(), {
        args: [
          "test",
          "--no-lock",
          "--allow-read=src",
          "ratchet_test.ts",
        ],
        cwd: directory,
        env: { NO_COLOR: "1" },
        stdout: "piped",
        stderr: "piped",
      }).output();
      const decoder = new TextDecoder();
      const report = decoder.decode(output.stdout) +
        decoder.decode(output.stderr);
      assertEquals(output.code, scenario.code, report);
      assertStringIncludes(report, scenario.message);
    } finally {
      await Deno.remove(directory, { recursive: true });
    }
  });
}
