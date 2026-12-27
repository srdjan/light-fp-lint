import { assertEquals } from "@std/assert";
import { delimiter } from "node:path";
import { dirname, fromFileUrl, join } from "@std/path";

const hookSource = fromFileUrl(
  new URL("../.githooks/pre-commit", import.meta.url),
);

const fakeDeno = `#!/bin/sh
test "$(cat state.txt)" = fixed
`;

const recordingDeno = (log: string): string =>
  `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
`;

const git = async (
  tmp: string,
  args: readonly string[],
): Promise<number> => {
  const output = await new Deno.Command("git", {
    args: [...args],
    cwd: tmp,
    clearEnv: true,
    env: {
      PATH: `${join(tmp, "bin")}${delimiter}${Deno.env.get("PATH") ?? ""}`,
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

const setupRepository = async (
  tmp: string,
  denoScript: string = fakeDeno,
): Promise<void> => {
  await Deno.mkdir(join(tmp, ".githooks"));
  await Deno.mkdir(join(tmp, "bin"));
  await Deno.copyFile(hookSource, join(tmp, ".githooks", "pre-commit"));
  await Deno.chmod(join(tmp, ".githooks", "pre-commit"), 0o755);
  await Deno.writeTextFile(join(tmp, "bin", "deno"), denoScript);
  await Deno.chmod(join(tmp, "bin", "deno"), 0o755);
  await git(tmp, ["init", "--quiet"]);
  await git(tmp, ["config", "user.name", "Probe"]);
  await git(tmp, ["config", "user.email", "probe@example.com"]);
  await git(tmp, ["config", "core.hooksPath", ".githooks"]);
};

const commitWithStagedAndWorkingState = async (
  staged: string,
  working: string,
): Promise<Readonly<{ commit: number; head: number }>> => {
  const tmp = await Deno.makeTempDir();
  try {
    await setupRepository(tmp);
    await Deno.writeTextFile(join(tmp, "state.txt"), staged);
    await git(tmp, ["add", "state.txt"]);
    await Deno.writeTextFile(join(tmp, "state.txt"), working);
    const commit = await git(tmp, ["commit", "-m", "probe"]);
    const head = await git(tmp, ["rev-parse", "--verify", "--quiet", "HEAD"]);
    return { commit, head };
  } finally {
    await Deno.remove(tmp, { recursive: true });
  }
};

Deno.test("pre-commit: unstaged edits cannot make a broken commit pass", async () => {
  const result = await commitWithStagedAndWorkingState("broken", "fixed");
  assertEquals(result, { commit: 1, head: 1 });
});

Deno.test("pre-commit: unstaged edits cannot make a good commit fail", async () => {
  const result = await commitWithStagedAndWorkingState("fixed", "broken");
  assertEquals(result, { commit: 0, head: 0 });
});

const denoTasksFor = async (stagedPath: string): Promise<string> => {
  const tmp = await Deno.makeTempDir();
  try {
    const log = join(tmp, "deno.log");
    await setupRepository(tmp, recordingDeno(log));
    await Deno.mkdir(dirname(join(tmp, stagedPath)), { recursive: true });
    await Deno.writeTextFile(join(tmp, stagedPath), "probe");
    await git(tmp, ["add", stagedPath]);
    await git(tmp, ["commit", "-m", "probe"]);
    return await Deno.readTextFile(log);
  } finally {
    await Deno.remove(tmp, { recursive: true });
  }
};

Deno.test("pre-commit: a staged plugin file also runs the plugin check", async () => {
  assertEquals(
    await denoTasksFor("hooks/probe.ts"),
    "task ci\ntask verify:plugin\n",
  );
});

Deno.test("pre-commit: a staged ordinary file runs only the gate", async () => {
  assertEquals(await denoTasksFor("state.txt"), "task ci\n");
});

const gitWritingDeno = `#!/bin/sh
set -e
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
git init --quiet
git config probe.leak true
`;

Deno.test("pre-commit: Git commands of the gate leave a linked worktree's repository unchanged", async () => {
  const tmp = await Deno.makeTempDir();
  try {
    await setupRepository(tmp, gitWritingDeno);
    await git(tmp, ["add", ".githooks"]);
    await git(tmp, ["commit", "-m", "hooks"]);
    const config = join(tmp, ".git", "config");
    const before = await Deno.readTextFile(config);

    assertEquals(await git(tmp, ["worktree", "add", "--detach", "linked"]), 0);
    await Deno.writeTextFile(join(tmp, "linked", "state.txt"), "probe");
    assertEquals(await git(tmp, ["-C", "linked", "add", "state.txt"]), 0);
    assertEquals(
      await git(tmp, ["-C", "linked", "commit", "-m", "probe"]),
      0,
    );

    assertEquals(await Deno.readTextFile(config), before);
  } finally {
    await Deno.remove(tmp, { recursive: true });
  }
});
