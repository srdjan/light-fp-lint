// @light-fp adapter
import { join, relative, resolve } from "node:path";
import { type Layer, layerOf, readPragma, toPosix } from "../src/layer.ts";
import { requireIgnoreReason } from "../src/rules/require_ignore_reason.ts";
import { expectedExampleDiagnostics } from "../tests/example_expectations.ts";

const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/;

async function filesUnder(directory: string): Promise<string[]> {
  const files: string[] = [];
  for await (const entry of Deno.readDir(directory)) {
    const path = join(directory, entry.name);
    if (entry.isSymlink) throw new Error(`Unexpected symbolic link: ${path}`);
    if (entry.isDirectory) files.push(...await filesUnder(path));
    else if (entry.isFile && sourceExtension.test(entry.name)) files.push(path);
  }
  return files;
}

export async function projectFiles(root: string): Promise<{
  readonly source: readonly string[];
  readonly examples: readonly string[];
}> {
  const checkout = await Deno.realPath(root);
  const sourceRoot = resolve(checkout, "src");
  const examplesRoot = resolve(checkout, "examples/src");
  for (const path of [sourceRoot, examplesRoot]) {
    if (await Deno.realPath(path) !== path) {
      throw new Error(`Unexpected symbolic link in project root: ${path}`);
    }
  }
  const [source, examples] = await Promise.all([
    filesUnder(sourceRoot),
    filesUnder(examplesRoot),
  ]);

  const paths = new Set(
    examples.map((path) => toPosix(relative(examplesRoot, path))),
  );
  const unclassified = [...paths].filter((path) =>
    !Object.hasOwn(expectedExampleDiagnostics, path)
  );
  const missing = Object.keys(expectedExampleDiagnostics).filter((path) =>
    !paths.has(path)
  );
  const problems = [
    ...unclassified.toSorted().map((path) =>
      `Unclassified example: ${join(examplesRoot, path)}`
    ),
    ...missing.toSorted().map((path) =>
      `Missing example: ${join(examplesRoot, path)}`
    ),
  ];
  if (problems.length) throw new Error(problems.join("\n"));
  if (!source.length) throw new Error(`No source files under ${sourceRoot}`);

  const positive = examples.filter((path) =>
    expectedExampleDiagnostics[toPosix(relative(examplesRoot, path))].length ===
      0
  );
  if (!positive.length) {
    throw new Error(`No positive examples under ${examplesRoot}`);
  }

  return { source: source.toSorted(), examples: positive.toSorted() };
}

export function sourceFacts(
  filename: string,
  text: string,
): { readonly layer: Layer; readonly problems: readonly string[] } {
  let layer: Layer = "domain";
  const diagnostics = Deno.lint.runPlugin(
    {
      name: "coverage",
      rules: {
        "require-ignore-reason": requireIgnoreReason,
        layer: {
          create(context) {
            layer = layerOf(filename, context.sourceCode);
            const pragma = readPragma(context.sourceCode);
            if (pragma.kind === "invalid") {
              context.report({
                range: pragma.range,
                message: `Unknown light-fp layer "${pragma.token}".`,
              });
            }
            return {};
          },
        },
      },
    },
    filename,
    text,
  );
  return { layer, problems: diagnostics.map(({ message }) => message) };
}
