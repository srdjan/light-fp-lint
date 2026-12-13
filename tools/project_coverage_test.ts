import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { toPosix } from "../src/layer.ts";
import { projectFiles, sourceFacts } from "./project_inventory.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const sourceConfig = join(root, "deno.json");
const examplesConfig = join(root, "examples/deno.json");
const repoPath = (path: string) => toPosix(relative(root, path));

const runDeno = async (args: readonly string[]) => {
  const output = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    cwd: root,
    env: { NO_COLOR: "1" },
  }).output();
  const decoder = new TextDecoder();
  return {
    code: output.code,
    text: decoder.decode(output.stdout) + decoder.decode(output.stderr),
  };
};

const lint = (config: string, files: readonly string[]) =>
  runDeno(["lint", "--compact", "--config", config, ...files]);

function requireFileCount(
  config: string,
  files: readonly string[],
  text: string,
): void {
  const count = /^Checked (\d+) files?$/m.exec(text)?.[1];
  if (Number(count) !== files.length) {
    throw new Error(
      `${
        repoPath(config)
      }: expected lint to check ${files.length} files.\n${text}`,
    );
  }
}

const mode = Deno.args[0];

Deno.test(
  mode === "strict" ? "strict example check" : "project coverage",
  async () => {
    const { source, examples } = await projectFiles(root);
    if (mode === "strict") {
      const result = await runDeno([
        "check",
        "--config",
        examplesConfig,
        ...examples,
      ]);
      if (result.code !== 0) throw new Error(result.text);
      console.log(
        `Strict check passed for ${examples.length} positive examples.`,
      );
      return;
    }
    if (mode !== undefined) throw new Error(`Unknown project check: ${mode}`);

    const problems: string[] = [];
    const exceptions: string[] = [];
    for (const filename of [...source, ...examples]) {
      const path = repoPath(filename);
      const facts = sourceFacts(filename, await Deno.readTextFile(filename));
      problems.push(...facts.problems.map((problem) => `${path}: ${problem}`));
      if (facts.layer !== "domain") exceptions.push(`${path}: ${facts.layer}`);
    }
    if (problems.length) throw new Error(problems.join("\n"));
    console.log(exceptions.join("\n"));

    const probe = await Deno.makeTempFile({
      prefix: "light-fp-activation-",
      suffix: ".ts",
    });
    try {
      await Deno.writeTextFile(
        probe,
        '// @light-fp domain\nexport function violation(): never { throw "coverage"; }\n',
      );
      for (
        const [config, files] of [[sourceConfig, source], [
          examplesConfig,
          examples,
        ]] as const
      ) {
        const activation = await lint(config, [probe]);
        if (
          activation.code !== 1 ||
          !activation.text.includes("(light-fp/no-throw)")
        ) {
          throw new Error(
            `${
              repoPath(config)
            }: the Light FP activation probe did not report light-fp/no-throw.\n${activation.text}`,
          );
        }

        const result = await lint(config, files);
        if (result.code !== 0) throw new Error(result.text);
        requireFileCount(config, files, result.text);
        console.log(`${repoPath(config)}: ${result.text.trim()}`);
      }
    } finally {
      await Deno.remove(probe);
    }
  },
);
