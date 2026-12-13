# Zig explicitness rules - Proposal

Status: scope chosen on 2026-12-13. See "Decisions". This document changes no
code and authorizes no code edit.

## Result

The existing rules already enforce most of the two Zig principles. I ran 20
probe files through the plugin. The section "Probe results" lists each construct
that passed with no `light-fp` diagnostic. I propose nine extensions of existing
rules and no new rule ID. Six extensions have high priority. Two have medium
priority, and one has low priority. Four more ideas are deferred behind
decisions.

## Evidence and its limits

I verified each claim marked "verified" with one of these two methods.

The first method is a source reference in the form `file:line`. The line numbers
refer to the working tree on 2026-12-13. That tree has uncommitted changes in
`src/rules/no_unsafe_cast.ts` and `src/rules/readonly_data.ts`. No proposal
depends on those two files.

The second method is a probe. I wrote scratch files under `/tmp/zigprobe/src`.
The config in `/tmp/zigprobe/deno.json` loaded `src/mod.ts` from this repository
and one scratch plugin that prints node types. I ran `deno lint --json src` from
`/tmp/zigprobe` on Deno 2.9.9. Each probe file resolved to the `domain` layer.
The scratch directory is not part of the repository and can disappear.

I did not measure false-positive counts on real adopter code. Each proposal
names that measurement where the result can change the decision.

## Coverage table

Each row is one bullet from the Zig principles.

| Zig bullet                          | Status                             | Evidence or reason                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No hidden allocations               | Partly enforced, one gap proposed  | Memory allocation is out of scope: JavaScript has no allocator to pass. The analog is explicit capability passing. `ambient-names` closes the global set (`src/rules/ambient_names.ts:7-22`, `:121-132`). `no-ambient-effects` reports clocks and randomness (`src/rules/ambient_effects.ts:114-145`). `operator-forms` refuses `new` (`src/rules/operator_forms.ts:201`). Gap: `import.meta` (P5). |
| No operator overloading             | Partly enforced, two gaps proposed | `Symbol.toPrimitive` and `Symbol.iterator` definitions report twice: computed key (`src/rules/record_forms.ts:40`) and unbound `Symbol` (`src/rules/ambient_names.ts:121`). Accessors report (`src/rules/no_oo.ts:84`). `Proxy` and `Reflect` report as unbound names. Gaps: conversion hook fields (P3) and prototype installation (P4). Coercion at the use site needs types.                     |
| No hidden exceptions or destructors | Partly enforced, two gaps proposed | `throw` and `try` report (`src/rules/no_throw.ts:15`, `:25`). Discarded values report (`src/rules/discarded_values.ts`). Gaps: `using` and `await using` (P1), `Promise.reject` and promise `catch` chains (P6). An imported call that throws is invisible without types (README line 238).                                                                                                         |
| No preprocessor macros              | Enforced                           | Decorators report (`src/rules/no_oo.ts:68`). Tagged templates report (`src/rules/operator_forms.ts:228`). `eval` and `Function` report as unbound names (`src/rules/ambient_names.ts:121`). TypeScript type-level computation is the `comptime` analog and stays legal. Gap: `fn.constructor` reaches `Function` (P7).                                                                              |
| One looping construct               | Enforced, one gap proposed         | `while`, `do...while`, C-style `for`, and `for...in` report (`src/rules/statement_forms.ts:311`, `:319`, `:327`, `:336`). Generators report (`src/rules/function_forms.ts:65`). Gap: `for await...of` (P8).                                                                                                                                                                                         |
| Unified build system                | Out of scope                       | A lint rule sees one file's AST plus its filename (README line 806). A rule cannot see `deno.json` or a `Makefile`. Deno already gives one config file and one task runner.                                                                                                                                                                                                                         |
| Opinionated formatting              | Out of scope for lint, see D7      | `deno fmt --check` is the tool. This project runs it in `ci:base` (`deno.json`, task `ci:base`). The README gate table (README lines 45-49) does not list it for adopters.                                                                                                                                                                                                                          |
| Minimalist abstractions             | Mostly enforced, one gap proposed  | Classes, `this`, `enum`, `namespace`, and parameter properties report (`src/rules/no_oo.ts:39-82`). Data interfaces report (`src/rules/prefer_type_for_data.ts`). Default, optional, and rest parameters report (`src/rules/function_forms.ts:36-62`). Gap: overload signatures (P2). Port interfaces stay legal by design (README lines 360-362).                                                  |

## Candidates that the rules already report

I checked these candidates against the source. Each one already reports in a
domain file, so I propose nothing for it.

| Candidate                                  | Rule and location                                         |
| ------------------------------------------ | --------------------------------------------------------- |
| Object-literal `get` and `set`             | `no-oo`, `src/rules/no_oo.ts:84`                          |
| `Proxy`, `Reflect`, `eval`, `new Function` | `ambient-names`, `src/rules/ambient_names.ts:121`         |
| `[Symbol.iterator]`, `[Symbol.dispose]`    | `record-forms` and `ambient-names`, verified by probe     |
| `==`, `!=`                                 | `operator-forms`, `src/rules/operator_forms.ts:103`       |
| Unary `+`, `void`, `delete`                | `operator-forms`, `src/rules/operator_forms.ts:182-195`   |
| Comma operator                             | `operator-forms`, `src/rules/operator_forms.ts:219`       |
| Tagged templates                           | `operator-forms`, `src/rules/operator_forms.ts:228`       |
| Decorators, `enum`, `namespace`, `this`    | `no-oo`, `src/rules/no_oo.ts:42-74`                       |
| `do...while`, `for...in`, labels           | `statement-forms`, `src/rules/statement_forms.ts:292-336` |
| `switch` fall-through                      | `statement-forms`, `src/rules/statement_forms.ts:301`     |
| Generators                                 | `function-forms`, `src/rules/function_forms.ts:65`        |
| Default parameters, with or without a call | `function-forms`, `src/rules/function_forms.ts:38`        |
| `arguments`                                | `ambient-names`, `src/rules/ambient_names.ts:121`         |
| Bare `Date()`                              | `no-ambient-effects`, commit `29bf034`, plan unit U1      |

## Probe results

These constructs produced no `light-fp` diagnostic in a domain file. This is a
verified observation from the probe. The last column names the proposal or the
section that handles each construct.

| Construct                                                         | AST shape that Deno 2.9.9 exposes                                | Handled in |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- | ---------- |
| `using r = make();`                                               | `VariableDeclaration` with `kind` `"using"`                      | P1         |
| `await using r = make();`                                         | `VariableDeclaration` with `kind` `"await using"`                | P1         |
| `function f(a: string): string;` before an implementation         | `TSDeclareFunction` with `declare` `false`                       | P2         |
| `{ (a: string): string; (a: number): number }`                    | Two `TSCallSignatureDeclaration` nodes in one body               | P2         |
| Two `run(...)` signatures in one interface                        | Two `TSMethodSignature` nodes with `kind` `"method"`             | P2         |
| `{ valueOf: ..., toString: ..., toJSON: ..., then: ... }`         | `Property` with an `Identifier` key, `kind` `"init"`             | P3         |
| The same four names in a type literal                             | `TSPropertySignature` with that key                              | P3         |
| `type G = { get x(): number; set x(v: number) }`                  | `TSMethodSignature` with `kind` `"get"` or `"set"`               | P4         |
| `{ __proto__: base, a: 1 }` and `{ "__proto__": base }`           | `Property` with an `Identifier` key or a string `Literal` key    | P4         |
| `Object.create`, `Object.setPrototypeOf`, `Object.defineProperty` | `MemberExpression` on the identifier `Object`                    | P4         |
| `import.meta.url`, `import.meta.main`                             | `MetaProperty` with `meta.name` `"import"`                       | P5         |
| `Promise.reject(e)`, `p.catch(f)`, `p.finally(f)`, `p.then(f)`    | `MemberExpression` with that property name                       | P6         |
| `g.constructor`, `g["constructor"]`, `o.__proto__`, `X.prototype` | `MemberExpression`, computed with a string `Literal` or not      | P7         |
| `for await (const x of xs)`                                       | `ForOfStatement` with `await` `true`                             | P8         |
| `const a = 1; export { a };` and `export { c as d };`             | `ExportSpecifier` in a source-less `ExportNamedDeclaration`      | P9         |
| `import type { X }` next to `import { type N }`                   | `ImportDeclaration.importKind` or `ImportSpecifier.importKind`   | P9         |
| `g.call(u)`, `g.apply(u, [])`, `g.bind(u)`                        | `MemberExpression` with that property name                       | D5         |
| `null` in a type and in an expression                             | `TSNullKeyword`, and `Literal` with `raw` `"null"`               | D6         |
| An interface with `extends`, two interfaces with one name         | `TSInterfaceDeclaration`, `extends.length` is 1 or 0             | D8         |
| A JSX element in a `.tsx` file                                    | `JSXElement`                                                     | D9         |
| `"" + x`, `` `${o}` ``, `!!x`, `Array(3)`, `Object(1)`            | Ordinary `BinaryExpression`, `TemplateLiteral`, `CallExpression` | Rejected   |
| `{ readonly a?: number }`                                         | `TSPropertySignature` with `optional` `true`                     | Rejected   |

One probe also showed that an ambient `declare function f(): T;` has `declare`
`true`. Proposal P2 uses that flag to leave ambient declarations alone.

## Proposals

Each proposal extends an existing rule. Each diagnostic has a message and a
hint, as the existing rules do.

### P1. Extend `light-fp/declaration-forms`: refuse `using` and `await using`

Zig principle: no hidden destructors. A `using` declaration calls
`[Symbol.dispose]` when the block ends. No call is visible at that point.

Reported shape: a `VariableDeclaration` whose `kind` is `"using"` or
`"await using"`, in every position.

```ts
// Bad
export function total(open: () => Ledger): number {
  using ledger = open();
  return ledger.sum;
}

// Good: the adapter owns the resource and passes plain data
export function total(ledger: Ledger): number {
  return ledger.sum;
}
```

Layers: domain only, as for every restriction rule.

Overlap: none in the rules. The committed plan does not mention `using`. The
domain cannot define `[Symbol.dispose]`, because `Symbol` already reports. The
domain can still consume a disposable value from a port. This proposal closes
that side.

False-positive risk: none. The syntax is exact. A file that must use `using`
manages a resource, so the file is an adapter. The escape route is the adapter
layer.

Message: "A `using` declaration runs a disposer that no statement shows." Hint:
`Acquire and release the resource in an adapter, and pass the data to the
domain.`

Value against cost: one branch on an existing visitor. The README needs one
table row.

Size: small. Priority: high.

### P2. Extend `light-fp/function-forms`: refuse overload signatures

Zig principle: minimalist abstractions. Zig has no function overloading. Each
function has one explicit name and one signature.

Reported shapes:

1. A `TSDeclareFunction` whose `declare` is `false` and that has no ancestor
   `TSModuleDeclaration` with `declare` `true`. This shape is an overload
   signature.
2. The second and each later `TSCallSignatureDeclaration` in one `TSTypeLiteral`
   or one `TSInterfaceBody`.
3. The second and each later `TSMethodSignature` with `kind` `"method"` and the
   same non-computed key in one body.

```ts
// Bad
export function parse(input: string): Text;
export function parse(input: number): Count;
export function parse(input: unknown): unknown {
  return input;
}

// Good
export function parseText(input: string): Text {
  return { _tag: "Text", value: input };
}
export function parseCount(input: number): Count {
  return { _tag: "Count", value: input };
}
```

Layers: domain only.

Overlap: `function-forms` already visits `TSDeclareFunction`,
`TSCallSignatureDeclaration`, and `TSMethodSignature` for parameter checks
(`src/rules/function_forms.ts:114-118`). The plan does not cover overloads.

False-positive risk: low. An ambient `declare function` keeps `declare` `true`
and does not report. A type that describes an overloaded third-party function
reports. That type belongs to an adapter, or the line takes a suppression with a
reason.

Message: `An overload gives one function name several signatures.` Hint:
`Give
each signature its own function name, or accept one union parameter.`

Value against cost: an overload implementation is checked loosely by TypeScript,
so the signatures can lie. The shapes are exact. Shape 1 alone is small. Shapes
2 and 3 need a sibling scan.

Size: small for shape 1, medium for all three. Priority: high for shape 1,
medium for shapes 2 and 3.

### P3. Extend `light-fp/no-oo`: refuse conversion hook fields

Zig principle: no operator overloading. JavaScript calls these fields without a
visible call. `+`, `<`, and template literals call `valueOf` and `toString`.
`JSON.stringify` calls `toJSON`. `await` calls `then`.

Reported shapes, when the key is the non-computed `Identifier` or string
`Literal` `valueOf`, `toString`, `toJSON`, or `then`:

1. A `Property` whose parent is an `ObjectExpression`.
2. A `TSPropertySignature` or a `TSMethodSignature` in a `TSTypeLiteral` or a
   non-ambient `TSInterfaceBody`.

```ts
// Bad: `price + 1` and `${price}` now call hidden functions
export function money(cents: number): Money {
  return { cents: cents, valueOf: (): number => cents };
}

// Good: the conversion has a name at the call site
export function money(cents: number): Money {
  return { cents: cents };
}
export function toCents(money: Money): number {
  return money.cents;
}
```

Layers: domain and prelude, as for the rest of `no-oo` (decision Q2). A `then`
field on a prelude type such as `Result` would make `await` call it.

Overlap: `no-oo` reports accessors for the same reason
(`src/rules/no_oo.ts:84-91`). `record-forms` already reports computed keys, so
the `Symbol.toPrimitive` spelling is closed. The plan does not cover these
names.

False-positive risk: `then` is the main risk. A domain record can pair `when`
with `then`. A port can expose a `toString` formatter. The escape route is a
rename, such as `thenBranch` or `format`. The count of these four keys in the
domain and prelude files of `metadoor` is zero. See "Measurement in `metadoor`".

Message: "A `valueOf` field makes an operator call a hidden function." The
message names the matched field. Hint:
`Give the conversion its own function
name, and call it where the value is converted.`

Value against cost: this is the only definition-side check for operator
overloading that needs no types. The check is a four-name list.

Size: small. Priority: high.

### P4. Extend `light-fp/no-oo` and `light-fp/record-forms`: refuse prototype and accessor installation

Zig principle: minimalist abstractions and no operator overloading. The rules
refuse classes and object-literal accessors. Three other spellings give the same
inheritance and the same hidden accessors.

Reported shapes:

1. In `no-oo`: a `TSMethodSignature` with `kind` `"get"` or `"set"` outside an
   ambient declaration.
2. In `no-oo`: a `Property` in an `ObjectExpression` whose non-computed key is
   the `Identifier` or string `Literal` `__proto__`.
3. In `record-forms`: add `create`, `setPrototypeOf`, `defineProperty`, and
   `defineProperties` to the `OBJECT_MEMBERS` list
   (`src/rules/record_forms.ts:6`).

```ts
// Bad: three ways to get inheritance or an accessor without `class`
export function derive(base: Shape): Shape {
  const child: Shape = Object.create(base);
  return Object.defineProperty(child, "area", { get: (): number => 1 });
}

// Good
export function derive(base: Shape): Shape {
  return { ...base, area: 1 };
}
```

Layers: shapes 1 and 2 follow `no-oo`, so they apply to domain and prelude.
Shape 3 follows `record-forms`, so it applies to domain only.

Overlap: `no-oo` reports object-literal accessors, and `record-forms` reports
`Object.assign`, `Object.freeze`, and `Object.isFrozen`. The `get` inside the
descriptor in the bad example is a plain field, so `no-oo` does not see it. The
plan does not cover these shapes.

False-positive risk: low. `Object.create(null)` for a dictionary reports. The
replacement is `{}` or `Object.fromEntries`. A type that describes a host object
with accessors reports. That type belongs to an adapter.

Messages: "An accessor signature hides computation behind what looks like a
field." "A `__proto__` field gives the record a hidden parent." "`Object.create`
builds a record with a hidden parent." The last message names the matched
member. Hint for each:
`Build a plain record with explicit
fields, and expose behavior as functions.`

Value against cost: the three shapes close bypasses of rules that already exist.
Shape 3 is a list change.

Size: small. Priority: high.

### P5. Extend `light-fp/no-ambient-effects`: report `import.meta`

Zig principle: no hidden allocations, in its capability form. A function that
needs an input receives it as a parameter. `import.meta` reads the module URL,
the main-module flag, and host extensions without a parameter.

Reported shape: a `MetaProperty` whose `meta.name` is `"import"`. `new.target`
has the same node type and stays unreported.

```ts
// Bad: the result depends on where the file is installed
export function templatePath(): string {
  return import.meta.dirname + "/template.html";
}

// Good
export function templatePath(root: string): string {
  return root + "/template.html";
}
```

Layers: domain and prelude, as for the rest of `no-ambient-effects`.

Overlap: the README states that `ambient-names` leaves `import.meta` allowed
(README lines 607-609). No other rule reports it. I verified that with a probe
in both layers. Plan unit U3 changed how ambient names resolve in lexical scope.
U3 landed in commit `a7a6198` and does not add `import.meta`.

False-positive risk: low. An `import.meta.main` guard belongs in `main.ts`,
which is an adapter by its basename. A domain test fixture that reads
`import.meta.url` is a test file, which is an adapter.

Message: "`import.meta` reads the host environment without a parameter." Hint:
`Read it in an adapter, and pass the value to the domain as a parameter.`

Value against cost: this is the last ambient input that needs no global name.
The check is one visitor with no binding analysis.

Size: small. Priority: high.

### P6. Extend `light-fp/no-throw`: report `Promise.reject` and promise `catch` chains

Zig principle: no hidden exceptions. `Promise.reject(e)` is a `throw` that the
next `await` raises. `.catch(f)` and `.finally(f)` are `try` blocks written as
method calls. `no-throw` reports neither spelling.

Reported shapes:

1. A `MemberExpression` whose object is the unbound identifier `Promise` and
   whose member name is `reject`. The existing `memberName` helper
   (`src/ast.ts:44`) also matches `Promise["reject"]`.
2. A `CallExpression` whose callee is a `MemberExpression` with the member name
   `finally`.
3. A `CallExpression` whose callee is a `MemberExpression` with the member name
   `catch`, when a later member call continues that `.catch` call. The rule
   reports `p.catch(f).then(g)`. The rule allows the last link of a chain, as in
   `p.then(g).catch(f)`. Zig writes `foo() catch |e| ...` at the call site in
   the same way (decision D4).

```ts
// Bad: a catch in the middle of the chain hides the failure from later links
export function load(port: Port, id: Id): Promise<User> {
  if (id.length === 0) return Promise.reject({ _tag: "EmptyId" });
  return port.read(id).catch((): User => guest).then(normalize);
}

// Good: one catch as the last link turns the rejection into a value
export function loadOrGuest(port: Port, id: Id): Promise<User> {
  return port.read(id).then(normalize).catch((): User => guest);
}

// Good: failure is a value in the resolved type
export async function load(
  port: Port,
  id: Id,
): Promise<Result<LoadError, User>> {
  if (id.length === 0) return err({ _tag: "EmptyId" });
  return await port.read(id);
}
```

Layers: domain only, as for `no-throw`. The prelude stays free to write a
`fromPromise` helper with `.catch`.

Overlap: `no-throw` reports `throw` and `try`. `operator-forms` reports
`new Promise(...)`. The plan does not cover promise rejection.

False-positive risk: shapes 2 and 3 match by method name without types. A domain
object with its own `finally` method, or a continued `catch` method, reports.
Both names are reserved words, so such a method is unusual. The escape route is
a suppression with a reason.

Messages: "`Promise.reject` is a throw that the next await raises." Hint:
`Resolve with an err value, and put the failure in the return type.` "A
`.finally` call is cleanup that runs out of sight." Hint:
`Do the cleanup in an adapter.` "A `.catch` in the middle of a chain is a try
block that later links do not see." Hint:
`Move the catch to the last link, or convert the rejection to a Result in the prelude.`

Value against cost: without this extension an `async` domain function can raise
and catch errors while `no-throw` stays silent. Shape 1 is exact.

Size: small. Priority: high.

### P7. Extend `light-fp/ambient-names`: refuse reflective member names

Zig principle: no macros and no inheritance. `ambient-names` refuses `eval` and
`Function` by name. `fn.constructor` returns `Function` without that name, so
`fn.constructor("return 1")` compiles text at run time. `X.prototype.m = f`
changes the behavior of every value of a built-in type.

Reported shape: a `MemberExpression` whose member name is `constructor`,
`prototype`, or `__proto__`. The `memberName` helper covers the computed string
spelling. A dynamic key such as `g[name]` stays invisible, as README line 850
already states.

```ts
// Bad
export function patch(): undefined {
  String.prototype.shout = (): string => "X";
  return undefined;
}

// Good
export function shout(text: string): string {
  return text.toUpperCase() + "!";
}
```

Layers: domain only.

Overlap: this extension closes a bypass of the `eval` and `Function` row in the
`ambient-names` table (README line 600). The plan does not cover it.

False-positive risk: a domain record can have a real field named `prototype` or
`constructor`. A design tool or a motor-sport domain can use those words. The
escape route is a rename or a suppression with a reason. A count of
`.constructor` and `.prototype` reads in adopter domain code needs to be
measured.

Message: "`.constructor` reaches the function constructor or a prototype." The
message names the matched member. Hint:
`Discriminate with a tag field, and
write behavior as a named function.`

Value against cost: one bypass of the macro ban and one route to global
monkey-patching close. The cost is three reserved field names.

Size: small. Priority: medium.

### P8. Extend `light-fp/statement-forms`: refuse `for await...of`

Zig principle: one looping construct and no hidden control flow. `for await`
calls `[Symbol.asyncIterator]`, awaits each `next`, and calls `return` on an
early exit. The statement shows none of those calls.

Reported shape: a `ForOfStatement` whose `await` is `true`.

```ts
// Bad
export async function sum(rows: AsyncIterable<Row>): Promise<number> {
  let total = 0;
  for await (const row of rows) {
    total = total + row.amount;
  }
  return total;
}

// Good: the adapter collects the stream, and the domain reads an array
export function sum(rows: readonly Row[]): number {
  let total = 0;
  for (const row of rows) {
    total = total + row.amount;
  }
  return total;
}
```

Layers: domain only.

Overlap: `declaration-forms` refuses a destructuring pattern in a
`for await...of` head (README lines 432-434). A plain `const x` head passes. The
domain cannot define an async iterable, because generators and `Symbol` report.
This proposal closes the consuming side.

False-positive risk: a domain that folds a large stream cannot hold it as an
array. That code moves to an adapter that calls a pure step function for each
item. Decision D3 covers this trade.

Message: "`for await` awaits a hidden iterator call on every pass." Hint:
`Collect the items in an adapter, or pass each item to a pure step function.`

Value against cost: the domain keeps exactly one loop form. The check is one
property test on a node that the rule already handles.

Size: small. Priority: medium.

### P9. Extend `light-fp/module-forms`: one spelling for exports and type imports

Zig principle: only one way of doing things.

Reported shapes:

1. An `ExportSpecifier` in an `ExportNamedDeclaration` with no `source` and no
   `declaration`, when the local name is not an import. The existing visitor
   already reports the imported case (`src/rules/module_forms.ts:84-112`).
2. An `ImportSpecifier` whose `importKind` is `"type"`, as in
   `import { type N }`.

```ts
// Bad
const limit = 10;
export { limit as max };
import { type User } from "./user.ts";

// Good
export const max = 10;
import type { User } from "./user.ts";
```

Layers: domain only.

Overlap: the plan states that the existing lint policy governs the spelling of
type imports (plan section "Scope Boundaries"). The probe shows that both
spellings pass today, so no policy picks one. Shape 2 needs confirmation that it
does not conflict with that plan sentence.

False-positive risk: an import that mixes a value and a type from one module
needs two import lines after this change. That cost is cosmetic. No semantic
escape route is needed.

Messages: `An export list separates a name from its declaration.` Hint:
`Write
export on the declaration.` "An inline `type` marker is a second spelling
of a type import." Hint: "Write `import type { Name }`."

Value against cost: low value, low cost. The shapes are exact, and a reader
finds each export at its declaration.

Size: small. Priority: low.

## Deferred ideas

These ideas have a concrete syntactic detection. Each one needs a decision or a
measurement before it becomes a proposal.

`Function.prototype` call helpers (D5). `g.apply(undefined, args)` is a second
spelling of the call-site spread that `function-forms` refuses. `g.call` and
`g.bind` set `this`. The detection is a member call named `call`, `apply`, or
`bind`. A domain commonly names a function `apply`, for example
`reducer.apply(event)`. The count in `metadoor` is three, and all three are one
idiom. See "Measurement in `metadoor`".

`null` (D6). Zig has one spelling for absence. TypeScript has `null` and
`undefined`. The detection is `TSNullKeyword`, and `Literal` with `raw`
`"null"`. The committed plan keeps raw `null` available at wire boundaries (plan
section "Scope Boundaries"). The README lists `null` handling as a restriction
that needs types (README line 851). A ban is small in code. The migration cost
in adopter code needs to be measured.

Interface `extends` and interface merging (D8). An interface with `extends` is
inheritance between port types. Two interfaces with one name merge without a
visible link. The detection is `TSInterfaceDeclaration` with a non-empty
`extends`, or a repeated name in one file. `prefer-type-for-data` already
reports `extends` on data interfaces. Port interfaces stay legal on purpose
(README lines 360-362).

JSX (D9). A JSX element calls a factory function that the compiler config
selects. The detection is `JSXElement` and `JSXFragment`. `module-forms` names
`.tsx` as a legal domain extension (README line 397). A ban reverses that choice
for view code.

## Rejected

Implicit coercion at the use site. `` `${value}` ``, `"" + x`, `a < b`, and
`if (x)` call hidden conversions only for some operand types. A syntactic rule
cannot tell a string from a record. The README already lists operand types as a
limit (README lines 848-851). The idiom `"" + x` alone is too small a subset to
document.

Bare constructor calls, `Array(3)` and `Object(1)`. Both passed the probe. Each
is a second spelling of `new`. `Array`, `String`, `Number`, and `Boolean` are
also the explicit conversion functions, so a name-based check splits one
allowlist into two. The gain does not pay for that documentation.

Optional properties, `{ readonly a?: number }`. `function-forms` refuses
optional parameters. An optional property is common in valid data types, and
plan requirement R4 adds `exactOptionalPropertyTypes` through the compiler. The
compiler check is the better tool.

Optional member calls, `a?.b()`. The call can be skipped without an `if`. The
README records this as a deliberate allowance (README lines 545-548). I do not
reopen it.

Implicit `undefined` at the end of a function. Plan requirement R4 adds
`noImplicitReturns` through the compiler.

An exception from an awaited port call. Zig marks each failing call with `try`.
TypeScript has no marker, and the linter has no types. Plan requirement R7
converts host failures to `Result` in the adapter.

Memory allocation. JavaScript allocates on every literal and has no allocator
parameter. The capability analog is the useful part, and the rules cover it.

The build system. A lint plugin cannot see project files, and Deno already has
one task runner.

A formatting lint rule. `deno fmt --check` already gives one style. A lint rule
that repeats it adds a second source of truth. Decision D7 covers the README.

Numeric literal spellings, quote styles, and arrow body styles. Each has two
spellings, but none hides work. `deno fmt` settles quotes.

## Order of work

If the user approves, each proposal is one isolated unit with its own tests and
its own README table row. P1, P4 shape 3, P5, and P8 touch one branch each. P2,
P3, P6, and P7 each need a positive and a negative fixture per shape. No
proposal depends on another. P5 touches the file that plan unit U3 rewrote. U3
landed in commit `a7a6198`, so P5 has no ordering constraint.

Each new diagnostic can break adopter code that passes today. The count of new
findings in `examples/` and in one adopter repository needs to be measured
before release. The existing ratchet (`src/ratchet.ts`) lets an adopter take the
new checks without a single large migration.

## Decisions

The user chose the recommended option, A, for D1 to D9, with one change to D4.
The change allows a `.catch` that is the last link of a chain. P6 shape 3
records that rule.

The user wrote "allow top level catch". The user did not answer which meaning of
"top level" applies. This document uses the last-link meaning. The two other
meanings were "module scope only" and "a statement directly in a function body".

D1-A adopts P1 to P6. D3-A refuses `for await...of`, and only P8 does that. The
adopted scope is therefore P1 to P6 and P8. P7 and P9 are not adopted.

Two later answers complete the scope. Q1-A: `metadoor` is the reference
repository for false-positive counts. Q2-B: P3 extends `no-oo`, so it applies in
the domain and in the prelude.

D1. Scope of adoption. Option A: adopt the six high-priority extensions, P1 to
P6. Recommended. Option B: adopt all nine, P1 to P9. Option C: adopt only the
exact-syntax set with no name matching: P1, P2 shape 1, P4, and P5.

D2. Field names in P3. Option A: refuse `valueOf`, `toString`, `toJSON`, and
`then`. Recommended, after the key count is measured. Option B: refuse the first
three, and leave `then` legal.

D3. `for await...of` in P8. Option A: refuse it in the domain. Recommended.
Option B: keep it legal, and document it as the one async loop form.

D4. Promise chain methods in P6. Option A: report `Promise.reject`,
`.catch(...)`, and `.finally(...)`. Recommended. Option B: report those three
and `.then(...)`, so `await` is the one spelling. Option C: report only
`Promise.reject`, which needs no name matching.

D5. `call`, `apply`, and `bind`. Option A: defer until the count of `.apply(`
calls is measured. Recommended. Option B: add the three names to P7 now. Option
C: reject.

D6. `null`. Option A: defer, and keep the plan's wire-boundary allowance.
Recommended. Option B: refuse `null` in the domain, and change the plan's scope
boundary. Option C: reject.

D7. Formatting. Option A: add `deno fmt --check` as a documented fourth command
in the README gate table, with no rule. Recommended. Option B: change nothing.

D8. Interface `extends` and merging. Option A: defer. Recommended. Option B:
extend `prefer-type-for-data` to report `extends` on each non-ambient interface.

D9. JSX in domain files. Option A: leave JSX legal. Recommended. Option B:
refuse `JSXElement` and `JSXFragment` in the domain.

## Measurement in `metadoor`

On 2026-12-13, I counted the P3 and D5 shapes in `../metadoor` at commit
`6a7a32075` (version 0.19.4). A scratch lint plugin applied this plugin's
`layerOf` to all 1625 tracked `.ts` and `.tsx` files. The layers were 431
domain, 1 prelude, and 1193 adapter files.

P3 has zero matches in domain and prelude files. The scratch plugin checked
object literal properties, type members, and class members. A control file
produced all 5 expected reports and skipped a destructured `then`. A text search
found the four keys only in test files, which are in the adapter layer.

One test, `packages/core/test/e2e/codegen/generated_app_defects_test.ts`, uses
`valueOf` and `toString` as schema field names. A user schema can therefore put
such a key into code that `metadoor` generates. This count does not include
generated application code.

D5 has three matches, and each one is `Object.prototype.hasOwnProperty.call`.
The files are `packages/core/src/standalone/emitted/authorization_runtime.ts`,
`packages/dfos/src/json_schema.ts`, and
`packages/semir/src/document/walk-types.ts`. No domain file calls `apply` or
`bind`. `Object.hasOwn(value, key)` is the standard replacement. `Object` is in
the `ambient-names` closed set (`src/rules/ambient_names.ts:7-22`).

The D2-A condition is met: P3 refuses all four keys, `then` included. After the
count, the user chose to adopt D5: `function-forms` refuses member calls named
`call`, `apply`, and `bind` in the domain.

`metadoor` loads this plugin from `../light-fp-lint/src/mod.ts` with no version
pin. Each rule change here therefore changes its lint result at once.

## Next action

The implementation plan is
`docs/plans/2026-12-13-zig-explicitness-rules-plan.md`. The scope is P1 to P6,
P8, and D5, with P3 in `no-oo`.
