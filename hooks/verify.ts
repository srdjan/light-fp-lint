// @light-fp adapter -- hook protocol, filesystem, and subprocess effects live here.
import { dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type StopInput = Readonly<{
  cwd: string;
  stopHookActive: boolean;
}>;

export type ParsedStopInput =
  | Readonly<{ _tag: "ValidInput"; input: StopInput }>
  | Readonly<{ _tag: "InvalidInput" }>;

export type FileKind = "File" | "Missing" | "Failure";

export type LintResult =
  | Readonly<{ _tag: "LintFinished"; code: number }>
  | Readonly<{ _tag: "LintProcessFailure" }>;

export type PluginDetection =
  | Readonly<{ _tag: "Active" }>
  | Readonly<{ _tag: "Inactive" }>
  | Readonly<{ _tag: "UntrustedPlugin" }>
  | Readonly<{ _tag: "DetectionFailure" }>;

export type PluginPreflight =
  | "Trusted"
  | "Inactive"
  | "UntrustedPlugin"
  | "Failure";

export type VerifyCapabilities = Readonly<{
  fileKind: (path: string) => Promise<FileKind>;
  detectLightFp: (
    cwd: string,
    configPath: string,
  ) => Promise<PluginDetection>;
  runLint: (cwd: string) => Promise<LintResult>;
}>;

export type StopResponse =
  | Readonly<Record<string, never>>
  | Readonly<{ decision: "block"; reason: string }>
  | Readonly<{ continue: false; stopReason: string }>;

type ConfigDiscovery =
  | Readonly<{ _tag: "NoConfig" }>
  | Readonly<{ _tag: "Config"; directory: string; path: string }>
  | Readonly<{ _tag: "DiscoveryFailure" }>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stripJsoncComments = (source: string): string | undefined => {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      let closed = false;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) return undefined;
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
};

const stripTrailingCommas = (source: string): string => {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (
        j < source.length &&
        (source[j] === " " || source[j] === "\t" || source[j] === "\r" ||
          source[j] === "\n")
      ) {
        j += 1;
      }
      if (source[j] === "}" || source[j] === "]") {
        i += 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
};

export const parseJsonc = (source: string): unknown => {
  const withoutComments = stripJsoncComments(source);
  if (withoutComments === undefined) return undefined;
  try {
    return JSON.parse(stripTrailingCommas(withoutComments));
  } catch {
    return undefined;
  }
};

const bundledPlugin = fileURLToPath(
  new URL("../src/mod.ts", import.meta.url),
);

const windowsDrivePath = /^[a-zA-Z]:[\\/]/;
const trustedJsrPlugin = /^jsr:@srdjan\/light-fp-lint(?:@[^/\s?#]+)?$/;

const isLocalPluginSpecifier = (specifier: string): boolean =>
  specifier.startsWith("./") ||
  specifier.startsWith("../") ||
  specifier.startsWith("/") ||
  isAbsolute(specifier) ||
  windowsDrivePath.test(specifier);

const resolveLocalPluginPath = (
  specifier: string,
  configDir: string,
): string | undefined => {
  if (specifier.startsWith("file:")) {
    let url: URL;
    try {
      url = new URL(specifier);
    } catch {
      return undefined;
    }
    if (url.protocol !== "file:" || url.search !== "" || url.hash !== "") {
      return undefined;
    }
    try {
      return fileURLToPath(url);
    } catch {
      return undefined;
    }
  }
  if (isLocalPluginSpecifier(specifier)) {
    return resolve(configDir, specifier);
  }
  return undefined;
};

const canonicalizePath = async (
  path: string,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<string> => (await realPath(path)) ?? normalize(path);

const sameCanonicalPath = async (
  left: string,
  right: string,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<boolean> =>
  (await canonicalizePath(left, realPath)) ===
    (await canonicalizePath(right, realPath));

export const isTrustedLightFpPlugin = async (
  specifier: string,
  configDir: string,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<boolean> => {
  if (trustedJsrPlugin.test(specifier)) return true;
  const localPath = resolveLocalPluginPath(specifier, configDir);
  if (localPath === undefined) return false;
  return await sameCanonicalPath(localPath, bundledPlugin, realPath);
};

type ExtractedPlugins =
  | Readonly<{ _tag: "Plugins"; specifiers: readonly string[] }>
  | Readonly<{ _tag: "Invalid" }>;

const extractLintPlugins = (
  config: Readonly<Record<string, unknown>>,
): ExtractedPlugins => {
  if (!Object.hasOwn(config, "lint") || config.lint === undefined) {
    return { _tag: "Plugins", specifiers: [] };
  }
  if (!isRecord(config.lint)) return { _tag: "Invalid" };
  if (
    !Object.hasOwn(config.lint, "plugins") || config.lint.plugins === undefined
  ) {
    return { _tag: "Plugins", specifiers: [] };
  }
  if (
    !Array.isArray(config.lint.plugins) ||
    !config.lint.plugins.every((entry): entry is string =>
      typeof entry === "string"
    )
  ) {
    return { _tag: "Invalid" };
  }
  return { _tag: "Plugins", specifiers: config.lint.plugins };
};

type WorkspaceMembers =
  | Readonly<{ _tag: "None" }>
  | Readonly<{ _tag: "Members"; entries: readonly string[] }>
  | Readonly<{ _tag: "Invalid" }>;

const extractWorkspaceMembers = (
  config: Readonly<Record<string, unknown>>,
): WorkspaceMembers => {
  if (!Object.hasOwn(config, "workspace") || config.workspace === undefined) {
    return { _tag: "None" };
  }
  if (Array.isArray(config.workspace)) {
    return config.workspace.every((entry): entry is string =>
        typeof entry === "string"
      )
      ? { _tag: "Members", entries: config.workspace }
      : { _tag: "Invalid" };
  }
  if (isRecord(config.workspace)) {
    if (
      !Object.hasOwn(config.workspace, "members") ||
      config.workspace.members === undefined
    ) {
      return { _tag: "None" };
    }
    return Array.isArray(config.workspace.members) &&
        config.workspace.members.every((entry): entry is string =>
          typeof entry === "string"
        )
      ? { _tag: "Members", entries: config.workspace.members }
      : { _tag: "Invalid" };
  }
  return { _tag: "Invalid" };
};

const isGlobPattern = (entry: string): boolean => /[*?[]/.test(entry);

const globBaseDirectory = (entry: string, workspaceDir: string): string => {
  const segments = entry.split(/[\\/]/);
  const staticSegments: string[] = [];
  for (const segment of segments) {
    if (isGlobPattern(segment)) break;
    staticSegments.push(segment);
  }
  return resolve(workspaceDir, staticSegments.join("/") || ".");
};

const isWithinDirectory = (child: string, parent: string): boolean => {
  const normalizedChild = child.replaceAll("\\", "/");
  const normalizedParent = parent.replaceAll("\\", "/");
  if (normalizedChild === normalizedParent) return true;
  const prefix = normalizedParent.endsWith("/")
    ? normalizedParent
    : `${normalizedParent}/`;
  return normalizedChild.startsWith(prefix);
};

type WorkspaceMatch = "Matched" | "NoMatch" | "Ambiguous";

const matchesWorkspaceMember = async (
  entries: readonly string[],
  workspaceDir: string,
  memberDir: string,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<WorkspaceMatch> => {
  const canonicalMember = await canonicalizePath(memberDir, realPath);
  for (const entry of entries) {
    if (isGlobPattern(entry)) {
      const base = await canonicalizePath(
        globBaseDirectory(entry, workspaceDir),
        realPath,
      );
      if (isWithinDirectory(canonicalMember, base)) return "Ambiguous";
      continue;
    }
    const candidate = await canonicalizePath(
      resolve(workspaceDir, entry),
      realPath,
    );
    if (candidate === canonicalMember) return "Matched";
  }
  return "NoMatch";
};

type ConfigEntry = Readonly<{ specifier: string; configDir: string }>;

const readConfigRecord = async (
  path: string,
  readTextFile: (path: string) => Promise<string | undefined>,
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  const text = await readTextFile(path);
  if (text === undefined) return undefined;
  const parsed = parseJsonc(text);
  return isRecord(parsed) ? parsed : undefined;
};

const findConfigInDirectory = async (
  directory: string,
  fileKind: (path: string) => Promise<FileKind>,
): Promise<string | "Missing" | "Failure"> => {
  for (const name of ["deno.json", "deno.jsonc"] as const) {
    const path = join(directory, name);
    const kind = await fileKind(path);
    if (kind === "Failure") return "Failure";
    if (kind === "File") return path;
  }
  return "Missing";
};

const collectDescendantPlugins = async (
  rootConfig: Readonly<Record<string, unknown>>,
  rootDir: string,
  entries: ConfigEntry[],
  readTextFile: (path: string) => Promise<string | undefined>,
  fileKind: (path: string) => Promise<FileKind>,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<"Ok" | "Failure"> => {
  const visited = new Set<string>([await canonicalizePath(rootDir, realPath)]);
  const queue: Array<
    Readonly<{ config: Readonly<Record<string, unknown>>; dir: string }>
  > = [{ config: rootConfig, dir: rootDir }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const workspace = extractWorkspaceMembers(current.config);
    if (workspace._tag === "Invalid") return "Failure";
    if (workspace._tag === "None") continue;
    for (const memberEntry of workspace.entries) {
      if (isGlobPattern(memberEntry)) return "Failure";
      const memberDir = resolve(current.dir, memberEntry);
      const canonicalMemberDir = await canonicalizePath(memberDir, realPath);
      if (visited.has(canonicalMemberDir)) continue;
      visited.add(canonicalMemberDir);
      const memberConfigPath = await findConfigInDirectory(memberDir, fileKind);
      if (memberConfigPath === "Failure") return "Failure";
      if (memberConfigPath === "Missing") continue;
      const memberConfig = await readConfigRecord(
        memberConfigPath,
        readTextFile,
      );
      if (memberConfig === undefined) return "Failure";
      const memberPlugins = extractLintPlugins(memberConfig);
      if (memberPlugins._tag === "Invalid") return "Failure";
      for (const specifier of memberPlugins.specifiers) {
        entries.push({ specifier, configDir: memberDir });
      }
      queue.push({ config: memberConfig, dir: memberDir });
    }
  }
  return "Ok";
};

export const inspectConfigPlugins = async (
  configPath: string,
  readTextFile: (path: string) => Promise<string | undefined>,
  fileKind: (path: string) => Promise<FileKind>,
  realPath: (path: string) => Promise<string | undefined>,
): Promise<PluginPreflight> => {
  const initial = await readConfigRecord(configPath, readTextFile);
  if (initial === undefined) return "Failure";

  const entries: ConfigEntry[] = [];
  const initialPlugins = extractLintPlugins(initial);
  if (initialPlugins._tag === "Invalid") return "Failure";
  const initialDir = dirname(configPath);
  for (const specifier of initialPlugins.specifiers) {
    entries.push({ specifier, configDir: initialDir });
  }

  const descendants = await collectDescendantPlugins(
    initial,
    initialDir,
    entries,
    readTextFile,
    fileKind,
    realPath,
  );
  if (descendants === "Failure") return "Failure";

  let currentMemberDir = initialDir;
  let searchDir = dirname(initialDir);
  while (searchDir !== currentMemberDir) {
    const ancestorConfigPath = await findConfigInDirectory(searchDir, fileKind);
    if (ancestorConfigPath === "Failure") return "Failure";
    if (ancestorConfigPath !== "Missing") {
      const ancestor = await readConfigRecord(ancestorConfigPath, readTextFile);
      if (ancestor === undefined) return "Failure";
      const workspace = extractWorkspaceMembers(ancestor);
      if (workspace._tag === "Invalid") return "Failure";
      if (workspace._tag === "Members") {
        const match = await matchesWorkspaceMember(
          workspace.entries,
          searchDir,
          currentMemberDir,
          realPath,
        );
        if (match === "Ambiguous") return "Failure";
        if (match === "Matched") {
          const parentPlugins = extractLintPlugins(ancestor);
          if (parentPlugins._tag === "Invalid") return "Failure";
          for (const specifier of parentPlugins.specifiers) {
            entries.push({ specifier, configDir: searchDir });
          }
          currentMemberDir = searchDir;
        }
      }
    }
    const parent = dirname(searchDir);
    if (parent === searchDir) break;
    searchDir = parent;
  }

  let hasTrusted = false;
  let hasUntrusted = false;
  for (const entry of entries) {
    if (
      await isTrustedLightFpPlugin(entry.specifier, entry.configDir, realPath)
    ) {
      hasTrusted = true;
    } else {
      hasUntrusted = true;
    }
  }

  if (!hasTrusted) return "Inactive";
  if (hasUntrusted) return "UntrustedPlugin";
  return "Trusted";
};

export const parseStopInput = (raw: string): ParsedStopInput => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { _tag: "InvalidInput" };
  }
  if (
    !isRecord(parsed) || parsed.hook_event_name !== "Stop" ||
    typeof parsed.cwd !== "string" || parsed.cwd.length === 0 ||
    !isAbsolute(parsed.cwd) || typeof parsed.stop_hook_active !== "boolean"
  ) {
    return { _tag: "InvalidInput" };
  }
  return {
    _tag: "ValidInput",
    input: {
      cwd: parsed.cwd,
      stopHookActive: parsed.stop_hook_active,
    },
  };
};

const discoverConfig = async (
  cwd: string,
  capabilities: VerifyCapabilities,
): Promise<ConfigDiscovery> => {
  let directory = cwd;
  while (true) {
    for (const name of ["deno.json", "deno.jsonc"] as const) {
      const path = join(directory, name);
      const kind = await capabilities.fileKind(path);
      if (kind === "Failure") return { _tag: "DiscoveryFailure" };
      if (kind === "File") {
        return { _tag: "Config", directory, path };
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return { _tag: "NoConfig" };
    directory = parent;
  }
};

const lintFailure = (stopHookActive: boolean): StopResponse =>
  stopHookActive
    ? {
      continue: false,
      stopReason:
        "Light FP validation still fails after one correction attempt. Run deno lint and fix the design before continuing.",
    }
    : {
      decision: "block",
      reason:
        "Light FP validation failed. Run deno lint, inspect the local diagnostics, and fix the design.",
    };

const lintProcessFailure = (): StopResponse => ({
  continue: false,
  stopReason:
    "Light FP validation could not start deno lint. Check that deno is available on PATH and allowed by the hook configuration.",
});

export const verifyStop = async (
  raw: string,
  capabilities: VerifyCapabilities,
): Promise<StopResponse> => {
  const parsed = parseStopInput(raw);
  if (parsed._tag === "InvalidInput") {
    return {
      continue: false,
      stopReason: "Light FP validation received invalid Stop hook input.",
    };
  }

  const config = await discoverConfig(parsed.input.cwd, capabilities);
  if (config._tag === "NoConfig") return {};
  if (config._tag === "DiscoveryFailure") {
    return {
      continue: false,
      stopReason:
        "Light FP validation could not inspect the Deno configuration.",
    };
  }
  let detection: PluginDetection;
  try {
    detection = await capabilities.detectLightFp(
      config.directory,
      config.path,
    );
  } catch {
    detection = { _tag: "DetectionFailure" };
  }
  switch (detection._tag) {
    case "Inactive":
      return {};
    case "UntrustedPlugin":
      return {
        continue: false,
        stopReason:
          "Light FP validation skipped automatic deno lint because the configuration declares additional unverified lint plugins. Run deno lint manually after reviewing them.",
      };
    case "DetectionFailure":
      return {
        continue: false,
        stopReason:
          "Light FP validation could not inspect the effective Deno lint configuration.",
      };
    case "Active":
      break;
  }

  let lint: LintResult;
  try {
    lint = await capabilities.runLint(config.directory);
  } catch {
    lint = { _tag: "LintProcessFailure" };
  }
  switch (lint._tag) {
    case "LintFinished":
      return lint.code === 0 ? {} : lintFailure(parsed.input.stopHookActive);
    case "LintProcessFailure":
      return lintProcessFailure();
  }
};

const activationProbe = fileURLToPath(
  new URL("./activation_probe.ts", import.meta.url),
);

const bundledConfigs: readonly string[] = [
  fileURLToPath(new URL("../deno.json", import.meta.url)),
  fileURLToPath(new URL("../deno.jsonc", import.meta.url)),
];

type LintJson = Readonly<{
  diagnostics: readonly unknown[];
  errors: readonly unknown[];
}>;

const parseLintJson = (source: string): LintJson | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return undefined;
  }
  if (
    !isRecord(parsed) || !Array.isArray(parsed.diagnostics) ||
    !Array.isArray(parsed.errors)
  ) return undefined;
  return { diagnostics: parsed.diagnostics, errors: parsed.errors };
};

const diagnosticCode = (diagnostic: unknown): string | undefined =>
  isRecord(diagnostic) && typeof diagnostic.code === "string"
    ? diagnostic.code
    : undefined;

const fileKind = async (path: string): Promise<FileKind> => {
  try {
    return (await Deno.stat(path)).isFile ? "File" : "Missing";
  } catch (error: unknown) {
    return error instanceof Deno.errors.NotFound ? "Missing" : "Failure";
  }
};

const readTextFile = async (path: string): Promise<string | undefined> => {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return undefined;
  }
};

const realPath = async (path: string): Promise<string | undefined> => {
  try {
    return await Deno.realPath(path);
  } catch {
    return undefined;
  }
};

const isBundledConfig = async (configPath: string): Promise<boolean> => {
  for (const bundledConfig of bundledConfigs) {
    if (await sameCanonicalPath(configPath, bundledConfig, realPath)) {
      return true;
    }
  }
  return false;
};

export const productionCapabilities: VerifyCapabilities = {
  fileKind,
  detectLightFp: async (cwd, configPath) => {
    const preflight = await inspectConfigPlugins(
      configPath,
      readTextFile,
      fileKind,
      realPath,
    );
    switch (preflight) {
      case "Inactive":
        return { _tag: "Inactive" };
      case "UntrustedPlugin":
        return { _tag: "UntrustedPlugin" };
      case "Failure":
        return { _tag: "DetectionFailure" };
      case "Trusted":
        break;
    }
    // This checkout excludes the deliberately invalid probe from normal lint.
    // Its package test pins the local plugin configuration, so activation is
    // known without asking Deno to lint an excluded target.
    if (await isBundledConfig(configPath)) return { _tag: "Active" };
    try {
      const output = await new Deno.Command("deno", {
        args: [
          "lint",
          "--json",
          `--config=${configPath}`,
          activationProbe,
        ],
        cwd,
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
      const result = parseLintJson(new TextDecoder().decode(output.stdout));
      if (!result || result.errors.length > 0) {
        return { _tag: "DetectionFailure" };
      }
      if (
        result.diagnostics.some((diagnostic) =>
          diagnosticCode(diagnostic)?.startsWith("light-fp/") === true
        )
      ) return { _tag: "Active" };
      return { _tag: "Inactive" };
    } catch {
      return { _tag: "DetectionFailure" };
    }
  },
  runLint: async (cwd) => {
    try {
      const output = await new Deno.Command("deno", {
        args: ["lint"],
        cwd,
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
      return { _tag: "LintFinished", code: output.code };
    } catch {
      return { _tag: "LintProcessFailure" };
    }
  },
};

if (import.meta.main) {
  const raw = await new Response(Deno.stdin.readable).text();
  const response = await verifyStop(raw, productionCapabilities);
  await Deno.stdout.write(new TextEncoder().encode(JSON.stringify(response)));
}
