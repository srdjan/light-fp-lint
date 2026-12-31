import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

const root = fromFileUrl(new URL("..", import.meta.url));

type PackageConfig = Readonly<{
  name: string;
  version: string;
  exports: Readonly<Record<string, string>>;
  publish: Readonly<{ include: readonly string[] }>;
  lint: Readonly<{
    exclude: readonly string[];
    plugins: readonly string[];
  }>;
}>;

const readPackage = async (): Promise<PackageConfig> =>
  JSON.parse(await Deno.readTextFile(join(root, "deno.json")));

const markdownTargets = (markdown: string): readonly string[] =>
  [...markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);

const relativeFileTargets = (markdown: string): readonly string[] =>
  markdownTargets(markdown).filter((target) =>
    !target.startsWith("#") && !/^[a-z][a-z0-9+.-]*:/i.test(target)
  );

const isPublishedPath = (
  path: string,
  included: readonly string[],
): boolean =>
  included.some((entry) => path === entry || path.startsWith(`${entry}/`));

Deno.test("package: deno.json is the single package authority", async () => {
  const config = await readPackage();

  assertEquals(config.name, "@srdjan/light-fp-lint");
  assertEquals(/^\d+\.\d+\.\d+$/.test(config.version), true);
  assertEquals(config.exports, {
    ".": "./src/mod.ts",
    "./hook": "./src/cli/hook.ts",
    "./project": "./src/project.ts",
  });
  assertEquals(config.publish.include, [
    "src",
    "README.md",
    "LICENSE",
    "deno.json",
  ]);
  assertEquals(config.lint.plugins, ["./src/mod.ts"]);
  assertEquals(config.lint.exclude.includes("hooks/activation_probe.ts"), true);

  const jsrConfig = await Deno.stat(join(root, "jsr.json")).then(
    () => "Present" as const,
    (error: unknown) =>
      error instanceof Deno.errors.NotFound
        ? "Absent" as const
        : Promise.reject(error),
  );
  assertEquals(jsrConfig, "Absent");
});

Deno.test("package: repository-only paths stay outside the publish set", async () => {
  const included = new Set((await readPackage()).publish.include);

  for (
    const repositoryOnly of [
      ".codex-plugin",
      ".agents",
      "skills",
      "hooks",
      "tests",
      ".github",
    ]
  ) {
    assertEquals(included.has(repositoryOnly), false, repositoryOnly);
  }
});

Deno.test("package: Codex plugin manifest references the root bundle", async () => {
  const config = await readPackage();
  const manifestPath = join(root, ".codex-plugin", "plugin.json");
  const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
  assertEquals(manifest.name, "light-fp");
  assertEquals(manifest.version, config.version);
  assertEquals(Object.hasOwn(manifest, "skills"), false);
  assertEquals(manifest.hooks, "./hooks/hooks.json");
  assertEquals(Object.hasOwn(manifest, "mcpServers"), false);
  assertEquals(Object.hasOwn(manifest, "mcp_servers"), false);

  const hooks = JSON.parse(
    await Deno.readTextFile(join(root, "hooks/hooks.json")),
  );
  const stop = hooks.hooks.Stop[0].hooks[0];
  assertEquals(stop.type, "command");
  assertEquals(
    stop.command,
    'deno run --quiet --allow-read --allow-run=deno "${PLUGIN_ROOT}/hooks/verify.ts"',
  );
  assertEquals(
    stop.commandWindows,
    'deno run --quiet --allow-read --allow-run=deno "%PLUGIN_ROOT%/hooks/verify.ts"',
  );
});

Deno.test("package: README install commands name this release", async () => {
  const config = await readPackage();
  const readme = await Deno.readTextFile(join(root, "README.md"));
  for (
    const releaseReference of [
      `version-${config.version}-blue`,
      `jsr:${config.name}@^${config.version}`,
      `jsr:${config.name}@${config.version}/hook install`,
      `jsr:${config.name}@${config.version}/hook status`,
      `jsr:${config.name}@${config.version}/hook uninstall`,
    ]
  ) {
    assertEquals(readme.includes(releaseReference), true, releaseReference);
  }

  const registryPlugin = `jsr:${config.name}@^${config.version}`;
  const repositoryDevelopment = "### Repository development";
  const localPlugin = '"plugins": ["./src/mod.ts"]';
  assertEquals(
    readme.indexOf(registryPlugin) < readme.indexOf(repositoryDevelopment),
    true,
  );
  assertEquals(
    readme.indexOf(repositoryDevelopment) < readme.indexOf(localPlugin),
    true,
  );

  const lowerReadme = readme.toLowerCase();
  for (
    const staleClaim of [
      "publication status:",
      "not yet published",
      "after the first publish",
      "until then",
      "do not resolve",
      "delete this note",
      "after the first jsr publish",
    ]
  ) {
    assertEquals(lowerReadme.includes(staleClaim), false, staleClaim);
  }
});

Deno.test("package: relative README links resolve inside the package", async () => {
  const config = await readPackage();
  const readme = await Deno.readTextFile(join(root, "README.md"));

  for (const target of relativeFileTargets(readme)) {
    const path = target.split(/[?#]/, 1)[0].replace(/\/$/, "");
    const exists = await Deno.stat(join(root, path)).then(
      () => true,
      () => false,
    );
    assertEquals(exists, true, `README target does not exist: ${target}`);
    assertEquals(
      isPublishedPath(path, config.publish.include),
      true,
      `README target is outside the published package: ${target}`,
    );
  }
});

Deno.test("package: local marketplace installs this checkout", async () => {
  const marketplace = JSON.parse(
    await Deno.readTextFile(join(root, ".agents/plugins/marketplace.json")),
  );
  assertEquals(marketplace.name, "light-fp-local");
  assertEquals(marketplace.plugins, [{
    name: "light-fp",
    source: { source: "local", path: "./" },
    policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
    category: "Productivity",
  }]);
});

Deno.test("package: a project with stricter type options can import the source", async () => {
  const project = await Deno.makeTempDir({ prefix: "light-fp-strict-" });
  try {
    await Deno.writeTextFile(
      join(project, "deno.json"),
      JSON.stringify({
        compilerOptions: {
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
        },
      }),
    );
    await Deno.writeTextFile(
      join(project, "main.ts"),
      [
        `import plugin from ${JSON.stringify(join(root, "src", "mod.ts"))};`,
        `import { readProject } from ${
          JSON.stringify(join(root, "src", "project.ts"))
        };`,
        "console.log(plugin.name, readProject);\n",
      ].join("\n"),
    );
    const { code, stderr } = await new Deno.Command(Deno.execPath(), {
      args: ["check", "main.ts"],
      cwd: project,
    }).output();
    assertEquals(code, 0, new TextDecoder().decode(stderr));
  } finally {
    await Deno.remove(project, { recursive: true });
  }
});
