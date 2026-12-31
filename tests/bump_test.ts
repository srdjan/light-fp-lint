import { assertEquals, assertThrows } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { rewriteJsonVersion, rewriteReadmeVersion } from "../tools/bump.ts";

const root = fromFileUrl(new URL("..", import.meta.url));

Deno.test("bump: rewriteJsonVersion preserves @std pins on 1.0.0 -> 1.1.0", () => {
  const before = `{
  "name": "@srdjan/light-fp-lint",
  "version": "1.0.0",
  "imports": {
    "@std/assert": "jsr:@std/assert@^1.0.0",
    "@std/path": "jsr:@std/path@^1.0.0"
  }
}
`;
  const expected = `{
  "name": "@srdjan/light-fp-lint",
  "version": "1.1.0",
  "imports": {
    "@std/assert": "jsr:@std/assert@^1.0.0",
    "@std/path": "jsr:@std/path@^1.0.0"
  }
}
`;

  assertEquals(rewriteJsonVersion(before, "1.0.0", "1.1.0"), expected);
});

Deno.test("bump: rewriteJsonVersion bumps plugin manifest cleanly", () => {
  const before = `{
  "name": "light-fp",
  "version": "1.0.0",
  "hooks": "./hooks/hooks.json"
}
`;
  const expected = `{
  "name": "light-fp",
  "version": "1.1.0",
  "hooks": "./hooks/hooks.json"
}
`;

  assertEquals(rewriteJsonVersion(before, "1.0.0", "1.1.0"), expected);
});

Deno.test("bump: rewriteJsonVersion leaves file already at target unchanged", () => {
  const alreadyBumped = `{
  "name": "@srdjan/light-fp-lint",
  "version": "1.1.0",
  "imports": {
    "@std/assert": "jsr:@std/assert@^1.0.0"
  }
}
`;

  assertEquals(
    rewriteJsonVersion(alreadyBumped, "1.0.0", "1.1.0"),
    alreadyBumped,
  );
});

Deno.test("bump: rewriteJsonVersion handles prerelease semver", () => {
  const before = `{
  "name": "@srdjan/light-fp-lint",
  "version": "1.0.0-rc.1"
}
`;
  const expected = `{
  "name": "@srdjan/light-fp-lint",
  "version": "1.0.0"
}
`;

  assertEquals(rewriteJsonVersion(before, "1.0.0-rc.1", "1.0.0"), expected);
});

Deno.test("bump: rewriteJsonVersion throws if a nested version precedes top-level", () => {
  const nestedFirst = `{
  "meta": {
    "version": "1.0.0"
  },
  "version": "1.0.0"
}
`;

  assertThrows(() => rewriteJsonVersion(nestedFirst, "1.0.0", "1.1.0"));
});

Deno.test("bump: rewriteReadmeVersion updates anchored references without touching @std pins or prose", () => {
  const before =
    `[![Version](https://img.shields.io/badge/version-1.0.0-blue)](deno.json)
"plugins": ["jsr:@srdjan/light-fp-lint@^1.0.0"]
import { join } from "jsr:@std/path@^1.0.0";
import { assertEquals } from "jsr:@std/assert@^1.0.0";
$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@1.0.0/hook install
\`v1.0.0\` and prose mentioning Deno 1.0.0 and regex 1.0.0.
`;
  const expected =
    `[![Version](https://img.shields.io/badge/version-1.1.0-blue)](deno.json)
"plugins": ["jsr:@srdjan/light-fp-lint@^1.1.0"]
import { join } from "jsr:@std/path@^1.0.0";
import { assertEquals } from "jsr:@std/assert@^1.0.0";
$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@1.1.0/hook install
\`v1.1.0\` and prose mentioning Deno 1.0.0 and regex 1.0.0.
`;

  assertEquals(rewriteReadmeVersion(before, "1.0.0", "1.1.0"), expected);
});

Deno.test("bump: live-repo dry-run rewrites every release reference in memory", async () => {
  const target = "9.9.9";
  const denoJson = await Deno.readTextFile(join(root, "deno.json"));
  const manifest = await Deno.readTextFile(
    join(root, ".codex-plugin", "plugin.json"),
  );
  const readme = await Deno.readTextFile(join(root, "README.md"));

  const config: { readonly name: string; readonly version: string } = JSON
    .parse(denoJson);
  const current = config.version;

  const nextDenoJson = rewriteJsonVersion(denoJson, current, target);
  const nextManifest = rewriteJsonVersion(manifest, current, target);
  const nextReadme = rewriteReadmeVersion(readme, current, target);

  assertEquals(nextDenoJson.includes(current), false, "deno.json");
  assertEquals(nextManifest.includes(current), false, "plugin.json");
  assertEquals(nextReadme.includes(current), false, "README.md");

  assertEquals(JSON.parse(nextDenoJson).version, target);
  assertEquals(JSON.parse(nextManifest).version, target);

  for (
    const releaseReference of [
      `version-${target}-blue`,
      `jsr:${config.name}@^${target}`,
      `jsr:${config.name}@${target}/hook install`,
      `jsr:${config.name}@${target}/hook status`,
      `jsr:${config.name}@${target}/hook uninstall`,
    ]
  ) {
    assertEquals(nextReadme.includes(releaseReference), true, releaseReference);
  }

  for (const stdPin of ["jsr:@std/assert@^1.0.0", "jsr:@std/path@^1.0.0"]) {
    assertEquals(nextDenoJson.includes(stdPin), true, `deno.json: ${stdPin}`);
    assertEquals(nextReadme.includes(stdPin), true, `README.md: ${stdPin}`);
  }
});
