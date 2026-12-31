// @light-fp adapter -- the file system is the point of this script.

// Every release names its version in four places: deno.json, the README badge,
// the README install commands, and the Codex plugin manifest. Release after
// release bumped deno.json alone and left the rest behind, so the bump is a
// task now. It also repairs that exact half-done state: when deno.json already
// reads the target, the manifest still holds the version the other files use.

import { dirname, fromFileUrl, join } from "@std/path";

const root = dirname(dirname(fromFileUrl(import.meta.url)));

type Rewriter = (source: string, current: string, next: string) => string;

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sameJsonValue = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length &&
      left.every((item, index) => sameJsonValue(item, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length &&
      leftKeys.every((key) =>
        Object.hasOwn(right, key) && sameJsonValue(left[key], right[key])
      );
  }
  return false;
};

/**
 * Rewrites only the top-level `"version"` string field in a JSON document,
 * leaving unrelated values untouched and verifying structural integrity.
 */
export const rewriteJsonVersion = (
  source: string,
  current: string,
  next: string,
): string => {
  const parsed: unknown = JSON.parse(source);
  if (
    !isRecord(parsed) ||
    !Object.hasOwn(parsed, "version") ||
    typeof parsed.version !== "string" ||
    parsed.version !== current
  ) {
    return source;
  }

  const versionField = new RegExp(
    `^([ \\t]*"version"[ \\t]*:[ \\t]*)"${escapeRegex(current)}"`,
    "m",
  );
  const updated = source.replace(
    versionField,
    (_match, prefix: string) => `${prefix}"${next}"`,
  );

  const after: unknown = JSON.parse(updated);
  if (!isRecord(after) || after.version !== next) {
    throw new Error(
      `Expected top-level "version" to become ${JSON.stringify(next)}`,
    );
  }
  const beforeKeys = Object.keys(parsed);
  const afterKeys = Object.keys(after);
  const otherKeysMatch = beforeKeys.length === afterKeys.length &&
    beforeKeys.every((key) =>
      key === "version"
        ? Object.hasOwn(after, key)
        : Object.hasOwn(after, key) && sameJsonValue(parsed[key], after[key])
    );
  if (!otherKeysMatch) {
    throw new Error(
      'Version rewrite modified fields other than top-level "version"',
    );
  }
  return updated;
};

/**
 * Rewrites only anchored Light FP version references in README.md: the
 * shields.io badge, JSR package specifiers, and the backticked release tag.
 */
export const rewriteReadmeVersion = (
  source: string,
  current: string,
  next: string,
): string => {
  const escaped = escapeRegex(current);
  const badge = new RegExp(
    `(https://img\\.shields\\.io/badge/version-)${escaped}(-blue)`,
    "g",
  );
  const jsrSpecifier = new RegExp(
    `(jsr:@srdjan/light-fp-lint@\\^?)${escaped}(?=[/"'\\s]|$)`,
    "g",
  );
  const releaseTag = new RegExp(`(\`v)${escaped}(\`)`, "g");
  return source
    .replace(
      badge,
      (_match, prefix: string, suffix: string) => `${prefix}${next}${suffix}`,
    )
    .replace(jsrSpecifier, (_match, prefix: string) => `${prefix}${next}`)
    .replace(
      releaseTag,
      (_match, prefix: string, suffix: string) => `${prefix}${next}${suffix}`,
    );
};

const FILES: readonly (readonly [string, Rewriter])[] = [
  ["deno.json", rewriteJsonVersion],
  ["README.md", rewriteReadmeVersion],
  [".codex-plugin/plugin.json", rewriteJsonVersion],
];

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const fail = (message: string): never => {
  console.error(message);
  Deno.exit(1);
};

if (import.meta.main) {
  const next = Deno.args[0];
  if (next === undefined || !SEMVER.test(next)) {
    fail("Usage: deno task bump <version>, for example 0.7.4");
  }

  const versionIn = async (file: string): Promise<string> => {
    const declared: unknown =
      JSON.parse(await Deno.readTextFile(join(root, file))).version;
    return typeof declared === "string"
      ? declared
      : fail(`${file} declares no version`);
  };

  const declaredVersion = await versionIn("deno.json");
  const current = declaredVersion === next
    ? await versionIn(".codex-plugin/plugin.json")
    : declaredVersion;
  if (current === next) fail(`every file already reads ${next}`);

  let changed = 0;
  for (const [file, rewrite] of FILES) {
    const path = join(root, file);
    const before = await Deno.readTextFile(path);
    const after = rewrite(before, current, next);
    if (after === before) {
      console.warn(`${file}: no reference to ${current}`);
      continue;
    }
    await Deno.writeTextFile(path, after);
    changed += 1;
    console.log(`${file}: ${current} -> ${next}`);
  }

  if (changed === 0) fail(`no file mentioned ${current}`);
  console.log(
    `\nBumped ${changed} files. Run \`deno task ci\` before committing.`,
  );
}
