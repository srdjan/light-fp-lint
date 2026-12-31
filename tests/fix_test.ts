import { assertEquals, assertStringIncludes } from "@std/assert";
import { checkCompiler, diagnose, DOMAIN } from "./harness.ts";

type FixEdit = ReturnType<Deno.lint.Fixer["replaceTextRange"]>;

const isFixArray = (
  value: FixEdit | readonly FixEdit[],
): value is readonly FixEdit[] => Array.isArray(value);

const FIX_PASS_CAP = 10;

const overlaps = (left: FixEdit, right: FixEdit): boolean =>
  left.range[0] === right.range[0] ||
  (left.range[0] < right.range[1] && right.range[0] < left.range[1]);

const nonOverlappingEdits = (
  edits: readonly FixEdit[],
): readonly FixEdit[] =>
  edits
    .toSorted((left, right) =>
      left.range[0] - right.range[0] || right.range[1] - left.range[1]
    )
    .reduce<readonly FixEdit[]>(
      (selected, edit) =>
        selected.some((existing) => overlaps(existing, edit))
          ? selected
          : [...selected, edit],
      [],
    );

const applyEdits = (source: string, edits: readonly FixEdit[]): string =>
  edits
    .toSorted((left, right) => right.range[0] - left.range[0])
    .reduce(
      (out, edit) =>
        out.slice(0, edit.range[0]) + edit.text + out.slice(edit.range[1]),
      source,
    );

const editsFor = (
  diagnostic: Deno.lint.Diagnostic,
): readonly FixEdit[] => {
  const fix: FixEdit | readonly FixEdit[] | undefined = diagnostic.fix;
  if (!fix) return [];
  return isFixArray(fix) ? fix : [fix];
};

/** Match the CLI: apply a non-overlapping set, lint again, and stop at a cap. */
const applyFixes = (source: string, filename = DOMAIN): string => {
  const applyPass = (current: string, passesRemaining: number): string => {
    const edits = nonOverlappingEdits(
      diagnose(current, filename).flatMap(editsFor),
    );
    if (edits.length === 0) return current;
    if (passesRemaining === 0) {
      throw new Error(`fixes did not converge after ${FIX_PASS_CAP} passes`);
    }
    return applyPass(applyEdits(current, edits), passesRemaining - 1);
  };

  return applyPass(source, FIX_PASS_CAP);
};

/** A fix is only correct if the result also stops reporting. */
const assertFix = (name: string, before: string, after: string) => {
  Deno.test(`fix: ${name}`, () => {
    const fixed = applyFixes(before);
    assertEquals(fixed, after);
    const remaining = diagnose(fixed, DOMAIN).filter((diagnostic) =>
      editsFor(diagnostic).length > 0
    );
    assertEquals(
      remaining.map((d) => d.id),
      [],
      "the fixed output still reports a fixable problem",
    );
  });
};

assertFix(
  "a plain property gains readonly",
  `type A = { id: string };`,
  `type A = { readonly id: string };`,
);

assertFix(
  "every member of a union is fixed at once",
  `type ADT = { _tag: "A"; v: string } | { _tag: "B"; w: number };`,
  `type ADT = { readonly _tag: "A"; readonly v: string } | { readonly _tag: "B"; readonly w: number };`,
);

assertFix(
  "a nested property is fixed at depth",
  `type A = { a: { b: string } };`,
  `type A = { readonly a: { readonly b: string } };`,
);

assertFix(
  "a function property gains readonly, and its signature stays unchanged",
  `type A = { run: (items: number[]) => { value: number } };`,
  `type A = { readonly run: (items: number[]) => { value: number } };`,
);

assertFix(
  "a mutable array gains readonly",
  `type A = { readonly xs: string[] };`,
  `type A = { readonly xs: readonly string[] };`,
);

assertFix(
  "nested mutable arrays gain parenthesized readonly layers",
  `export type B = { readonly a: number[][] };`,
  `export type B = { readonly a: readonly (readonly number[])[] };`,
);

assertFix(
  "a readonly outer array still fixes its inner mutable array",
  `export type A = { readonly xs: readonly string[][] };`,
  `export type A = { readonly xs: readonly (readonly string[])[] };`,
);

assertFix(
  "a readonly outer array fixes nested mutable arrays",
  `export type A = { readonly xs: readonly string[][][] };`,
  `export type A = { readonly xs: readonly (readonly (readonly string[])[])[] };`,
);

assertFix(
  "a readonly outer array of nested Records converges",
  `export type A = { readonly xs: readonly Record<string, number>[][] };`,
  `export type A = { readonly xs: readonly (readonly Readonly<Record<string, number>>[])[] };`,
);

Deno.test("fix: only the outer nested array owns the replacement", () => {
  const source = `export type B = { readonly a: number[][] };`;
  const diagnostics = diagnose(source, DOMAIN).filter((diagnostic) =>
    diagnostic.id === "light-fp/readonly-data" &&
    diagnostic.message === "Arrays in data types are readonly."
  );
  const start = source.indexOf("number");
  assertEquals(diagnostics.length, 2);
  assertEquals(diagnostics.flatMap(editsFor), [
    {
      range: [start, start + "number[][]".length],
      text: "readonly (readonly number[])[]",
    },
  ]);
});

assertFix(
  "Map becomes ReadonlyMap",
  `type A = { readonly m: Map<string, number> };`,
  `type A = { readonly m: ReadonlyMap<string, number> };`,
);

assertFix(
  "Array becomes a readonly array",
  `type A = { readonly xs: Array<string> };`,
  `type A = { readonly xs: readonly string[] };`,
);

assertFix(
  "an Array of a union keeps the union in parentheses",
  `type A = { readonly xs: Array<string | number> };`,
  `type A = { readonly xs: readonly (string | number)[] };`,
);

assertFix(
  "an Array of arrays becomes readonly at both levels",
  `type A = { readonly xs: Array<string[]> };`,
  `type A = { readonly xs: readonly (readonly string[])[] };`,
);

assertFix(
  "a Record gains a Readonly wrapper",
  `type A = { readonly m: Record<string, number> };`,
  `type A = { readonly m: Readonly<Record<string, number>> };`,
);

assertFix(
  "a Record of arrays is fixed at both levels",
  `type A = { readonly m: Record<string, string[]> };`,
  `type A = { readonly m: Readonly<Record<string, readonly string[]>> };`,
);

assertFix(
  "a Record of Records is wrapped at both levels",
  `type A = Record<string, Record<string, number>>;`,
  `type A = Readonly<Record<string, Readonly<Record<string, number>>>>;`,
);

assertFix(
  "an array of Records converges",
  `type A = { readonly xs: Record<string, number>[] };`,
  `type A = { readonly xs: readonly Readonly<Record<string, number>>[] };`,
);

assertFix(
  "an Array of Records converges",
  `type A = { readonly xs: Array<Record<string, number>> };`,
  `type A = { readonly xs: readonly Readonly<Record<string, number>>[] };`,
);

assertFix(
  "a module constant is fixed like a data type",
  `export const t: Record<string, string[]> = {};`,
  `export const t: Readonly<Record<string, readonly string[]>> = {};`,
);

assertFix(
  "an index signature gains readonly",
  `type A = { [k: string]: string };`,
  `type A = { readonly [k: string]: string };`,
);

assertFix(
  "members of a Readonly literal are left alone, and the wrapper is dropped",
  `type A = Readonly<{ a: string; readonly b: number }>;`,
  `type A = { readonly a: string; readonly b: number };`,
);

assertFix(
  "a Readonly literal with an index signature loses its wrapper",
  `type A = Readonly<{ [k: string]: string }>;`,
  `type A = { readonly [k: string]: string };`,
);

assertFix(
  "nested Readonly literals end type-identical",
  `type A = Readonly<{ a: Readonly<{ b: string }> }>;`,
  `type A = { readonly a: { readonly b: string } };`,
);

assertFix(
  "a Readonly literal keeps its wrapper when a method is present",
  `type A = Readonly<{ a: string; [load](): void }>;`,
  `type A = Readonly<{ a: string; [load](): void }>;`,
);

assertFix(
  "Readonly around a type reference is not rewritten",
  `type A = Readonly<SomeType>;\ntype B = Readonly<Record<string, string>>;`,
  `type A = Readonly<SomeType>;\ntype B = Readonly<Record<string, string>>;`,
);

// The wrapper stays, because its argument is a union, not a literal. The union
// members are ordinary data positions, so they still gain their own `readonly`.
assertFix(
  "Readonly around a union keeps its wrapper and marks the members",
  `type A = Readonly<{ a: string } | { b: string }>;`,
  `type A = Readonly<{ readonly a: string } | { readonly b: string }>;`,
);

Deno.test("fix: a single Readonly fix is valid TypeScript before the next pass", () => {
  const source = `type A = Readonly<{ a: Readonly<{ b: string }> }>;`;
  const edits = nonOverlappingEdits(diagnose(source, DOMAIN).flatMap(editsFor));
  const once = applyEdits(source, edits);
  // `diagnose` throws on a syntax error, so a parse failure fails this test.
  diagnose(once, DOMAIN);
  assertEquals(
    applyFixes(once),
    `type A = { readonly a: { readonly b: string } };`,
  );
});

// The previous rule set emitted `type User { ... };` here, dropping the `=`.
// Deno rejected the edit as a syntax error and silently applied nothing, so the
// documented auto-fix workflow could never have worked.
assertFix(
  "an interface holding data becomes a type alias, with its equals sign",
  `interface User {\n  readonly id: string;\n}`,
  `type User = {\n  readonly id: string;\n};`,
);

assertFix(
  "object constraints survive the interface rewrite",
  `interface Box<T extends { readonly key: string }> {\n  readonly item: T;\n}`,
  `type Box<T extends { readonly key: string }> = {\n  readonly item: T;\n};`,
);

assertFix(
  "a line comment before `{` keeps its newline in the interface rewrite",
  `interface Bar // note\n{\n  readonly x: number;\n}`,
  `type Bar // note\n= {\n  readonly x: number;\n};`,
);

assertFix(
  "an indented newline after a line comment stays before `=`",
  `interface Bar<T> // note\n  {\n  readonly x: T;\n}`,
  `type Bar<T> // note\n  = {\n  readonly x: T;\n};`,
);

assertFix(
  "a block comment before `{` keeps a single space before `=`",
  `interface Bar /* block */ {\n  readonly x: number;\n}`,
  `type Bar /* block */ = {\n  readonly x: number;\n};`,
);

assertFix(
  "declare interfaces stay unchanged",
  `declare interface Ambient { value: string }`,
  `declare interface Ambient { value: string }`,
);

assertFix(
  "interfaces in global augmentations stay unchanged",
  `export {};\ndeclare global { interface Ambient { value: string } }`,
  `export {};\ndeclare global { interface Ambient { value: string } }`,
);

assertFix(
  "computed property keys gain readonly before the member",
  `declare const S: unique symbol;\ntype A = { [S]: string };`,
  `declare const S: unique symbol;\ntype A = { readonly [S]: string };`,
);

Deno.test("fix: real CLI preserves an assignable ambient interface", async () => {
  const directory = await Deno.makeTempDir({ prefix: "light-fp-fix-" });
  const path = `${directory}/x.ts`;
  const config = new URL("../deno.json", import.meta.url).pathname;
  const source = `declare global {
  interface Amb { value: string }
  var amb: Amb;
}
export function bump(): undefined { globalThis.amb.value = "x"; return undefined; }
`;
  try {
    await Deno.writeTextFile(path, source);
    const lint = await new Deno.Command(Deno.execPath(), {
      args: [
        "lint",
        "--fix",
        "--rules-exclude=light-fp/no-ambient-effects,light-fp/ambient-names",
        "--config",
        config,
        path,
      ],
      stderr: "piped",
      stdout: "piped",
    }).output();
    const fixed = await Deno.readTextFile(path);
    const check = await new Deno.Command(Deno.execPath(), {
      args: ["check", "--no-lock", "--no-config", path],
      stderr: "piped",
      stdout: "piped",
    }).output();

    assertEquals(
      lint.success,
      true,
      new TextDecoder().decode(lint.stderr),
    );
    assertEquals(fixed, source);
    assertEquals(
      check.success,
      true,
      new TextDecoder().decode(check.stderr),
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("fix: real CLI converges on type-correct nested arrays and tuples", async () => {
  const directory = await Deno.makeTempDir({ prefix: "light-fp-fix-" });
  const path = `${directory}/x.ts`;
  const config = new URL("../deno.json", import.meta.url).pathname;
  try {
    await Deno.writeTextFile(
      path,
      `export type B = { readonly a: number[][] };
export type Pairs = readonly [number][];
export type Named = Array<string>[];
export type NamedTwice = Array<Array<string>>;
export type NamedDeep = Array<string>[][];
export type ReadonlyNested = readonly string[][];
export type ReadonlyDeep = readonly string[][][];
export type NamedLength = Array<string>["length"];
export type Length = string[]["length"];
export type First = [number, string][0];
export type Optional = [Array<string>?, string[]?, [number]?];
`,
    );
    const lint = await new Deno.Command(Deno.execPath(), {
      args: ["lint", "--fix", "--config", config, path],
      stderr: "piped",
      stdout: "piped",
    }).output();
    const lintError = new TextDecoder().decode(lint.stderr);
    assertEquals(lint.success, true, lintError);
    assertEquals(
      lintError.includes("maximum number of fix iterations"),
      false,
      lintError,
    );
    assertEquals(
      await Deno.readTextFile(path),
      `export type B = { readonly a: readonly (readonly number[])[] };
export type Pairs = readonly (readonly [number])[];
export type Named = readonly (readonly string[])[];
export type NamedTwice = readonly (readonly string[])[];
export type NamedDeep = readonly (readonly (readonly string[])[])[];
export type ReadonlyNested = readonly (readonly string[])[];
export type ReadonlyDeep = readonly (readonly (readonly string[])[])[];
export type NamedLength = (readonly string[])["length"];
export type Length = (readonly string[])["length"];
export type First = (readonly [number, string])[0];
export type Optional = readonly [(readonly string[])?, (readonly string[])?, (readonly [number])?];
`,
    );

    const check = await new Deno.Command(Deno.execPath(), {
      args: ["check", "--no-lock", "--no-config", path],
      stderr: "piped",
      stdout: "piped",
    }).output();
    assertEquals(
      check.success,
      true,
      new TextDecoder().decode(check.stderr),
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("fix: real CLI handles comments before `{` and export default interface", async () => {
  const directory = await Deno.makeTempDir({ prefix: "light-fp-fix-" });
  const commentedPath = `${directory}/commented.ts`;
  const defaultPath = `${directory}/default.ts`;
  const config = new URL("../deno.json", import.meta.url).pathname;
  const commentedSource =
    `export interface Bar // note\n{\n  readonly x: number;\n}\n`;
  const defaultSource =
    `export default interface Foo {\n  readonly x: number;\n}\n`;
  try {
    await Deno.writeTextFile(commentedPath, commentedSource);
    const commentedLint = await new Deno.Command(Deno.execPath(), {
      args: ["lint", "--fix", "--config", config, commentedPath],
      stderr: "piped",
      stdout: "piped",
    }).output();
    const commentedStderr = new TextDecoder().decode(commentedLint.stderr);
    assertEquals(commentedLint.success, true, commentedStderr);
    assertEquals(
      await Deno.readTextFile(commentedPath),
      `export type Bar // note\n= {\n  readonly x: number;\n};\n`,
    );
    const commentedCheck = await new Deno.Command(Deno.execPath(), {
      args: ["check", "--no-lock", "--no-config", commentedPath],
      stderr: "piped",
      stdout: "piped",
    }).output();
    assertEquals(
      commentedCheck.success,
      true,
      new TextDecoder().decode(commentedCheck.stderr),
    );

    await Deno.writeTextFile(defaultPath, defaultSource);
    const defaultLint = await new Deno.Command(Deno.execPath(), {
      args: ["lint", "--fix", "--config", config, defaultPath],
      stderr: "piped",
      stdout: "piped",
    }).output();
    const defaultStderr = new TextDecoder().decode(defaultLint.stderr);
    assertEquals(
      defaultStderr.includes("caused a syntax error"),
      false,
      defaultStderr,
    );
    assertEquals(
      defaultStderr.includes("maximum number of fix iterations"),
      false,
      defaultStderr,
    );
    assertStringIncludes(defaultStderr, "prefer-type-for-data");
    assertEquals(await Deno.readTextFile(defaultPath), defaultSource);
    const defaultCheck = await new Deno.Command(Deno.execPath(), {
      args: ["check", "--no-lock", "--no-config", defaultPath],
      stderr: "piped",
      stdout: "piped",
    }).output();
    assertEquals(
      defaultCheck.success,
      true,
      new TextDecoder().decode(defaultCheck.stderr),
    );
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
});

Deno.test("fix: every emitted fix typechecks", async () => {
  const sources = [
    `type A = { id: string; xs: string[]; m: Map<string, number> };`,
    `type ADT = { _tag: "A"; v: string } | { _tag: "B" };`,
    `interface User { readonly id: string }`,
    `type Nested = { a: { b: { c: string[] } } };`,
    `export type B = { readonly a: number[][] };`,
    `interface Box<T extends { readonly key: string }> { readonly item: T }`,
    `declare interface Ambient { value: string }`,
    `export {}; declare global { interface Ambient { value: string } }`,
    `declare const S: unique symbol; type A = { [S]: string };`,
    `type A = { m: Record<string, Record<string, string[]>> };`,
    `type A = { xs: Record<string, number>[] };`,
    `export const t: Record<string, number[]> = {};`,
  ];
  for (const source of sources) {
    const fixed = applyFixes(source);
    const path = await Deno.makeTempFile({ suffix: ".ts" });
    try {
      await Deno.writeTextFile(path, fixed);
      const { success, stderr } = await new Deno.Command(Deno.execPath(), {
        args: ["check", "--no-lock", "--no-config", path],
        stderr: "piped",
        stdout: "null",
      }).output();
      if (!success) {
        throw new Error(
          `fixed output does not typecheck:\n${fixed}\n${
            new TextDecoder().decode(stderr)
          }`,
        );
      }
    } finally {
      await Deno.remove(path);
    }
  }
});

assertFix(
  "a method signature becomes a readonly function property",
  `type P = { run(a: string): string };`,
  `type P = { readonly run: (a: string) => string };`,
);

assertFix(
  "a generic method signature keeps its type parameters",
  `interface P { map<T>(value: T): readonly T[]; }`,
  `interface P { readonly map: <T>(value: T) => readonly T[]; }`,
);

assertFix(
  "an optional method signature stays optional",
  `type P = { run?(a: string): string, stop: string };`,
  `type P = { readonly run?: (a: string) => string, readonly stop: string };`,
);

assertFix(
  "a method signature keeps its quoted key and comments",
  `type P = { "a-b" /* key */ ?(x: string /* x */) // end\n: string };`,
  `type P = { readonly "a-b"?: /* key */ (x: string /* x */) // end\n=> string };`,
);

assertFix(
  "a method signature with a computed key or no return type has no fix",
  `type P = { [key](a: string): string; run(a: string) };`,
  `type P = { [key](a: string): string; run(a: string) };`,
);

Deno.test("fix: the function property restores the strict parameter check", async () => {
  const method = `type Animal = { readonly name: string };
type Dog = Animal & { readonly bark: string };
type Feeder = { feed(d: Animal): string };
const dogOnly = (d: Dog): string => d.bark;
export const feeder: Feeder = { feed: dogOnly };`;
  const unsound = await checkCompiler(method);
  assertEquals(unsound.ok, true, unsound.stderr);
  const sound = await checkCompiler(applyFixes(method));
  assertEquals(sound.ok, false, sound.stderr);
  assertStringIncludes(sound.stderr, "TS2322");
});
