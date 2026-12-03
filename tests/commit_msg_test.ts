import { assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

const hookSource = fromFileUrl(
  new URL("../.githooks/commit-msg", import.meta.url),
);

const git = async (
  tmp: string,
  args: readonly string[],
): Promise<number> => {
  const output = await new Deno.Command("git", {
    args: [...args],
    cwd: tmp,
    clearEnv: true,
    env: {
      PATH: Deno.env.get("PATH") ?? "",
      HOME: tmp,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(tmp, "global.gitconfig"),
    },
    stdin: "null",
    stdout: "null",
    stderr: "null",
  }).output();
  return output.code;
};

const commitCode = async (subject: string): Promise<number> => {
  const tmp = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(tmp, ".githooks"));
    await Deno.copyFile(hookSource, join(tmp, ".githooks", "commit-msg"));
    await Deno.chmod(join(tmp, ".githooks", "commit-msg"), 0o755);
    await git(tmp, ["init", "--quiet"]);
    await git(tmp, ["config", "user.name", "Probe"]);
    await git(tmp, ["config", "user.email", "probe@example.com"]);
    await git(tmp, ["config", "core.hooksPath", ".githooks"]);
    return await git(tmp, ["commit", "--allow-empty", "-m", subject]);
  } finally {
    await Deno.remove(tmp, { recursive: true });
  }
};

const cases: ReadonlyArray<
  Readonly<{ name: string; subject: string; code: number }>
> = [
  {
    name: "accepts a scoped Conventional Commit subject",
    subject: "fix(rules): allow ordered merges",
    code: 0,
  },
  {
    name: "accepts a release subject",
    subject: "v0.12.0",
    code: 0,
  },
  {
    name: "accepts a prerelease subject",
    subject: "v0.12.0-rc.1",
    code: 0,
  },
  {
    name: "accepts a subject that Git writes for a merge",
    subject: "Merge branch 'side'",
    code: 0,
  },
  {
    name: "accepts a subject that Git writes for a revert",
    subject: 'Revert "feat: add a rule"',
    code: 0,
  },
  {
    name: "accepts a subject that Git writes for a fixup",
    subject: "fixup! feat: add a rule",
    code: 0,
  },
  {
    name: "refuses a free-form subject",
    subject: "Update the rules",
    code: 1,
  },
  {
    name: "refuses a subject with no space after the colon",
    subject: "fix:allow ordered merges",
    code: 1,
  },
  {
    name: "refuses a capitalized type",
    subject: "Fix: allow ordered merges",
    code: 1,
  },
  {
    name: "refuses a version prefix with no release number",
    subject: "v1 cleanup",
    code: 1,
  },
];

for (const { name, subject, code } of cases) {
  Deno.test(`commit-msg: ${name}`, async () => {
    assertEquals(await commitCode(subject), code);
  });
}
