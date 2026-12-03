// @light-fp adapter -- this tool installs a plugin and runs its command.
import { join } from "node:path";
import config from "../deno.json" with { type: "json" };

const directory = await Deno.makeTempDir({ prefix: "light-fp-install-" });
const decoder = new TextDecoder();
const codexHome = join(directory, "codex");

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (source: string): unknown => {
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
};

const firstOf = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : undefined;

const stopCommand = (source: string): unknown => {
  const manifest = parseJson(source);
  if (!isRecord(manifest) || !isRecord(manifest.hooks)) return undefined;
  const stop = firstOf(manifest.hooks.Stop);
  if (!isRecord(stop)) return undefined;
  const hook = firstOf(stop.hooks);
  return isRecord(hook) ? hook.command : undefined;
};

const install = async (args: readonly string[]): Promise<string> => {
  let output: Deno.CommandOutput;
  try {
    output = await new Deno.Command("codex", {
      args: ["plugin", ...args],
      env: { CODEX_HOME: codexHome },
      stdin: "null",
    }).output();
  } catch (error: unknown) {
    throw error instanceof Deno.errors.NotFound
      ? new Error("The codex command is not on PATH.")
      : error;
  }
  if (!output.success) {
    throw new Error(
      decoder.decode(output.stderr).trim() ||
        decoder.decode(output.stdout).trim(),
    );
  }
  return decoder.decode(output.stdout);
};

try {
  await Deno.mkdir(codexHome);
  await install(["marketplace", "add", Deno.cwd()]);
  await install(["add", "light-fp@light-fp-local"]);
  const list = await install(["list"]);
  if (!/light-fp@light-fp-local\s+installed, enabled\s/.test(list)) {
    throw new Error("The Light FP plugin is absent or disabled.");
  }

  const installed = join(
    codexHome,
    "plugins",
    "cache",
    "light-fp-local",
    "light-fp",
    config.version,
  );
  const command = stopCommand(
    await Deno.readTextFile(join(installed, "hooks", "hooks.json")),
  );
  if (typeof command !== "string") {
    throw new Error("The installed plugin has no Stop command.");
  }

  const fixture = join(directory, "project");
  await Deno.mkdir(join(fixture, "src", "domain"), { recursive: true });
  await Deno.writeTextFile(
    join(fixture, "deno.json"),
    JSON.stringify({ lint: { plugins: [join(installed, "src", "mod.ts")] } }),
  );
  const sourcePath = join(fixture, "src", "domain", "probe.ts");
  const runStop = async (source: string): Promise<string> => {
    await Deno.writeTextFile(sourcePath, source);
    const process = new Deno.Command("sh", {
      args: ["-c", command],
      cwd: fixture,
      env: { PLUGIN_ROOT: installed },
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    const writer = process.stdin.getWriter();
    await writer.write(
      new TextEncoder().encode(JSON.stringify({
        hook_event_name: "Stop",
        cwd: fixture,
        stop_hook_active: false,
      })),
    );
    await writer.close();
    const result = await process.output();
    if (!result.success) throw new Error(decoder.decode(result.stderr).trim());
    return decoder.decode(result.stdout).trim();
  };

  const clean = await runStop("export const now = 0;\n");
  if (clean !== "{}") {
    throw new Error(`Expected the Stop hook to pass: ${clean}`);
  }
  const violation = await runStop("export const now = Date.now();\n");
  const verdict = parseJson(violation);
  if (!isRecord(verdict) || verdict.decision !== "block") {
    throw new Error(`Expected the Stop hook to block: ${violation}`);
  }
  console.log("The installed Light FP Stop hook passed both probes.");
} finally {
  await Deno.remove(directory, { recursive: true });
}
