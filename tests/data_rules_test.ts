import { assertEquals } from "@std/assert";
import plugin from "../src/mod.ts";
import { ADAPTER, checkCompiler, DOMAIN } from "./harness.ts";

const diagnosticsFor = (
  rule: string,
  source: string,
  filename = DOMAIN,
): readonly Deno.lint.Diagnostic[] =>
  Deno.lint
    .runPlugin(plugin, filename, source)
    .filter((diagnostic) => diagnostic.id === `light-fp/${rule}`);

Deno.test("readonly-data: exported inline annotations use the data policy", () => {
  const source = `export const inspect = (input: {
    xs: string[];
    map: Map<string, string>;
    [key: string]: unknown;
  }) => input;`;
  assertEquals(
    diagnosticsFor("readonly-data", source).map((diagnostic) =>
      diagnostic.message
    )
      .toSorted(),
    [
      "Arrays in data types are readonly.",
      "Data properties are readonly.",
      "Data properties are readonly.",
      "Index signatures in data types are readonly.",
      "Map is mutable; data types use ReadonlyMap.",
    ],
  );
});

for (
  const [name, source, count] of [
    [
      "both sides of the test",
      `type IsNever<T> = [T] extends [never] ? true : false;`,
      0,
    ],
    [
      "an inferred element",
      `type First<T> = T extends readonly [infer A, ...infer _] ? A : never;\ntype Pair<T> = T extends [infer A, [infer B]] ? A | B : never;`,
      0,
    ],
    ["the true branch", `type Box<T> = [T] extends [never] ? [T] : T;`, 1],
    ["the false branch", `type Box<T> = [T] extends [never] ? T : [T];`, 1],
    [
      "a branch of a conditional type inside a branch",
      `type Box<T> = T extends string ? [T] extends [never] ? T : [T] : T;`,
      1,
    ],
  ] as const
) {
  Deno.test(`readonly-data: a tuple in a conditional type, ${name}`, () => {
    assertEquals(
      diagnosticsFor("readonly-data", source).map((diagnostic) =>
        diagnostic.message
      ),
      Array(count).fill("Tuples in data types are readonly."),
    );
  });
}

Deno.test("readonly-data: an exported named function checks parameter and return data", () => {
  const source = `export function pair(xs: number[]): [number, number] {
    const local: number[] = [];
    const helper = (items: number[]): number[] => items;
    return [xs.length, helper(local).length];
  }`;
  assertEquals(
    diagnosticsFor("readonly-data", source).map((diagnostic) =>
      source.slice(...diagnostic.range)
    ).toSorted(),
    ["[number, number]", "number[]"],
  );
});

for (
  const [name, source, expected] of [
    [
      "defaulted and rest parameters",
      `export function read(xs: number[] = [], ...rest: string[]) { return [xs, rest]; }`,
      ["number[]", "string[]"],
    ],
    [
      "destructured parameters",
      `export const read = ({ id }: { id: string }, [value]: [number]) => [id, value];`,
      ["[number]", "id"],
    ],
    [
      "a function expression and a private sibling binding",
      `const read = function (xs: number[]): number[] { return xs; };
      const privateRead = (xs: boolean[]): boolean[] => xs;
      export { read as publicRead };`,
      ["number[]", "number[]"],
    ],
    [
      "an early export list for a named function",
      `export { read as publicRead };
      function read(xs: number[]) { return xs; }`,
      ["number[]"],
    ],
    [
      "an exported function-valued binding annotation",
      `export const read: (xs: number[]) => number[] = (xs) => xs;`,
      ["number[]", "number[]"],
    ],
    [
      "a default arrow export",
      `export default (xs: number[]): number[] => xs;`,
      ["number[]", "number[]"],
    ],
    [
      "an anonymous default function export",
      `export default function (xs: number[]): number[] { return xs; }`,
      ["number[]", "number[]"],
    ],
    [
      "a function exported by a default reference",
      `function read(xs: number[]): number[] { return xs; } export default read;`,
      ["number[]", "number[]"],
    ],
    [
      "a type-only export list",
      `function read(xs: number[]) { return xs; }
      export type { read };`,
      [],
    ],
    [
      "a source re-export",
      `function read(xs: number[]) { return xs; }
      export { read } from "./other.ts";`,
      [],
    ],
    [
      "a private function with inline annotations",
      `const read = (xs: number[]): number[] => xs;`,
      [],
    ],
    [
      "a private function inside an exported parameter default",
      `export function read(f = (xs: number[]): number[] => xs) { return f; }`,
      [],
    ],
    [
      "readonly signatures with nested callable positions",
      `export function read(input: { readonly xs: readonly number[]; readonly handler: (items: number[]) => { value: number } }): readonly [number] { return [input.xs.length]; }`,
      [],
    ],
    [
      "an annotated public alias to a private implementation",
      `function read(xs: number[]) { return xs; }
      export const publicRead: (xs: number[]) => number[] = read;`,
      ["number[]", "number[]"],
    ],
    [
      "a prelude export",
      `// @light-fp prelude
      export function read(xs: number[]): number[] { return xs; }`,
      [],
    ],
    [
      "a curried exported arrow",
      `export const f = (a: number) => (b: string[]): string[] => b;`,
      ["string[]", "string[]"],
    ],
    [
      "a 3-level curried exported arrow",
      `export const g = (a: number) => (b: string) => (c: { id: string }): number[] => [];`,
      ["id", "number[]"],
    ],
    [
      "a private curried arrow",
      `const f = (a: number) => (b: string[]): string[] => b;`,
      [],
    ],
    [
      "a curried exported arrow with an explicit outer callable return type",
      `export const f = (a: number): ((b: string[]) => string[]) => (b) => b;`,
      [],
    ],
    [
      "a curried arrow exported by export list",
      `const f = (a: number) => (b: string[]): string[] => b;
      export { f };`,
      ["string[]", "string[]"],
    ],
  ] as const
) {
  Deno.test(`readonly-data: ${name}`, () => {
    assertEquals<readonly string[]>(
      diagnosticsFor("readonly-data", source).map((diagnostic) =>
        source.slice(...diagnostic.range)
      ).toSorted(),
      expected,
    );
  });
}

Deno.test("readonly-data: an adapter export stays outside the data policy", () => {
  const source = `export function read(xs: number[]): number[] { return xs; }`;
  assertEquals(diagnosticsFor("readonly-data", source, ADAPTER), []);
});

Deno.test("readonly-data: a readonly public view can have a writable alias", async () => {
  const source =
    `export function read(value: { readonly count: number }): number {
    const writable: { count: number } = value;
    writable.count = 2;
    return value.count;
  }`;
  assertEquals(diagnosticsFor("readonly-data", source), []);
  const result = await checkCompiler(source);
  assertEquals(result.ok, true, result.stderr);
});

Deno.test("readonly-data: callable annotations stay outside the data policy", () => {
  const declarations = [
    `interface Port {
      load(input: { id: string }): { value: string };
    }`,
    `interface Port {
      readonly load: (input: { id: string }) => { value: string };
    }`,
    `type Handler = (input: { id: string }) => { value: string };`,
    `type Factory = new (input: { id: string }) => { value: string };`,
    `interface Callable {
      (input: { id: string }): { value: string };
    }`,
    `interface Factory {
      new (input: { id: string }): { value: string };
    }`,
  ];

  for (const source of declarations) {
    assertEquals(diagnosticsFor("readonly-data", source).length, 0, source);
  }
});

for (
  const [name, source, count] of [
    [
      "a type literal",
      `type Port = { run: (input: { id: string }) => string[] };`,
      1,
    ],
    [
      "an interface",
      `interface Port { run: (input: { id: string }) => string[] }`,
      1,
    ],
    [
      "an exported parameter annotation",
      `export const use = (port: { run: (xs: number[]) => number[] }) => port;`,
      1,
    ],
    [
      "a readonly member",
      `type Port = { readonly run: (input: { id: string }) => string[] };`,
      0,
    ],
    [
      "an ambient interface",
      `declare interface Port { run: (input: { id: string }) => string[] }`,
      0,
    ],
    [
      "a method signature",
      `type Port = { run(input: { id: string }): string[] };`,
      0,
    ],
  ] as const
) {
  Deno.test(`readonly-data: a function property in ${name}`, () => {
    assertEquals(
      diagnosticsFor("readonly-data", source).map((diagnostic) => [
        diagnostic.message,
        source.slice(...diagnostic.range),
      ]),
      Array(count).fill(["Data properties are readonly.", "run"]),
    );
  });
}

Deno.test("readonly-data: declarations apply the policy at every data node", () => {
  const source = `type Data = {
    xs: string[];
    map: Map<string, string>;
    [key: string]: unknown;
  };`;
  assertEquals(diagnosticsFor("readonly-data", source).length, 5);
});

Deno.test("readonly-data: a type may share its name with an Object.prototype member", () => {
  const source = `type toString = { readonly a: number };
    export type A = { readonly x: toString; readonly y: constructor };`;
  assertEquals(diagnosticsFor("readonly-data", source).length, 0);
});

Deno.test("readonly-data: Array is a mutable collection", () => {
  const source = `type Data = { readonly xs: Array<string> };`;
  assertEquals(diagnosticsFor("readonly-data", source).length, 1);
});

for (
  const [name, source, count] of [
    ["a mutable tuple", `type Pair = [number, number];`, 1],
    ["a nested mutable tuple", `type Pair = readonly [[number], number];`, 1],
    [
      "a readonly labeled rest tuple",
      `type Pair = readonly [x: number, ...rest: readonly string[]];`,
      0,
    ],
    ["a tuple in a callable type", `type F = (pair: [number]) => [number];`, 0],
    [
      "an ambient tuple",
      `declare interface Spectral { readonly pair: [number, number] }`,
      0,
    ],
  ] as const
) {
  Deno.test(`readonly-data: ${name}`, () => {
    assertEquals(diagnosticsFor("readonly-data", source).length, count);
  });
}

Deno.test("data rules: ambient interfaces stay silent", () => {
  const declarations = [
    `declare interface Ambient {
      value: string[];
      [key: string]: Array<string>;
    }`,
    `export {}; declare global {
      interface Ambient {
        value: string[];
        [key: string]: Array<string>;
      }
    }`,
    `declare module "pkg" {
      interface Ambient {
        value: string[];
        [key: string]: Array<string>;
      }
    }`,
  ];
  for (const source of declarations) {
    assertEquals(diagnosticsFor("prefer-type-for-data", source).length, 0);
    assertEquals(diagnosticsFor("readonly-data", source).length, 0);
  }
});

Deno.test("prefer-type-for-data: construct signatures describe ports", () => {
  const source = `interface Factory { new (value: string): Factory }`;
  assertEquals(diagnosticsFor("prefer-type-for-data", source).length, 0);
});

Deno.test("prefer-type-for-data: an extending interface reports without a fix", () => {
  // `extends` has no type-alias equivalent that preserves declaration merging,
  // so the rule must not offer a rewrite it cannot perform correctly.
  const found = diagnosticsFor(
    "prefer-type-for-data",
    `interface Base { load(): Promise<string> }\ninterface User extends Base { readonly name: string }`,
  );
  assertEquals(found.length, 1);
  // Deno 2.2 types `fix` as a single edit and later versions as an edit array,
  // so the assertion reads "no rewrite offered" without depending on either
  // shape. That is the contract, unlike the plain-interface case.
  const { fix } = found[0];
  const offersFix = Array.isArray(fix) ? fix.length > 0 : fix !== undefined;
  assertEquals(offersFix, false);
});

Deno.test("prefer-type-for-data: export default interface reports without a fix", () => {
  // TypeScript forbids `export default type`, so the rule must report without
  // offering a rewrite that would produce invalid syntax.
  const found = diagnosticsFor(
    "prefer-type-for-data",
    `export default interface User { readonly name: string }`,
  );
  assertEquals(found.length, 1);
  const { fix } = found[0];
  const offersFix = Array.isArray(fix) ? fix.length > 0 : fix !== undefined;
  assertEquals(offersFix, false);
});

Deno.test("no-oo: ambient classes stay silent", () => {
  const declarations = [
    `declare class External { value: string }`,
    `declare module "pkg" { class External { value: string } }`,
    `export {}; declare global { class External { value: string } }`,
  ];

  for (const source of declarations) {
    assertEquals(diagnosticsFor("no-oo", source), [], source);
  }

  assertEquals(
    diagnosticsFor("no-oo", `namespace Internal { class Service {} }`).length,
    2,
  );
});

Deno.test("no-oo: catches computed string-literal keys and ignores computed identifiers", () => {
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `export type T = { readonly ["valueOf"]: () => number; readonly ["then"]: () => undefined };`,
    ).length,
    2,
  );
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `export interface Port { ["toString"](): string; }`,
    ).length,
    1,
  );
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `// @light-fp prelude\nexport const o = { ["__proto__"]: {}, ["valueOf"]: () => 1, ["toJSON"]: () => ({}) };`,
    ).length,
    3,
  );
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `declare const k: string;\nexport const o = { [k]: 1 };`,
    ),
    [],
  );
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `declare const valueOf: string;\nexport const o = { [valueOf]: 1 };`,
    ),
    [],
  );
});

Deno.test("no-oo: top-level ambient declare declarations stay silent", () => {
  const silent = [
    `declare interface External { clone(): this; toString(): string; get value(): number; }`,
    `declare function bind(this: unknown): undefined;`,
    `declare enum ExternalStatus { Open, Closed }`,
    `declare module "pkg" { enum ExternalStatus { Open } }`,
    `declare const ext: { readonly toString: () => string };`,
    `declare type Ext = { readonly toJSON: () => string };`,
    `declare class External { clone(): this; }`,
  ];

  for (const source of silent) {
    assertEquals(diagnosticsFor("no-oo", source), [], source);
  }

  assertEquals(
    diagnosticsFor(
      "no-oo",
      `function bind(this: unknown): undefined;\nfunction bind(this: unknown): undefined { return undefined; }`,
    ).length,
    2,
  );
  assertEquals(
    diagnosticsFor("no-oo", `enum Status { Open }`).length,
    1,
  );
  assertEquals(
    diagnosticsFor(
      "no-oo",
      `interface Data { clone(): this; toString(): string; }`,
    ).length,
    2,
  );
});

Deno.test("data rules: the prelude keeps structural data rules", () => {
  const source = `// @light-fp prelude
interface Data { value: string }
class Service {}`;
  assertEquals(diagnosticsFor("readonly-data", source).length, 1);
  assertEquals(diagnosticsFor("prefer-type-for-data", source).length, 1);
  assertEquals(diagnosticsFor("no-oo", source).length, 1);
});

Deno.test("no-unsafe-cast: the prelude keeps its cast exemption", () => {
  const source = `// @light-fp prelude
export const coerce = (value: unknown) => value as Foreign;`;
  assertEquals(diagnosticsFor("no-unsafe-cast", source).length, 0);
});

Deno.test("no-unsafe-cast: suppression syntax must start the comment", () => {
  const prose = `// Never write @ts-expect-error here
export const value = 1;`;
  const suppression = `// @ts-expect-error reason
export const value = 1;`;
  assertEquals(diagnosticsFor("no-unsafe-cast", prose).length, 0);
  assertEquals(diagnosticsFor("no-unsafe-cast", suppression).length, 1);
});

Deno.test("no-unsafe-cast: catches triple-slash and jsdoc suppression comments", () => {
  const reported = [
    `/// @ts-ignore: reason\nexport const x: number = 1;`,
    `//// @ts-ignore\nexport const x: number = 1;`,
    `/// @ts-expect-error: reason\nexport const x: number = 1;`,
    `/// @ts-nocheck: reason\nexport const x: number = 1;`,
    `/* @ts-ignore */\nexport const x: number = 1;`,
    `/** @ts-ignore */\nexport const x: number = 1;`,
    `/** @ts-expect-error */\nexport const x: number = 1;`,
    `/** @ts-nocheck */\nexport const x: number = 1;`,
  ];
  for (const source of reported) {
    assertEquals(diagnosticsFor("no-unsafe-cast", source).length, 1, source);
  }

  const allowed = [
    `/// Never write @ts-ignore here\nexport const x: number = 1;`,
    `/** Avoid @ts-ignore here */\nexport const x: number = 1;`,
  ];
  for (const source of allowed) {
    assertEquals(diagnosticsFor("no-unsafe-cast", source).length, 0, source);
  }
});

const redundantWrapper = (source: string): number =>
  diagnosticsFor("readonly-data", source).filter((diagnostic) =>
    diagnostic.message.includes("redundant")
  ).length;

Deno.test("readonly-data: members of a Readonly<{}> literal count as readonly", () => {
  const sources = [
    `type A = Readonly<{ a: string; b: number }>;`,
    `type A = Readonly<{ [k: string]: string }>;`,
    `type A = Readonly<{ a: string; load(): void }>;`,
    `interface Box { readonly item: Readonly<{ a: string }> }`,
  ];
  for (const source of sources) {
    const members = diagnosticsFor("readonly-data", source).filter(
      (diagnostic) => !diagnostic.message.includes("redundant"),
    );
    assertEquals(members.length, 0, source);
  }
});

Deno.test("readonly-data: Readonly is shallow, so nested plain literals still report", () => {
  const source = `type A = Readonly<{ a: { b: string } }>;`;
  const members = diagnosticsFor("readonly-data", source).filter(
    (diagnostic) => !diagnostic.message.includes("redundant"),
  );
  assertEquals(members.length, 1);
});

Deno.test("readonly-data: an outer Readonly around a pure data literal is redundant", () => {
  const reported = [
    `type A = Readonly<{ a: string }>;`,
    `type A = Readonly<{ readonly a: string }>;`,
    `type A = Readonly<{ [k: string]: string }>;`,
    `type A = Readonly<{ a: Readonly<{ b: string }> }>;`,
    `interface A { readonly a: Readonly<{ b: string }> }`,
  ];
  for (const source of reported) {
    assertEquals(
      redundantWrapper(source) > 0,
      true,
      source,
    );
  }
});

Deno.test("readonly-data: Readonly stays unreported when the rewrite would change the type", () => {
  const silent = [
    `type A = Readonly<{ a: string; load(): void }>;`,
    `type A = Readonly<{ (x: string): void }>;`,
    `type A = Readonly<{ new (x: string): A }>;`,
    `type A = Readonly<{ get a(): string }>;`,
    `type A = Readonly<SomeType>;`,
    `type A = Readonly<{ a: string } | { b: string }>;`,
    `type A = Readonly<Record<string, string>>;`,
    `type A = Readonly<{ a: string }, string>;`,
  ];
  for (const source of silent) {
    assertEquals(redundantWrapper(source), 0, source);
  }
});

Deno.test("readonly-data: the redundant wrapper respects the layer and callable gates", () => {
  const source = `type A = Readonly<{ a: string }>;`;
  assertEquals(redundantWrapper(`export type A = Readonly<{ a: string }>;`), 1);
  assertEquals(
    diagnosticsFor("readonly-data", source, ADAPTER).length,
    0,
    "adapter files are skipped",
  );
  assertEquals(
    redundantWrapper(
      `export const f = (input: Readonly<{ a: string }>) => input;`,
    ),
    1,
    "exported parameter annotations use the data policy",
  );
  assertEquals(
    redundantWrapper(`const f = (input: Readonly<{ a: string }>) => input;`),
    0,
    "private parameter annotations stay outside the data policy",
  );
  assertEquals(
    redundantWrapper(`type H = (input: Readonly<{ a: string }>) => void;`),
    0,
    "callable types are outside the data policy",
  );
  assertEquals(
    redundantWrapper(`declare interface Amb { a: Readonly<{ b: string }> }`),
    0,
    "ambient declarations are skipped",
  );
});

const mutableCollectionReports = (
  source: string,
  filename = DOMAIN,
): readonly Deno.lint.Diagnostic[] =>
  diagnosticsFor("readonly-data", source, filename)
    .filter((diagnostic) => diagnostic.message.includes("is mutable"));

Deno.test("readonly-data: a module-local object alias named Map is not the built-in", () => {
  const source = `export type Map = {
    readonly kind: "map";
    readonly key: string;
    readonly value: string;
  };
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 0);
});

Deno.test("readonly-data: the built-in Map in a direct union stays reported", () => {
  assertEquals(
    mutableCollectionReports(
      `export type SnapshotMap = Map<string, number> | null;`,
    ).length,
    1,
  );
});

Deno.test("readonly-data: a built-in Map alias stays reported", () => {
  assertEquals(
    mutableCollectionReports(
      `type SnapshotMap = Map<string, { ok: boolean }>;`,
    ).length,
    1,
  );
});

Deno.test("readonly-data: a self-referential Map alias is not proof of the built-in", () => {
  assertEquals(
    mutableCollectionReports(`export type Map = Map<string, unknown>;`).length,
    1,
  );
});

Deno.test("readonly-data: an imported Map type is not the built-in", () => {
  const source = `import type { Map } from "./types.ts";
export const map = (key: string): Map => ({ kind: "map", key: key });
export type Box = { readonly inner: Map };`;
  assertEquals(mutableCollectionReports(source).length, 0);
});

Deno.test("readonly-data: a default-imported Set is not the built-in", () => {
  const source = `import Set from "./set.ts";
export type Box = { readonly members: Set };`;
  assertEquals(mutableCollectionReports(source).length, 0);
});

Deno.test("readonly-data: an import of another name keeps the built-in report", () => {
  const source = `import type { Other } from "./types.ts";
export type Box = { readonly inner: Map<string, Other> };`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: an import-equals-only script has no module boundary", () => {
  const source = `import Map = Foo.Map;
type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: a same-name import-equals collides with the alias", () => {
  const source = `export type Map = {
    readonly kind: "map";
    readonly key: string;
    readonly value: string;
  };
export import Map = Foo.Map;
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: a nested-only Map alias does not suppress a module-level use", () => {
  const source = `function f() {
  type Map = { readonly kind: "map" };
}
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: a value-only const Map does not suppress a type use", () => {
  const source = `const Map = { kind: "map" };
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: duplicate root Map aliases stay reported", () => {
  const source = `type Map = { readonly kind: "map" };
type Map = { readonly other: number; };
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 1);
});

Deno.test("readonly-data: declaration order does not change the alias proof", () => {
  const before = `export type Map = {
    readonly kind: "map";
    readonly key: string;
    readonly value: string;
  };
export type Expression = string | Map;`;
  const after = `export type Expression = string | Map;
export type Map = {
    readonly kind: "map";
    readonly key: string;
    readonly value: string;
  };`;
  assertEquals(mutableCollectionReports(before).length, 0);
  assertEquals(mutableCollectionReports(after).length, 0);
});

Deno.test("readonly-data: mutable fields inside a local alias still report", () => {
  const source = `export type Map = {
    kind: string;
    readonly key: string;
  };
export type Expression = string | Map;`;
  assertEquals(mutableCollectionReports(source).length, 0);
  assertEquals(
    diagnosticsFor("readonly-data", source).filter((diagnostic) =>
      diagnostic.message === "Data properties are readonly."
    ).length,
    1,
  );
});

const recordReport = [
  "Record is mutable; data types use Readonly<Record<K, V>>.",
  "Rebuild the record with a spread instead of assigning to it.",
  "Record",
] as const;

for (
  const [name, source, count] of [
    ["a type alias", `type A = Record<string, number>;`, 1],
    ["a union member", `type A = Record<string, number> | null;`, 1],
    [
      "an interface property",
      `interface A { readonly m: Record<string, number> }`,
      1,
    ],
    [
      "both sides of an exported signature",
      `export const f = (m: Record<string, number>): Record<string, number> => m;`,
      2,
    ],
    [
      "Partial without Readonly",
      `type A = Partial<Record<string, number>>;`,
      1,
    ],
    [
      "a type argument inside a conditional test",
      `type A<T> = T extends Box<Record<string, number>> ? T : never;`,
      1,
    ],
    [
      "a conditional branch",
      `type A<T> = T extends string ? Record<T, number> : never;`,
      1,
    ],
    [
      "the only argument of Readonly",
      `type A = Readonly<Record<string, number>>;`,
      0,
    ],
    [
      "Partial or Required inside Readonly",
      `type A = Readonly<Partial<Record<string, number>>>;
      type B = Readonly<Required<Partial<Record<string, number>>>>;`,
      0,
    ],
    [
      "an imported type of that name",
      `import type { Record } from "./record.ts";\nexport type A = { readonly m: Record };`,
      0,
    ],
    [
      "a local type alias of that name",
      `type Record<K, V> = ReadonlyMap<K, V>;\nexport type A = Record<string, number>;`,
      0,
    ],
    [
      "a local interface of that name",
      `export interface Record { readonly id: string }\nexport type A = readonly Record[];`,
      0,
    ],
    [
      "the check type of a conditional type",
      `type A<K extends string> = Record<K, 1> extends object ? K : never;`,
      0,
    ],
    [
      "the extends type of a conditional type",
      `type A<T> = T extends Record<string, unknown> ? T : never;`,
      0,
    ],
    ["a private signature", `const f = (m: Record<string, number>) => m;`, 0],
    [
      "an ambient interface",
      `declare interface A { readonly m: Record<string, number> }`,
      0,
    ],
  ] as const
) {
  Deno.test(`readonly-data: a Record in ${name}`, () => {
    assertEquals<readonly (readonly (string | undefined)[])[]>(
      diagnosticsFor("readonly-data", source).map((diagnostic) => [
        diagnostic.message,
        diagnostic.hint,
        source.slice(...diagnostic.range),
      ]),
      Array(count).fill(recordReport),
    );
  });
}

for (
  const [name, source, expected] of [
    ["an exported array", `export const xs: string[] = [];`, ["string[]"]],
    [
      "a private table",
      `const t: Record<string, number> = {};`,
      ["Record"],
    ],
    ["a private object", `const c: { a: number } = { a: 1 };`, ["a"]],
    [
      "a later export list",
      `const xs: number[] = [];\nexport { xs };`,
      ["number[]"],
    ],
    [
      "a local accumulator in a function",
      `export function read(): number { const xs: number[] = []; return xs.length; }`,
      [],
    ],
    [
      "a private function annotation",
      `const run: (xs: number[]) => number[] = (xs) => xs;`,
      [],
    ],
    [
      "a destructured binding",
      `const [a]: [number] = [1];`,
      [],
    ],
    ["an ambient constant", `declare const xs: string[];`, []],
    [
      "a prelude constant",
      `// @light-fp prelude\nexport const xs: string[] = [];`,
      [],
    ],
  ] as const
) {
  Deno.test(`readonly-data: a module constant, ${name}`, () => {
    assertEquals<readonly string[]>(
      diagnosticsFor("readonly-data", source).map((diagnostic) =>
        source.slice(...diagnostic.range)
      ),
      expected,
    );
  });
}
