import { assertEquals } from "@std/assert";
import { ADAPTER, check, diagnose, DOMAIN, fires, silent } from "./harness.ts";

check("function-forms", [
  // Function expressions.
  {
    name: "an anonymous function expression as an argument",
    source: `run(function (x: number): number { return x; });`,
    expect: fires("function-forms"),
  },
  {
    name: "a named function expression as an argument",
    source: `run(function step(x: number): number { return x; });`,
    expect: fires("function-forms"),
  },
  {
    name: "a function expression in an object field",
    source: `const o = { run: function (x: number): number { return x; } };`,
    expect: fires("function-forms"),
  },
  {
    name: "a function expression bound to a const belongs to declaration-forms",
    source: `const f = function (x: number): number { return x; };`,
    expect: silent,
  },
  {
    name: "an object method belongs to record-forms",
    source: `const o = { run(x: number): number { return x; } };`,
    expect: silent,
  },
  {
    name: "an object getter belongs to no-oo",
    source: `const o = { get value(): number { return 1; } };`,
    expect: silent,
  },
  {
    name: "a class method belongs to no-oo",
    source: `class C { run(x: number): number { return x; } }`,
    expect: silent,
  },
  {
    name: "an arrow as a callback is fine",
    source: `run((x: number): number => x);`,
    expect: silent,
  },
  // Generators.
  {
    name: "a generator declaration reports once, not for each yield",
    source: `function* g(): number { yield 1; yield 2; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a generator function expression reports once",
    source: `run(function* (): number { yield 1; });`,
    expect: fires("function-forms"),
  },
  {
    name: "a generator function expression bound to a const reports once",
    source: `const g = function* (): number { yield 1; };`,
    expect: fires("function-forms"),
  },
  // Default parameters.
  {
    name: "a default parameter of a declaration",
    source: `function f(a: number = 1): number { return a; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a default parameter of an arrow",
    source: `run((a: number = 1): number => a);`,
    expect: fires("function-forms"),
  },
  {
    name: "two default parameters report twice",
    source:
      `function f(a: number = 1, b: number = 2): number { return a + b; }`,
    expect: fires("function-forms", 2),
  },
  {
    name: "a union with undefined and a body fallback is fine",
    source:
      `function f(a: number | undefined): number { const resolved = a ?? 1; return resolved; }`,
    expect: silent,
  },
  // Optional parameters.
  {
    name: "an optional parameter of a declaration",
    source: `function f(a?: number): number { return a ?? 1; }`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional parameter of an arrow",
    source: `run((a?: number): number => a ?? 1);`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional parameter of a declared function",
    source: `declare function f(a?: number): number;`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional parameter of a function type",
    source: `type F = (a?: number) => number;`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional parameter of a method signature reports with the method",
    source: `type P = { run(a?: number): number };`,
    expect: fires("function-forms", 2),
  },
  {
    name: "an optional parameter of a call signature",
    source: `type P = { (a?: number): number };`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional parameter of a construct signature",
    source: `type P = { new (a?: number): P };`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional positional pattern parameter of a declared function",
    source: `declare function f([a]?: readonly [number]): number;`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional object pattern parameter of a declared function",
    source: `declare function f({ a }?: { a: number }): number;`,
    expect: fires("function-forms"),
  },
  {
    name: "an optional object property is fine",
    source: `type P = { readonly a?: string };`,
    expect: silent,
  },
  // Rest parameters.
  {
    name: "a rest parameter of a declaration",
    source:
      `function f(...rest: readonly number[]): number { return rest.length; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a rest parameter of an arrow",
    source: `run((...rest: readonly number[]): number => rest.length);`,
    expect: fires("function-forms"),
  },
  {
    name: "a rest parameter of a declared function",
    source: `declare function f(...rest: readonly number[]): number;`,
    expect: fires("function-forms"),
  },
  {
    name: "a rest parameter of a function type",
    source: `type F = (...rest: readonly number[]) => number;`,
    expect: fires("function-forms"),
  },
  {
    name: "a rest parameter of a method signature reports with the method",
    source: `type P = { run(...rest: readonly number[]): number };`,
    expect: fires("function-forms", 2),
  },
  {
    name: "an explicit array parameter is fine",
    source:
      `function f(rest: readonly number[]): number { return rest.length; }`,
    expect: silent,
  },
  // Call-site spread.
  {
    name: "a spread argument of a call",
    source: `f(...xs);`,
    expect: fires("function-forms"),
  },
  {
    name: "a spread argument of a new expression",
    source: `new F(...xs);`,
    expect: fires("function-forms"),
  },
  {
    name: "a spread among positional arguments",
    source: `f(a, ...xs, b);`,
    expect: fires("function-forms"),
  },
  {
    name: "an array literal spread is fine",
    source: `const ys = [...xs, 1];`,
    expect: silent,
  },
  {
    name: "an object literal spread is fine",
    source: `const o = { ...base, a: 1 };`,
    expect: silent,
  },
  // Signature annotations.
  {
    name: "a declaration with an unannotated parameter",
    source: `function f(a): number { return 1; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a declaration without a return type",
    source: `function f(a: number) { return a; }`,
    expect: fires("function-forms"),
  },
  {
    name: "an exported declaration without any annotation",
    source: `export function f(a, b) { return a; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a nested declaration without a return type",
    source:
      `function g(): number { function f(a: number) { return a; } return f(1); }`,
    expect: fires("function-forms"),
  },
  {
    name: "a declaration lacking both annotations reports once",
    source: `function f(a, b) { return a; }`,
    expect: fires("function-forms"),
  },
  {
    name: "a fully annotated declaration is fine",
    source: `export function f(a: number, b: string): number { return a; }`,
    expect: silent,
  },
  {
    name: "a declaration without parameters needs only a return type",
    source: `function f(): number { return 1; }`,
    expect: silent,
  },
  {
    name: "an unannotated arrow is exempt",
    source: `run((a) => a);`,
    expect: silent,
  },
  {
    name: "an unannotated object pattern parameter",
    source: `function f({ a }): number { return 1; }`,
    expect: fires("function-forms"),
  },
  // Overloads.
  {
    name: "an overload list of two signatures and one implementation",
    source:
      `function f(a: string): string; function f(a: number): number; function f(a: string | number): string | number { return a; }`,
    expect: fires("function-forms", 2),
  },
  {
    name: "an ambient function declaration is fine",
    source: `declare function f(): T;`,
    expect: silent,
  },
  {
    name: "a function declaration with one signature is fine",
    source: `function f(a: string): string { return a; }`,
    expect: silent,
  },
  {
    name: "a signature inside an ambient module is fine",
    source: `declare module "x" { function f(a: string): string; }`,
    expect: silent,
  },
  {
    name: "a signature inside declare global is fine",
    source: `declare global { function f(a: string): string; }`,
    expect: silent,
  },
  {
    name: "two call signatures in a type literal",
    source: `type F = { (a: string): string; (a: number): number };`,
    expect: fires("function-forms"),
  },
  {
    name: "three call signatures in an interface report twice",
    source:
      `interface F { (a: string): string; (a: number): number; (a: boolean): boolean }`,
    expect: fires("function-forms", 2),
  },
  {
    name: "one call signature is fine",
    source: `type F = { (a: string): string };`,
    expect: silent,
  },
  {
    name: "two method signatures with one key in an interface",
    source: `interface P { run(a: string): string; run(a: number): number }`,
    expect: fires("function-forms"),
  },
  {
    name: "two method signatures with one string key in a type literal",
    source: `type P = { "run"(a: string): string; run(a: number): number };`,
    expect: fires("function-forms"),
  },
  {
    name: "two method signatures with different keys each report",
    source: `interface P { run(a: string): string; stop(a: number): number }`,
    expect: fires("function-forms", 2),
  },
  {
    name: "a getter and a setter signature with one key are fine",
    source: `interface P { get a(): string; set a(v: string) }`,
    expect: silent,
  },
  // Method signatures.
  {
    name: "a method signature in a type literal",
    source: `type P = { run(a: string): string };`,
    expect: fires("function-forms"),
  },
  {
    name: "a method signature in an interface",
    source: `interface P { run(a: string): string }`,
    expect: fires("function-forms"),
  },
  {
    name: "a method signature with a computed key",
    source: `type P = { [key](a: string): string };`,
    expect: fires("function-forms"),
  },
  {
    name: "a function property is fine",
    source: `type P = { readonly run: (a: string) => string };`,
    expect: silent,
  },
  {
    name: "a method signature in a declared interface is fine",
    source: `declare interface P { run(a: string): string }`,
    expect: silent,
  },
  {
    name: "a method signature in a declared module is fine",
    source: `declare module "x" { interface P { run(a: string): string } }`,
    expect: silent,
  },
  {
    name: "a method signature in declare global is fine",
    source: `declare global { interface P { run(a: string): string } }`,
    expect: silent,
  },
  {
    name: "a method signature in a declared namespace is fine",
    source: `declare namespace N { type P = { run(a: string): string }; }`,
    expect: silent,
  },
  {
    name: "a method signature in an adapter file is exempt",
    source: `type P = { run(a: string): string };`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a method signature in a prelude file is exempt",
    source: `// @light-fp prelude\ntype P = { run(a: string): string };`,
    expect: silent,
  },
  // Return types of exported arrows.
  {
    name: "an exported arrow without a return type",
    source: "export const f = (x: number) => x;",
    expect: fires("function-forms"),
  },
  {
    name: "an arrow exported by name without a return type",
    source: "const f = (x: number) => x; export { f };",
    expect: fires("function-forms"),
  },
  {
    name: "an arrow exported under another name without a return type",
    source: "const f = (x: number) => x; export { f as g };",
    expect: fires("function-forms"),
  },
  {
    name: "an exported curried arrow without a return type reports once",
    source: "export const f = (a: number) => (b: number) => a + b;",
    expect: fires("function-forms"),
  },
  {
    name: "each exported arrow of one const reports",
    source: "export const f = () => 1, g = () => 2;",
    expect: fires("function-forms", 2),
  },
  {
    name: "an exported arrow with a return type is fine",
    source: "export const f = (x: number): number => x;",
    expect: silent,
  },
  {
    name: "an exported arrow with a type on its binding is fine",
    source: "export const f: F = (x) => x;",
    expect: silent,
  },
  {
    name: "an exported arrow that returns a typed arrow is fine",
    source:
      "export const f = (a: number) => (b: number) => (c: number): number => a + b + c;",
    expect: silent,
  },
  {
    name: "an arrow that is not exported needs no return type",
    source: "const f = (x: number) => x;",
    expect: silent,
  },
  {
    name: "an export from another module does not export a local arrow",
    source: `const f = (x: number) => x; export { f } from "./other.ts";`,
    expect: silent,
  },
  {
    name: "a nested arrow needs no return type",
    source:
      "export function g(): number { const f = (x: number) => x; return f(1); }",
    expect: silent,
  },
  {
    name: "a callback in an exported const needs no return type",
    source: "export const ys = xs.map((x: number) => x);",
    expect: silent,
  },
  {
    name: "an arrow in a call needs no return type",
    source: "export const f = memo((x: number) => x);",
    expect: silent,
  },
  {
    name: "an exported arrow in an adapter file is exempt",
    source: "export const f = (x: number) => x;",
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "an exported arrow in a prelude file is exempt",
    source: "// @light-fp prelude\nexport const f = (x: number) => x;",
    expect: silent,
  },
  // Function.prototype call helpers.
  {
    name: "a call member call",
    source: `function f(): void { g.call(u); }`,
    expect: fires("function-forms"),
  },
  {
    name: "an apply member call",
    source: `function f(): void { g.apply(u, []); }`,
    expect: fires("function-forms"),
  },
  {
    name: "a bind member call",
    source: `function f(): void { g.bind(u); }`,
    expect: fires("function-forms"),
  },
  {
    name: "a string-keyed apply member call",
    source: `function f(): void { g["apply"](u); }`,
    expect: fires("function-forms"),
  },
  {
    name: "hasOwnProperty call",
    source:
      `function f(): void { Object.prototype.hasOwnProperty.call(o, k); }`,
    expect: fires("function-forms"),
  },
  {
    name: "a plain call named apply is fine",
    source: `function f(): void { apply(g, u); }`,
    expect: silent,
  },
  {
    name: "a read of the call member is fine",
    source: `function f(): void { const h = g.call; }`,
    expect: silent,
  },
  // Layers.
  {
    name: "an overload list in an adapter file is exempt",
    source:
      `function f(a: string): string; function f(a: string): string { return a; }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a call member call in an adapter file is exempt",
    source: `function f(): void { g.call(u); }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a call member call in a prelude file is exempt",
    source: `// @light-fp prelude\nfunction f(): void { g.call(u); }`,
    expect: silent,
  },
  {
    name: "an adapter file is exempt",
    source: `function* g(a = 1, b?: number, ...c) { f(...c); }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a prelude file is exempt",
    source:
      `// @light-fp prelude\nfunction* g(a = 1, b?: number, ...c) { f(...c); }`,
    expect: silent,
  },
]);

const messagesOf = (source: string): readonly string[] =>
  diagnose(source, DOMAIN)
    .filter((d) => d.id === "light-fp/function-forms")
    .map((d) => d.message);

Deno.test("function-forms: a generator expression gets the generator message", () => {
  assertEquals(messagesOf(`run(function* (): number { yield 1; });`), [
    "A generator keeps state between calls.",
  ]);
});

Deno.test("function-forms: a function expression gets the expression message", () => {
  assertEquals(messagesOf(`run(function (): number { return 1; });`), [
    "A function expression hides the function from a reader who scans for declarations.",
  ]);
});

Deno.test("function-forms: overload members report only as overloads", () => {
  const overload = "An overload gives one function name several signatures.";
  assertEquals(
    messagesOf(
      `interface P { run(a: string): string; run(a: number): number; run(a: boolean): boolean }`,
    ),
    [overload, overload],
  );
});
