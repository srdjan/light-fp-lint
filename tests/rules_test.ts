import { assertEquals } from "@std/assert";
import { ADAPTER, check, diagnose, DOMAIN, fires, silent } from "./harness.ts";

// Cases marked B1-B7 are the coverage gaps the audit measured on the old rule
// set. Each one is a regression test now.

check("layer-boundary", [
  {
    name: "plain import of an adapter",
    source: `import { x } from "../adapters/http.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "percent-encoded adapter segment",
    source: `import { x } from "../%61dapters/http.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "percent-encoded slash after adapter segment",
    source: `import { x } from "../adapters%2Fhttp.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "mixed-case adapter segment",
    source: `import { x } from "../Adapters/http.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "mixed-case main entrypoint",
    source: `import { x } from "../Main.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "B2 re-export from an adapter",
    source: `export { x } from "../adapters/auth.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "B2 export-all from an adapter",
    source: `export * from "../adapters/http.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "B2 sibling module with no trailing slash",
    source: `import { x } from "../adapters.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "B2 dynamic import",
    source: `export const f = async () => await import("../ports/x.ts");`,
    expect: fires("layer-boundary"),
  },
  {
    name: "side-effect-only import",
    source: `import "./register.ts";`,
    expect: fires("layer-boundary"),
  },
  {
    name: "a port import is the point of the rule",
    source: `import type { HttpPort } from "../ports/http.ts";`,
    expect: silent,
  },
  {
    name: "an npm specifier is allowed",
    source: `import { z } from "npm:zod";`,
    expect: silent,
  },
  {
    name: "a package named like an adapter is not one",
    source: `import { x } from "npm:my-adapters-helper";`,
    expect: silent,
  },
  {
    name: "external package paths do not become local adapters",
    source:
      `import type { A } from "npm:pkg/infra";\nimport type { B } from "jsr:@scope/pkg/adapter.ts";\nimport type { C } from "https://example.com/adapters/types.ts";`,
    expect: silent,
  },
  {
    name: "adapters may import adapters",
    source: `import { x } from "../adapters/http.ts";`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("pure-module", [
  {
    name: "module-level let is shared state",
    source: `let count = 0;`,
    expect: fires("pure-module"),
  },
  {
    name: "module-level var is shared state",
    source: `var count = 0;`,
    expect: fires("pure-module"),
  },
  {
    name: "a bare call runs on import",
    source: `main();`,
    expect: fires("pure-module"),
  },
  {
    name: "top-level await runs on import",
    source: `const x = await load();`,
    expect: fires("pure-module"),
  },
  {
    name: "a top-level loop runs on import",
    source: `for (const x of xs) { use(x); }`,
    expect: fires("pure-module"),
  },
  {
    name: "a top-level branch runs on import",
    source: `if (flag) { setup(); }`,
    expect: fires("pure-module"),
  },
  {
    name: "const declarations are the point",
    source: `export const f = () => 1;`,
    expect: silent,
  },
  {
    name: "local let inside a function is fine",
    source: `export const f = () => { let n = 0; return n; };`,
    expect: silent,
  },
  {
    name: "a loop inside a function is fine",
    source:
      `export const f = (xs: readonly number[]) => { for (const x of xs) use(x); };`,
    expect: silent,
  },
  {
    name: "a table built by a function of the same file is fine",
    source:
      `const buildTable = (codes: readonly string[]): readonly string[] => codes.map((code) => code);\nexport const TABLE = buildTable(["a", "b"]);`,
    expect: silent,
  },
  {
    name: "a table built by a function declared later in the file is fine",
    source:
      `export const TABLE = buildTable(["a"]);\nfunction buildTable(codes: readonly string[]): readonly string[] { return codes; }`,
    expect: silent,
  },
  {
    name: "a table built by an exported function of the same file is fine",
    source:
      `export function buildTable(codes: readonly string[]): readonly string[] { return codes; }\nexport const TABLE = buildTable(["a"]);`,
    expect: silent,
  },
  {
    name: "a call in the arguments of a table builder still counts",
    source:
      `import { load } from "./load.ts";\nconst buildTable = (codes: readonly string[]): readonly string[] => codes;\nexport const TABLE = buildTable(load());`,
    expect: fires("pure-module"),
  },
  {
    name: "a table built by an imported function runs another module",
    source:
      `import { buildTable } from "./table.ts";\nexport const TABLE = buildTable(["a"]);`,
    expect: fires("pure-module"),
  },
  {
    name: "an async function of the same file starts work on import",
    source:
      `const load = async (path: string): Promise<string> => path;\nexport const PAGE = load("a");`,
    expect: fires("pure-module"),
  },
  {
    name: "a bare call of a function of the same file runs on import",
    source: `const start = (): number => 1;\nstart();`,
    expect: fires("pure-module"),
  },
  {
    name: "adapters run things on purpose",
    source: `let count = 0;\nmain();`,
    filename: ADAPTER,
    expect: silent,
  },
  // A write from a function to a binding of the module keeps state.
  {
    name: "a member write to a module const",
    source:
      `const cache = { hits: 0 };\nexport const hit = (): void => { cache.hits = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a nested member write",
    source:
      `const cache = { a: { b: 0 } };\nexport function put(): void { cache.a.b = 1; }`,
    expect: fires("pure-module"),
  },
  {
    name: "an index write",
    source:
      `const cache: Record<string, number> = {};\nexport const put = (k: string): void => { cache[k] = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "an update of a module member",
    source:
      `const counter = { n: 0 };\nexport const next = (): number => counter.n++;`,
    expect: fires("pure-module"),
  },
  {
    name: "a delete of a module member",
    source:
      `const cache: { a?: number } = {};\nexport const drop = (): boolean => delete cache.a;`,
    expect: fires("pure-module"),
  },
  {
    name: "each write is one report",
    source:
      `const cache = { a: 0, b: 0 };\nexport const put = (): void => { cache.a = 1; cache.b += 1; };`,
    expect: fires("pure-module", 2),
  },
  {
    name: "a write to a member of an import",
    source:
      `import { config } from "./config.ts";\nexport const put = (): void => { config.debug = true; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a write to a member of an exported const",
    source:
      `export const cache = { a: 0 };\nexport const put = (): void => { cache.a = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a write to a property of a module function",
    source:
      `function next(): void {}\nexport const put = (): void => { next.count = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a function that writes its own property",
    source: `export function next(): void { next.count = 1; }`,
    expect: fires("pure-module"),
  },
  {
    name: "a write to a member of a default export in a prelude file",
    source:
      `// @light-fp prelude\nexport default function next(): void {}\nexport const put = (): void => { next.count = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a write to module state in a prelude file",
    source:
      `// @light-fp prelude\nconst cache = { a: 0 };\nexport const put = (): void => { cache.a = 1; };`,
    expect: fires("pure-module"),
  },
  {
    name: "a write to a member of a parameter",
    source:
      `const cache = { a: 0 };\nexport const put = (cache: { a: number }): void => { cache.a = 1; };`,
    expect: silent,
  },
  {
    name: "a write to a member of a local const",
    source:
      `export const make = (): { a: number } => { const out = { a: 0 }; out.a = 1; return out; };`,
    expect: silent,
  },
  {
    name: "a write to a member of a local let",
    source:
      `export const make = (): { a: number } => { let out = { a: 0 }; out.a++; return out; };`,
    expect: silent,
  },
  {
    name: "a local name that shadows a module name",
    source:
      `const cache = { a: 0 };\nexport const make = (): void => { const cache = { a: 0 }; cache.a = 1; };`,
    expect: silent,
  },
  {
    name: "a loop binding that shadows a module name",
    source:
      `const item = { a: 0 };\nexport const reset = (items: { a: number }[]): void => { for (const item of items) item.a = 0; };`,
    expect: silent,
  },
  {
    name: "a catch binding that shadows a module name",
    source:
      `const error = { seen: false };\nexport const mark = (run: () => void): void => { try { run(); } catch (error) { error.seen = true; } };`,
    expect: silent,
  },
  {
    name: "a function parameter that has the name of the function",
    source: `export function next(next: { a: number }): void { next.a = 1; }`,
    expect: silent,
  },
  {
    name: "a write to a property of a nested function",
    source:
      `export const make = (): void => { function inner(): void { inner.count = 1; } };`,
    expect: silent,
  },
  {
    name: "a write to a global has no module binding",
    source: `export const title = (): void => { document.title = "x"; };`,
    expect: silent,
  },
  {
    name: "a write at module scope is one report",
    source: `const cache = { a: 0 };\ncache.a = 1;`,
    expect: fires("pure-module"),
  },
  {
    name: "adapters keep module state on purpose",
    source:
      `const cache = { a: 0 };\nexport const put = (): void => { cache.a = 1; };`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("no-ambient-effects", [
  // import.meta reads the host environment without a parameter.
  {
    name: "import.meta.url in a domain file",
    source: `export function where(): string { return import.meta.url; }`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "import.meta.main in a domain file",
    source: `export function isMain(): boolean { return import.meta.main; }`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "import.meta.url in a prelude file",
    source:
      `// @light-fp prelude\nexport function where(): string { return import.meta.url; }`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "import.meta.url in an adapter file",
    source: `export function where(): string { return import.meta.url; }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "new.target beside import.meta stays silent",
    source: `export function f(): boolean { return new.target === undefined; }`,
    expect: silent,
  },
  // B1: the old rule tested for a direct Program parent, so none of these fired.
  {
    name: "B1 Date.now in an exported const",
    source: `export const now = Date.now();`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "B1 Math.random in an exported const",
    source: `export const r = Math.random();`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "B1 Deno.env at module scope",
    source: `const home = Deno.env.get("HOME");`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "an effect inside a function still counts",
    source: `export const f = () => Date.now();`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "fetch anywhere",
    source: `export const f = () => fetch("/x");`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "console anywhere",
    source: `export const f = () => console.log("x");`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "new Date() reads the clock",
    source: `export const f = () => new Date();`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "crypto.randomUUID",
    source: `export const f = () => crypto.randomUUID();`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "setTimeout",
    source: `export const f = () => setTimeout(g, 1);`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "new Date(ms) is a pure conversion",
    source: `export const f = (ms: number) => new Date(ms);`,
    expect: silent,
  },
  {
    name: "Math other than random is pure",
    source: `export const f = (n: number) => Math.max(n, 0);`,
    expect: silent,
  },
  {
    name: "pure constructors are not effects",
    source: `export const f = () => new Map();`,
    expect: silent,
  },
  {
    name: "a capability call is the replacement",
    source: `export const f = (c: Clock) => c.now();`,
    expect: silent,
  },
  {
    name: "adapters own the effects",
    source: `export const now = Date.now();`,
    filename: ADAPTER,
    expect: silent,
  },
  // A host module of Node reaches the host as an ambient name does.
  {
    name: "a named import of a host module",
    source: `import { env } from "node:process";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "a default import of a host module",
    source: `import fs from "node:fs";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "a namespace import of a host module",
    source: `import * as os from "node:os";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "a subpath of a host module",
    source: `import { readFile } from "node:fs/promises";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "one value beside a type from a host module",
    source: `import { env, type ProcessEnv } from "node:process";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "two values from a host module are one report",
    source: `import { env, exit } from "node:process";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "a host module in a prelude file",
    source:
      `// @light-fp prelude\nimport { readFile } from "node:fs/promises";`,
    expect: fires("no-ambient-effects"),
  },
  {
    name: "a type import of a host module binds no value",
    source: `import type { ProcessEnv } from "node:process";`,
    expect: silent,
  },
  {
    name: "only type specifiers from a host module bind no value",
    source: `import { type ProcessEnv } from "node:process";`,
    expect: silent,
  },
  {
    name: "a Node module outside the host list",
    source:
      `import { join } from "node:path";\nimport { randomUUID } from "node:crypto";`,
    expect: silent,
  },
  {
    name: "a package named as a host module is not one",
    source: `import process from "npm:process";`,
    expect: silent,
  },
  {
    name: "adapters import host modules",
    source: `import { env } from "node:process";`,
    filename: ADAPTER,
    expect: silent,
  },
]);

Deno.test("no-ambient-effects: the report names the host module as written", () => {
  assertEquals(
    diagnose(`import { readFile } from "node:fs/promises";`, DOMAIN)
      .filter((diagnostic) => diagnostic.id === "light-fp/no-ambient-effects")
      .map(({ message, hint }) => ({ message, hint })),
    [{
      message: "`node:fs/promises` reaches the host without a parameter.",
      hint: "Import it in an adapter, and pass the capability as a parameter.",
    }],
  );
});

check("no-throw", [
  // Promise rejection, cleanup, and a catch in the middle of a chain.
  {
    name: "Promise.reject is a throw",
    source:
      `export function f(e: E): Promise<number> { return Promise.reject(e); }`,
    expect: fires("no-throw"),
  },
  {
    name: "Promise.reject through a computed string literal",
    source:
      `export function f(e: E): Promise<number> { return Promise["reject"](e); }`,
    expect: fires("no-throw"),
  },
  {
    name: "destructured Promise.reject is a throw",
    source:
      `export function f(): Promise<never> { const { reject } = Promise; return reject("x"); }`,
    expect: fires("no-throw"),
  },
  {
    name: "destructured Promise.reject through a string literal key",
    source:
      `export function f(): Promise<never> { const { "reject": r } = Promise; return r("x"); }`,
    expect: fires("no-throw"),
  },
  {
    name: "assigned destructuring of Promise.reject is a throw",
    source:
      `export function f(): Promise<never> { let reject: (x: string) => Promise<never>; ({ reject } = Promise); return reject("x"); }`,
    expect: fires("no-throw"),
  },
  {
    name: "destructured Promise.resolve is fine",
    source:
      `export function f(): Promise<number> { const { resolve } = Promise; return resolve(1); }`,
    expect: silent,
  },
  {
    name: "destructured reject from a shadowed Promise is fine",
    source:
      `export function f(Promise: { reject: (x: string) => number }): number { const { reject } = Promise; return reject("x"); }`,
    expect: silent,
  },
  {
    name: "a local Promise binding may reject",
    source:
      `export function f(Promise: Rejecter, e: E): number { return Promise.reject(e); }`,
    expect: silent,
  },
  {
    name: "declare const Promise does not shadow the global",
    source:
      `declare const Promise: { reject: (e: unknown) => Promise<never> }; export const f = (): Promise<never> => Promise.reject("x");`,
    expect: fires("no-throw"),
  },
  {
    name: "a finally call is hidden cleanup",
    source:
      `export function f(p: Promise<number>): Promise<number> { return p.finally(done); }`,
    expect: fires("no-throw"),
  },
  {
    name: "a catch that a later link continues",
    source:
      `export function f(p: Promise<number>): Promise<string> { return p.catch(fallback).then(show); }`,
    expect: fires("no-throw"),
  },
  {
    name: "two catches report only the continued one",
    source:
      `export function f(p: Promise<number>): Promise<number> { return p.catch(a).catch(b); }`,
    expect: fires("no-throw"),
  },
  {
    name: "a catch as the last link of a chain is fine",
    source:
      `export function f(p: Promise<number>): Promise<string> { return p.then(show).catch(fallback); }`,
    expect: silent,
  },
  {
    name: "a returned catch is fine",
    source:
      `export function f(p: Promise<number>): Promise<number> { return p.catch(fallback); }`,
    expect: silent,
  },
  {
    name: "an awaited catch is fine",
    source:
      `export async function f(p: Promise<number>): Promise<number> { return await p.catch(fallback); }`,
    expect: silent,
  },
  {
    name: "the prelude may reject and chain",
    source:
      `// @light-fp prelude\nexport function f(p: Promise<number>): Promise<number> { return p.catch(a).finally(b); }`,
    expect: silent,
  },
  {
    name: "an adapter may reject",
    source:
      `export function f(e: E): Promise<number> { return Promise.reject(e); }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "throw is banned",
    source: `export const f = () => { throw new Error("x"); };`,
    expect: fires("no-throw"),
  },
  // B6: the old rule reported the same throw twice, once per analysis.
  {
    name: "B6 one throw reports exactly once",
    source: `export function f(): number { throw new Error("x"); }`,
    expect: fires("no-throw"),
  },
  {
    name: "try is banned too",
    source: `export const f = () => { try { g(); } catch { h(); } return 1; };`,
    expect: fires("no-throw"),
  },
  {
    name: "new Error as a value is data",
    source: `export const f = () => err({ cause: new Error("x") });`,
    expect: silent,
  },
  {
    name: "the prelude may catch",
    source:
      `// @light-fp prelude\nexport const f = async () => { try { return 1; } catch { return 2; } };`,
    expect: silent,
  },
  {
    name: "adapters may throw",
    source: `export const f = () => { throw new Error("x"); };`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("no-discarded-values", [
  {
    name: "a discarded call is dead code or a hidden effect",
    source: `export const f = () => { validate(input); return 1; };`,
    expect: fires("no-discarded-values"),
  },
  {
    name: "a floating await",
    source: `export const f = async () => { await save(x); return 1; };`,
    expect: fires("no-discarded-values"),
  },
  {
    name: "void does not make a discard acceptable",
    source: `export const f = () => { void save(x); return 1; };`,
    expect: fires("no-discarded-values"),
  },
  {
    name: "using the value is the point",
    source: `export const f = () => { const r = validate(input); return r; };`,
    expect: silent,
  },
  {
    name: "returning the value is fine",
    source: `export const f = () => validate(input);`,
    expect: silent,
  },
  {
    name: "local accumulation is tolerated",
    source: `export const f = () => { let n = 0; n += 1; return n; };`,
    expect: silent,
  },
  {
    name: "module scope belongs to pure-module",
    source: `validate(input);`,
    expect: silent,
  },
  {
    name: "adapters discard on purpose",
    source: `export const f = () => { console.log("x"); };`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("readonly-data", [
  {
    name: "a plain property",
    source: `type A = { id: string };`,
    expect: fires("readonly-data"),
  },
  // B3: the old rule walked down from the alias, so it saw no union member.
  {
    name: "B3 every member of a discriminated union",
    source:
      `type ADT = { readonly _tag: "A"; v: string } | { readonly _tag: "B"; w: number };`,
    expect: fires("readonly-data", 2),
  },
  {
    name: "B3 a nested object property",
    source: `type A = { readonly a: { b: string } };`,
    expect: fires("readonly-data"),
  },
  {
    name: "B3 an index signature",
    source: `type A = { [k: string]: string };`,
    expect: fires("readonly-data"),
  },
  {
    name: "B3 an interface member",
    source: `interface A { id: string }`,
    expect: fires("readonly-data"),
  },
  {
    name: "a mutable array in a data type",
    source: `type A = { readonly xs: string[] };`,
    expect: fires("readonly-data"),
  },
  {
    name: "B3 an array nested in a generic",
    source: `type A = { readonly m: ReadonlyMap<string, string[]> };`,
    expect: fires("readonly-data"),
  },
  {
    name: "Map in a data type",
    source: `type A = { readonly m: Map<string, number> };`,
    expect: fires("readonly-data"),
  },
  {
    name: "readonly properties and arrays pass",
    source: `type A = { readonly id: string; readonly xs: readonly string[] };`,
    expect: silent,
  },
  {
    name: "ReadonlyArray passes",
    source: `type A = { readonly xs: ReadonlyArray<string> };`,
    expect: silent,
  },
  {
    name: "a readonly exported parameter passes",
    source: `export const f = (xs: readonly string[]) => xs.length;`,
    expect: silent,
  },
  {
    name: "adapters may hold mutable data",
    source: `type A = { id: string };`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("no-oo", [
  {
    name: "a class declaration",
    source: `export class A {}`,
    expect: fires("no-oo"),
  },
  // B7: the old rule applied its escape hatch to declarations but not expressions.
  {
    name: "B7 a class expression",
    source: `export const A = class {};`,
    expect: fires("no-oo"),
  },
  {
    name: "a this parameter and a this expression",
    source: `export function f(this: A) { return this; }`,
    expect: fires("no-oo", 2),
  },
  {
    name: "a this parameter",
    source: `export function f(this: A, n: number): number { return n; }`,
    expect: fires("no-oo"),
  },
  {
    name: "a this parameter in a function type",
    source: `export type F = (this: A) => number;`,
    expect: fires("no-oo"),
  },
  {
    name: "a this type in a type literal",
    source: `export type Fluent = { readonly next: () => this };`,
    expect: fires("no-oo"),
  },
  {
    name: "a this type in an interface",
    source: `export interface Chain { readonly self: this }`,
    expect: fires("no-oo"),
  },
  {
    name: "a this parameter in a prelude file",
    source:
      `// @light-fp prelude\nexport function f(this: A, n: number): number { return n; }`,
    expect: fires("no-oo"),
  },
  {
    name: "a this parameter in an adapter file",
    source: `export function f(this: A, n: number): number { return n; }`,
    filename: ADAPTER,
    expect: fires("no-oo"),
  },
  {
    name: "a this expression in an adapter file",
    source:
      `export class E extends Error { constructor() { super("e"); this.name = "E"; } }`,
    filename: ADAPTER,
    expect: fires("no-oo"),
  },
  {
    name: "a this type in an adapter file",
    source: `export type Fluent = { readonly next: () => this };`,
    filename: ADAPTER,
    expect: fires("no-oo"),
  },
  {
    name: "a class without this in an adapter file is fine",
    source: `export class E extends Error { override name = "E"; }`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a this type in an ambient declaration is fine",
    source:
      `export {}; declare global { interface Chain { self(this: Chain): this } }`,
    expect: silent,
  },
  {
    name: "a field named this is fine",
    source:
      `export const read = (r: { readonly this: number }): number => r.this;`,
    expect: silent,
  },
  {
    name: "an enum",
    source: `export enum Color { Red }`,
    expect: fires("no-oo"),
  },
  {
    name: "a namespace",
    source: `export namespace N { export const a = 1; }`,
    expect: fires("no-oo"),
  },
  {
    name: "an object accessor",
    source: `export const o = { get a() { return 1; } };`,
    expect: fires("no-oo"),
  },
  {
    name: "a then field in an object literal",
    source: `export const a = { then: 1 };`,
    expect: fires("no-oo"),
  },
  {
    name: "a string-keyed toJSON field",
    source: `export const a = { "toJSON": (): string => "x" };`,
    expect: fires("no-oo"),
  },
  {
    name: "a valueOf method signature in a type literal",
    source: `export type M = { valueOf(): number };`,
    expect: fires("no-oo"),
  },
  {
    name: "a toString property signature in an interface",
    source: `export interface M { readonly toString: () => string }`,
    expect: fires("no-oo"),
  },
  {
    name: "a __proto__ field",
    source: `export const a = { __proto__: base };`,
    expect: fires("no-oo"),
  },
  {
    name: "a string-keyed __proto__ field",
    source: `export const a = { "__proto__": base };`,
    expect: fires("no-oo"),
  },
  {
    name: "an accessor signature in a type",
    source: `export type G = { get x(): number };`,
    expect: fires("no-oo"),
  },
  {
    name: "the prelude refuses a then field",
    source: `// @light-fp prelude\nexport const a = { then: 1 };`,
    expect: fires("no-oo"),
  },
  {
    name: "destructuring then is not a hook field",
    source:
      `export const f = (x: unknown) => { const { then } = x; return then; };`,
    expect: silent,
  },
  {
    name: "calling x.then is not a hook field",
    source: `export const f = (x: unknown, g: unknown) => { x.then(g); };`,
    expect: silent,
  },
  {
    name: "thenBranch is not a hook field",
    source: `export const a = { thenBranch: 1 };`,
    expect: silent,
  },
  {
    name: "a computed key belongs to record-forms",
    source: `export const a = { [k]: 1 };`,
    expect: silent,
  },
  {
    name: "ambient declarations may name hooks and accessors",
    source:
      `declare global { interface X { then(): void; get y(): number } }\nexport {};`,
    expect: silent,
  },
  {
    name: "a tagged union is the replacement",
    source: `type S = { readonly _tag: "Open" } | { readonly _tag: "Shut" };`,
    expect: silent,
  },
  {
    name: "adapters may use classes",
    source: `export class A {}`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "adapters may use a then field",
    source: `export const a = { then: 1 };`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("no-unsafe-cast", [
  {
    name: "a cast to a foreign type",
    source: `export const f = (x: unknown) => x as Foreign;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "an angle-bracket cast",
    source: `export const f = (x: unknown) => <Foreign> x;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a non-null assertion",
    source: `export const f = (x?: string) => x!;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "any in an annotation",
    source: `export const f = (x: any) => x;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a ts-ignore comment",
    source: `// @ts-ignore\nexport const f = () => 1;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "as const is a narrowing, not an override",
    source: `export const xs = ["a"] as const;`,
    expect: silent,
  },
  {
    name: "a smart constructor casts to its own local type",
    source:
      `type Email = string & { readonly _brand: unique symbol };\nexport const parse = (raw: string) => raw as Email;`,
    expect: silent,
  },
  {
    name: "an ordinary local record is not a brand",
    source:
      `type Label = { readonly id: string }; export const f = (raw: unknown) => raw as Label;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a local interface is not a brand",
    source:
      `interface Label { readonly id: string } export const f = (raw: unknown) => raw as Label;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "an intersection with an ordinary property is not a brand",
    source:
      `type Label = string & { readonly marker: symbol }; export const f = (raw: unknown) => raw as Label;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a type parameter can shadow a brand",
    source:
      `type Label = string & { readonly _brand: unique symbol }; export const f = <Label>(raw: unknown) => raw as Label;`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a block-local type can shadow a brand",
    source:
      `type Label = string & { readonly _brand: unique symbol }; export function f(raw: unknown): Label { type Label = string; return raw as Label; }`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a namespace export can shadow a brand",
    source:
      `type Label = string & { readonly _brand: unique symbol }; namespace N { export type Label = string; export const value = "x" as Label; }`,
    expect: fires("no-unsafe-cast"),
  },
  {
    name: "a switch discriminant sees the brand outside its cases",
    source:
      `type Label = string & { readonly _brand: unique symbol }; export function f(raw: string): number { switch (raw as Label) { case "x": type Label = string; return 1; default: return 2; } }`,
    expect: silent,
  },
  {
    name: "a generic brand keeps its documented assertion",
    source:
      `type Label<T> = T & { readonly _brand: unique symbol }; export const f = (raw: string) => raw as Label<string>;`,
    expect: silent,
  },
  {
    name: "satisfies is the replacement",
    source: `export const a = { id: "1" } satisfies Shape;`,
    expect: silent,
  },
  {
    name: "the prelude builds the brands",
    source:
      `// @light-fp prelude\nexport const f = (x: unknown) => x as Foreign;`,
    expect: silent,
  },
  {
    name: "adapters parse foreign data",
    source: `export const f = (x: unknown) => x as Foreign;`,
    filename: ADAPTER,
    expect: silent,
  },
]);

check("prefer-type-for-data", [
  {
    name: "an interface holding data",
    source: `interface User { readonly id: string }`,
    expect: fires("prefer-type-for-data"),
  },
  {
    name: "an all-method interface is a port",
    source:
      `interface HttpPort { readonly get: (u: string) => Promise<string> }`,
    expect: silent,
  },
  {
    name: "a method signature port",
    source: `interface HttpPort { get(u: string): Promise<string>; }`,
    expect: silent,
  },
  {
    name: "an empty interface is left alone",
    source: `interface Marker {}`,
    expect: silent,
  },
]);

check("require-ignore-reason", [
  {
    name: "a bare light-fp suppression",
    source: `// deno-lint-ignore light-fp/no-throw\nexport const f = () => 1;`,
    expect: fires("require-ignore-reason"),
  },
  {
    name: "too short a reason does not count",
    source:
      `// deno-lint-ignore light-fp/no-throw -- why\nexport const f = () => 1;`,
    expect: fires("require-ignore-reason"),
  },
  {
    name: "a nine-character reason still fails",
    source:
      `// deno-lint-ignore light-fp/no-throw -- 012345678\nexport const f = () => 1;`,
    expect: fires("require-ignore-reason"),
  },
  {
    name: "a ten-character reason passes",
    source:
      `// deno-lint-ignore light-fp/no-throw -- 0123456789\nexport const f = () => 1;`,
    expect: silent,
  },
  {
    name: "a file-wide light-fp opt-out is refused",
    source:
      `// deno-lint-ignore-file light-fp/no-throw\nexport const f = () => 1;`,
    expect: fires("require-ignore-reason"),
  },
  {
    name: "the rule cannot suppress itself",
    source:
      `// deno-lint-ignore light-fp/require-ignore-reason\nexport const f = () => 1;`,
    expect: fires("require-ignore-reason"),
  },
  {
    name: "a real reason passes",
    source:
      `// deno-lint-ignore light-fp/no-throw -- rethrown to the adapter on purpose\nexport const f = () => 1;`,
    expect: silent,
  },
  {
    name: "suppressions of other plugins are none of its business",
    source: `// deno-lint-ignore no-explicit-any\nexport const f = () => 1;`,
    expect: silent,
  },
]);

Deno.test("no-unsafe-cast: the cast hint names only forms the other rules accept", () => {
  const hints = diagnose(`export const n = (1 as unknown) as number;`, DOMAIN)
    .filter((d) => d.id === "light-fp/no-unsafe-cast")
    .map((d) => d.hint);
  assertEquals(hints, [
    "Annotate the declaration, narrow the value, or put the brand cast beside its local brand declaration.",
    "Annotate the declaration, narrow the value, or put the brand cast beside its local brand declaration.",
  ]);
});
