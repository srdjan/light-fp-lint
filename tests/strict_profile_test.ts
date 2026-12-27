import { assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { checkCompiler } from "./harness.ts";

const profile = fromFileUrl(new URL("../examples/deno.json", import.meta.url));

const missingCase = `
type State = { readonly tag: "Ready" } | { readonly tag: "Done" };
export function count(state: State): number {
  switch (state.tag) { case "Ready": return 1; }
  const remaining: never = state;
  return remaining;
}`;

for (
  const [name, source, diagnostic] of [
    [
      "unchecked array index",
      `export const first = (values: readonly string[]): string => values[0];`,
      "TS2322",
    ],
    [
      "implicit undefined in an optional property",
      `export const options: { readonly limit?: number } = { limit: undefined };`,
      "TS2375",
    ],
    [
      "missing return branch",
      `export function pick(ready: boolean): number | undefined { if (ready) return 1; }`,
      "TS7030",
    ],
    ["unhandled variant", missingCase, "TS2322"],
    [
      "syntax that type erasure cannot remove",
      `export enum Status { Open }`,
      "TS1294",
    ],
    [
      "an unmarked type import",
      `import { User as Owner } from "./fixture.ts";
export type User = { readonly id: string };
export const idOf = (owner: Owner): string => owner.id;`,
      "TS1484",
    ],
    [
      "a dotted read of an index signature",
      `export const home = (env: Readonly<Record<string, string>>): string | undefined => env.HOME;`,
      "TS4111",
    ],
  ] as const
) {
  Deno.test(`strict profile rejects ${name}`, async () => {
    const result = await checkCompiler(source, profile);
    assertEquals(result.ok, false, result.stderr);
    assertStringIncludes(result.stderr, diagnostic);
  });
}

Deno.test("strict profile accepts explicit absence, tuple access and exhaustive cases", async () => {
  const result = await checkCompiler(
    `
export const options: { readonly limit?: number | undefined } = { limit: undefined };
export const first = (values: readonly [string]): string => values[0];
type State = { readonly tag: "Ready" } | { readonly tag: "Done" };
export function count(state: State): number {
  switch (state.tag) {
    case "Ready": return 1;
    case "Done": return 2;
  }
  const remaining: never = state;
  return remaining;
}`,
    profile,
  );
  assertEquals(result.ok, true, result.stderr);
});

Deno.test("strict alone checks the exhaustiveness witness", async () => {
  const result = await checkCompiler(missingCase);
  assertEquals(result.ok, false, result.stderr);
  assertStringIncludes(result.stderr, "TS2322");
});
