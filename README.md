# @srdjan/light-fp-lint

[![Version](https://img.shields.io/badge/version-0.18.0-blue)](deno.json)
[![JSR](https://img.shields.io/badge/jsr-@srdjan%2Flight--fp--lint-black?logo=deno)](https://jsr.io/@srdjan/light-fp-lint)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A Deno lint plugin for Light Functional Programming in TypeScript: module-scope
purity checks, explicit error-as-value conventions, readonly data declarations,
a hexagonal boundary between domain and adapters, and one spelling for each
construct, taken from the zts-model-1 TypeScript profile.

## Contents

- [What the gate guarantees](#what-the-gate-guarantees)
- [Quick start](#quick-start)
- [Project checks](#project-checks)
- [Local pre-commit hook](#local-pre-commit-hook)
- [Agent integration](#agent-integration)
- [Project facts](#project-facts)
- [Layers](#layers)
- [Rules](#rules)
- [Restriction rules](#restriction-rules)
- [Suppressing a rule](#suppressing-a-rule)
- [Adopting on an existing codebase](#adopting-on-an-existing-codebase)
- [Limits](#limits)
- [Development](#development)

## What the gate guarantees

For a file in the domain layer that reaches the plugin without a suppression,
the rules enforce this syntactic contract:

- module scope contains no mutable declaration, control flow, top-level await,
  bare expression statement, tagged template, or call, except a call that builds
  a constant with a synchronous function of the same file. A function cannot
  write `binding.member = value` on a module binding, or update or `delete` that
  member.
- imports do not name a recognised adapter segment, and direct uses of the
  plugin's ambient-effect vocabulary are reported.
- explicit `throw`, `try`, `Promise.reject`, `.finally`, a continued `.catch`,
  and discarded values are reported.
- data declarations, explicit exported function signatures, and annotated module
  constants use readonly data syntax.
- `as` expressions are limited to `as const` and the same-file brand exception.
  Angle-bracket casts, non-null assertions, and `any` report.
- The [restriction rules](#restriction-rules) limit syntax and global names.

Use the four checks together.

| Command            | Checks                                             |
| ------------------ | -------------------------------------------------- |
| `deno lint`        | The syntax and local bindings that the rules cover |
| `deno check`       | Assignability, return types, and `never` witnesses |
| `deno test`        | Behavior through the project tests                 |
| `deno fmt --check` | One layout for every file, with no style rule      |

## Quick start

The plugin supports only the latest stable Deno. Add the published JSR package
to `deno.json`:

```jsonc
{
  "lint": {
    "plugins": ["jsr:@srdjan/light-fp-lint@^0.18.0"]
  }
}
```

### Verify activation

Create `light_fp_probe.ts` in a domain directory that your lint configuration
includes:

```ts
// @light-fp domain
export const now = Date.now();
```

Run `deno lint` from the repository root and find `light-fp/no-ambient-effects`
and `light-fp/pure-module` on the probe file. These diagnostics confirm that
both rules ran on that path. Replace `Date.now()` with `0` and check that the
findings for the probe disappear. Then remove the probe file.

If an expected diagnostic is missing, check the file path and whether your
configuration enables that rule. Use a named file. On Deno 2.9.9, linting the
same source from stdin did not report the plugin diagnostics.

### Repository development

When you develop this repository, load the plugin from its local source path:

```jsonc
{
  "lint": {
    "plugins": ["./src/mod.ts"]
  }
}
```

Run `deno lint`. Every file is treated as domain unless its header, test suffix,
or path says otherwise, so expect diagnostics on entry points and scripts on the
first run. Mark those as adapters:

```ts
// @light-fp adapter
```

Write a prelude module holding `Result` and the helpers that need to catch:

```ts
// @light-fp prelude
export type Result<E, A> =
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "Err"; readonly error: E };

export const ok = <E, A>(value: A): Result<E, A> => ({ _tag: "Ok", value });
export const err = <E, A>(error: E): Result<E, A> => ({ _tag: "Err", error });

export const handleThrow = async <E, A>(
  run: () => Promise<A>,
  onError: (cause: unknown) => E,
): Promise<Result<E, A>> => {
  try {
    return ok(await run());
  } catch (cause) {
    return err(onError(cause));
  }
};
```

`handleThrow` is the example boundary. A throwing call goes in, a `Result` comes
out, and unsuppressed domain modules do not catch exceptions themselves.

See `examples/src/` for worked before-and-after pairs covering authentication,
validation, HTTP orchestration, persistence, and effect composition. Run
`deno task examples:lint` to see the diagnostics on the `.bad.ts` files; every
`.good.ts` file is clean, and a test enforces that.

## Project checks

Use the compiler options in `examples/deno.json` in a trial project. These
options catch unchecked index reads, explicit `undefined` on a property that
excludes it, and omitted return paths. They also refuse `enum`, `namespace`, and
parameter properties in every layer, a type import without `type`, and a dotted
read of an index signature. Run the type check over the same positive example
files as lint. A `never` assignment after an exhaustive `switch` also makes the
compiler reject a newly unhandled variant.

```jsonc
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitReturns": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "noPropertyAccessFromIndexSignature": true
  }
}
```

This repository runs the following checks with an explicit config for each
scope. The example inventory records intentional violations separately.

| Task                            | Scope and check                                                                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `deno task check:coverage`      | Classify source and example files. Reject blanket Light FP ignores. Run CLI lint on the positive example inventory.               |
| `deno task check:strict`        | Type-check the same positive example files with `examples/deno.json`.                                                             |
| `deno task check:project-graph` | Run coverage, then check example runtime imports. Report edges from domain or prelude modules to adapters or unapproved packages. |

The checkout pre-commit hook runs full staged CI, including coverage and the
strict example profile. The installed Git hook and Codex Stop hook run lint. Run
the graph task explicitly when changing dependency boundaries.

Run `deno task report:effects <project> <source>...` in this repository to
report effect reach. The report shows where a `domain` or `prelude` file refers
to an effect in an adapter. It also shows direct effects. It does not report an
effect that runs on import. It lists what it cannot judge or resolve. A finding
does not fail the task.

The repository example in `examples/src/domain/managed_effect.good.ts` shows how
to use these checks together. `parseSignup` validates `unknown` input and copies
the caller's roles. A signup can be ready to store or stored with an ID.
`planSignup` returns a readonly insert command for a ready signup and `None` for
a stored one. The adapter in `examples/src/adapters/managed_effect.ts` executes
the insert and converts a driver rejection to a tagged `Result`. Run
`deno test -A tests/example_behavior_test.ts` to check the transition and the
adapter separately.

## Project facts

A lint rule sees one file. For a rule about the imports of a whole project, use
the export `@srdjan/light-fp-lint/project`. `readProject` returns the layer of
each source file and the resolved target of each import. A rule is a plain
function over these facts:

```ts
import { readProject } from "jsr:@srdjan/light-fp-lint/project";

Deno.test("the engine imports only the engine", async () => {
  const project = await readProject({
    root: new URL("../", import.meta.url),
    sources: ["src/"],
  });
  if (project._tag === "Err") throw new Error(project.error);
  const broken = project.value.edges.filter(({ from, to }) =>
    from.startsWith("src/engine/") &&
    !(to._tag === "File" && to.path.startsWith("src/engine/"))
  );
  if (broken.length > 0) throw new Error(JSON.stringify(broken, null, 2));
});
```

Run it with `deno test --allow-read --allow-write --allow-run=deno`. It works
only inside `deno test`, because it uses `Deno.lint.runPlugin`. The write
permission is for one temporary file, and `deno info` resolves the imports with
the frozen lock file of the project.

Each edge has `from`, `specifier`, `kind`, `dynamic`, and `to`.

| `to`         | Meaning                                                                          |
| ------------ | -------------------------------------------------------------------------------- |
| `File`       | The real path relative to the root. An alias or a symbolic link cannot hide it.  |
| `Package`    | The resolved name without a version, such as `npm:ts-pattern` or `node:fs`.      |
| `Unresolved` | A missing file or an unknown name. A rule must refuse it or accept it by choice. |
| `Computed`   | An `import()` whose argument is not a constant text.                             |

| `kind`        | Meaning                                                                     |
| ------------- | --------------------------------------------------------------------------- |
| `value`       | The import loads the module.                                                |
| `type`        | `import type`, `export type`, or `import("x").T`.                           |
| `inline-type` | Each specifier has a `type` keyword. `verbatimModuleSyntax` still loads it. |
| `data`        | The import has an attribute, such as `with { type: "json" }`.               |

A rule names a package by its resolved name and not by its alias in `deno.json`.
The result is an `Err` when a source entry matches no file, or when a file does
not parse. A mistake in `sources` can therefore not pass as a clean project.

The edges do not show `new Worker(new URL(...))`, `import.meta.resolve(...)`,
`require(...)`, `/// <reference>`, and `@ts-types`. For a policy on layers, see
`tools/project_graph_test.ts` in the repository.

## Layers

Deno's lint configuration cannot pass options to a plugin. `lint.plugins`
accepts strings only, and `RuleContext` has no `options` field. Layer resolution
therefore uses the source header and filename, plus `Deno.cwd()` only to strip
the launch directory from absolute paths.

A file's layer is resolved in this order:

1. **Header pragma.** Before the first statement, the first comment whose body
   starts with `@light-fp` and a token. `domain`, `adapter`, and `prelude` are
   valid. Any other or miscased token is reported, and the file stays in the
   strict layer.
2. **Test files.** A stem ending `_test`, `.test`, `_bench`, or `.bench` is an
   adapter when its extension is `ts`, `tsx`, `mts`, `cts`, `js`, `jsx`, `mjs`,
   or `cjs`.
3. **Path.** A directory segment or module basename named `adapters`, `adapter`,
   `infra`, `scripts`, or `bin`, or a module basename named `main`, is an
   adapter. This applies to every supported TypeScript and JavaScript extension.
4. **Everything else is domain.**

Step 4 fails closed on purpose. A gate that failed open would disappear the
moment someone renamed `src/domain/` to `src/core/`, and nothing would say so.
Failing closed makes the mistake loud, and correcting it costs one line.

It also makes every explicit adapter pragma visible:

```console
$ grep -rn "@light-fp adapter" src/
```

That command does not list test files, path-inferred adapters, or `lint.exclude`
entries, which need separate review.

| Layer     | Rules applied                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------ |
| `domain`  | all of them                                                                                            |
| `adapter` | `no-hidden-rejection`, `require-ignore-reason`, `no-empty-statement`, and the `this` checks of `no-oo` |
| `prelude` | all except `no-throw`, `no-unsafe-cast`, and the restriction rules                                     |

The prelude is intended for the small module defining `Result` and the helpers
that legitimately need `try/catch` or a brand-creating cast.

## Rules

### `light-fp/layer-boundary`

Domain code names no adapter, in any import form: plain imports, re-exports,
`export *`, dynamic `import()`, and side-effect-only imports. Matching is on
path segments and module basenames, so `../adapters/http.ts`, `../adapters.ts`,
and `../main.ts?worker` all count, while an npm package called
`my-adapters-helper` does not.

```ts
import { fetchUser } from "../adapters/http.ts"; // reported
import type { HttpPort } from "../ports/http.ts"; // fine
```

### `light-fp/pure-module`

Importing a domain module runs nothing. Reports module-level `let` and `var`,
top-level `await` and control flow, and calls, construction, or tagged templates
that execute at module scope, including inside exported initializers. Inside a
function body, `let` is fine. `operator-forms` refuses `new` in every position.

An initializer can call a synchronous function that the same file declares, for
example to build a lookup table. A call of an imported function stays reported,
also inside the arguments of that call. Each initializer gives one report, on
its outermost call.

```ts
export const cache = new Map(); // reported: construction runs on import
main(); // reported
const buildTable = (codes: readonly string[]): readonly Row[] =>
  codes.map((code, rank) => ({ code: code, rank: rank }));
export const TABLE = buildTable(["a", "b"]); // fine
export function emptyCache(): Cache {
  return { entries: [] };
} // fine
```

The rule also reports a write to module state. It reports an assignment, an
update, or a `delete` in a function on a member of a module declaration or of an
import. A parameter, a local binding, and a name that shadows the module name
stay allowed.

```ts
const hits = { count: 0 };
export function record(): void {
  hits.count += 1; // reported
}
```

### `light-fp/no-ambient-effects`

Reports a closed set of unshadowed ambient names. Object member access and
capture through a variable, assignment, default export, or source-less named
export cover `Deno`, `process`, `window`, `document`, `navigator`,
`localStorage`, `sessionStorage`, `globalThis`, and `console`. Direct calls and
the same capture positions cover `Date`, `fetch`, `alert`, `confirm`, `prompt`,
`setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `queueMicrotask`,
`requestAnimationFrame`, `addEventListener`, and `removeEventListener`.

The member list covers `Date.now`, `Math.random`, `performance.now`,
`crypto.randomUUID`, and `crypto.getRandomValues`, including computed string
access such as `Date["now"]`. An object pattern such as
`const { max, random } = Math` reports only the members of this list. A rest
element or a computed key can take any member, so it reports the object.
Constructors cover zero-argument `new Date()`, `new WebSocket`, `new Worker`,
`new XMLHttpRequest`, `new EventSource`, and `new BroadcastChannel`.

The rule also reports `import.meta`. It reads the module location, the
entry-point flag, and host extensions without a parameter. `new.target` stays
allowed.

A local value binding or value import can shadow an ambient name within its
scope. A sibling declaration or type-only import leaves the ambient read
visible.

The rule does not report `new Date(ms)`, `Math.max`, `JSON.parse`,
`structuredClone`, or `new Map`. In domain files, `operator-forms` reports each
`new`, and `ambient-names` reports `JSON.parse` and `structuredClone`.

The rule also reports an import that binds a value from a host module of Node. A
host module is `node:` and one of these names: `child_process`, `cluster`,
`dgram`, `dns`, `fs`, `http`, `http2`, `https`, `inspector`, `net`, `os`,
`process`, `readline`, `sqlite`, `timers`, `tls`, `vm`, and `worker_threads`. A
subpath such as `node:fs/promises` also counts. `import type` and a declaration
with only `type` specifiers stay allowed.

The rule does not report other `node:` modules, including `node:crypto`. This is
a limit: some of their functions are not pure, such as `randomUUID`.

```ts
const ambientStamp = Date.now(); // reported
const injectedStamp = ports.clock.now(); // fine
import { env } from "node:process"; // reported
import type { ProcessEnv } from "node:process"; // fine
```

### `light-fp/no-throw`

Reports `throw` and `try` alike, pushing explicit domain failure toward returned
values that `deno check` can propagate. The rule has no type or cross-file
information, so it cannot prove that an imported call will not throw. Domain
failure is a tagged record, not an `Error`: `operator-forms` refuses `new`, and
`ambient-names` refuses the global `Error`.

The rule also reports the promise spellings of `throw` and `try`:
`Promise.reject`, each `.finally` call, and a `.catch` call that a later link
continues. A `.catch` as the last link of a chain stays allowed, because the
rejection becomes a value at that point.

```ts
if (!valid) throw new Error("invalid"); // reported
if (!valid) return err({ _tag: "Invalid", reason: reason }); // fine
return port.read(id).catch(toGuest).then(normalize); // reported
return port.read(id).then(normalize).catch(toGuest); // fine
```

### `light-fp/no-hidden-rejection`

A function that declares `Promise<Result<...>>` promises its caller a value for
each failure. The rule reports an `await` or a `for await` of `Deno`, `fetch`,
or `crypto` in such a function, in every layer, because the call can reject and
the caller then never sees the failure. An `await` in a `try` with a `catch` is
fine, and so is a chain with a `.catch` or a two-argument `.then`.

```ts
// @light-fp adapter
export const readNote = async (
  path: string,
): Promise<Result<"unreadable", string>> => ok(await Deno.readTextFile(path)); // reported

export const loadNote = (
  path: string,
): Promise<Result<"unreadable", string>> =>
  handleThrow(() => Deno.readTextFile(path), () => "unreadable"); // fine
```

### `light-fp/no-discarded-values`

Every expression statement inside a function must be a state transition such as
an assignment, update, or generator `yield`, or a direct call to a same-file
helper whose return contract is proven unit: exactly `undefined`, or an explicit
`void` whose own body never returns a value. A direct `await` of a same-file
async helper declared `Promise<undefined>`, or `Promise<void>` with no valued
return, and a direct call of a parameter typed `(...) => undefined`, qualify
under the same rules. Values produced by other calls, construction, logical and
conditional expressions, optional chains, sequences, and tagged templates cannot
be silently discarded. This is the unhandled-`Result` check. Asking "is this a
`Result`?" needs type information the linter does not have; asking "is a value
being thrown away?" does not. It catches ignored `Result` values, floating
promises, and fire-and-forget effects at once.

```ts
validateUser(input); // reported
void save(x); // reported: an explicit discard is still a discard
const checked = validateUser(input); // fine
```

Assignments, updates, generator `yield`, directive prologues, and a required
`super()` call are transitions and are not reported. The unit-helper allowance
is deliberately narrow: the helper is a concrete synchronous function declared
directly in an actual function body or at module level (also through `export`);
apart from its declaration identifier, every same-named occurrence in the file
is one of its direct calls, so a helper that escapes as a value or through an
export specifier stays reported. An explicit `void` qualifies only when the
helper's own body contains no valued `return`, so a forwarded `Result` or
`Promise` through `void` stays reported. An async helper qualifies only when
every same-named occurrence is a direct `await` of its call, so a call that
nobody awaits stays reported; an async arrow `const` and a helper without a
`Promise<undefined>` or `Promise<void>` annotation also stay reported. A
parameter qualifies when its annotation is an inline function type that returns
exactly `undefined`, it is not optional, and every other same-named occurrence
in the file is a direct call inside its function, so `=> void`, `=> unknown`,
`cb?.()`, a reassignment, or a name that another scope reuses stays reported; an
alias of a function type is not resolved. `eval` or `with` disables the
allowance for the file. Aliases of `undefined`, wrappers, member calls, and
native mutation such as `values.push(x)` remain reported. A unit return contract
says only that no meaningful result was discarded; the helper can still mutate
borrowed input, so the rule does not call it pure or locally owned.

### `light-fp/readonly-data`

Reports mutable properties, index signatures, arrays, tuples, `Map`, `Set`, and
`Record` in data positions. It checks type aliases and non-ambient interfaces at
any nesting depth, including generic arguments and members of a discriminated
union. In domain files, it also checks explicit parameter and return data
annotations on exported functions and function-valued bindings. In domain files,
it also checks the annotation of each module-level `const`, exported or not. The
rule checks a constant with a function type only when the module exports it.

A `Record<K, V>` needs the form `Readonly<Record<K, V>>`. `Partial` and
`Required` can stand between the two. A type named `Map`, `Set`, `Array`, or
`Record` that a module imports with `import` is not the built-in. The rule does
not report it. The rule also accepts a `Record` type that the same file declares
at its top level. The rule does not report a tuple in the test of a conditional
type, such as `[T] extends [never]`, because it holds no data. The same applies
to a `Record` that is directly the check type or the `extends` type.

Autofixable.

```ts
type MutableADT = { _tag: "A"; items: string[] } | { _tag: "B" }; // reported four times
type ReadonlyADT =
  | { readonly _tag: "A"; readonly items: readonly string[] }
  | { readonly _tag: "B" }; // fine
```

Members of a literal that is the single argument of `Readonly<{ ... }>` already
count as readonly and are not reported. The wrapper itself is reported as
redundant, because the convention is `readonly` on each member and no outer
`Readonly<>`. The fix drops the wrapper and adds `readonly` to every member that
lacks it. The rule skips this report when a method, call, construct, or accessor
member is present, and for `Readonly<Ref>`, `Readonly<A | B>`, and
`Readonly<Record<...>>`. Nested wrappers can need two `--fix` passes.

Private function signatures and the local variables of a function can use
mutable annotations. A property that holds a function also needs `readonly`. The
parameters and the result inside the function type stay outside the policy.
Method, call, and constructor signatures nested inside a data declaration stay
exempt. Ordinary data surrounding a callable member remains subject to the rule.

### `light-fp/no-oo`

Reports non-ambient class declarations and class expressions, `this`, `enum`,
non-ambient `namespace`, decorators, parameter properties, and object-literal
`get`/`set` accessors. A `this` value depends on how a function is called, so
the rule also reports a `this` parameter, `function f(this: T)`, and a `this`
type, `next: () => this`. These three `this` checks also run in adapter files;
the other checks of the rule do not.

It also reports the keys `valueOf`, `toString`, `toJSON`, and `then` in records
and types. Operators, `JSON.stringify`, and `await` call these fields without a
visible call. It reports accessor signatures in types and `__proto__` keys in
records. Ambient declarations stay exempt.

```ts
export class CartService {
  add(i: Item) {
    this.items.push(i);
  }
} // reported
export const price = { cents: 100, valueOf: (): number => 100 }; // reported
export const toCents = (m: Money): number => m.cents; // fine
export function addItem(cart: Cart, item: Item): Cart {
  return { ...cart, items: [...cart.items, item] };
} // fine
```

### `light-fp/no-unsafe-cast`

Reports `as`, angle-bracket casts, `!`, `any` in annotations, and comments whose
body starts with `@ts-ignore`, `@ts-expect-error`, or `@ts-nocheck`.

The rule allows `as const` and an assertion to a top-level brand alias in the
same file. The alias must be an intersection with a required readonly
`unique symbol` marker in a type literal. Validate the input before using the
brand assertion in a smart constructor. Audit the validation separately.

```ts
const io = fetchUser(url) as IO<Response>; // reported

type Email = string & { readonly _brand: unique symbol };
type RawEmail = string;
export function parseEmail(raw: RawEmail): Result<ParseError, Email> {
  return raw.includes("@") ? ok(raw as Email) : err({ _tag: "NotAnEmail" });
} // fine
```

### `light-fp/prefer-type-for-data`

An interface carrying data should be a `type`, so it composes into unions and
intersections. Interfaces whose members are all call, construct, method, or
function-property signatures describe capability ports and are left alone.
Ambient interfaces are also left alone. An interface with `extends` is reported
without a fix; other reported interfaces are autofixable.

### `light-fp/no-empty-statement`

The rule refuses a standalone `;` and a lone `;` used as a body (`if (x);`,
`else;`, `while (x);`) in every layer. Deno's plugin AST drops a standalone `;`
and every later statement in the same list. This was measured on Deno 2.9.8.
Without this rule, one `;` hides the rest of a file, block, `case` body, or
`namespace` body from every plugin rule. The rule reports the first character of
the hidden code. `deno fmt` also deletes a standalone `;`, but the gate does not
depend on the formatter.

### `light-fp/require-ignore-reason`

Reports a line suppression naming a `light-fp` rule unless it has a reason of at
least ten characters. It also reports file-wide suppressions that are bare or
name a `light-fp` rule when the plugin receives the comment. The real CLI has an
important exception described below.

## Restriction rules

These rules carry over the restrictions of the zts-model-1 TypeScript profile
that apply to standard TypeScript. They apply to domain files only. Each table
row names the ZTS diagnostic code that the restriction comes from. A `-` marks a
restriction that does not come from ZTS.

### `light-fp/module-forms`

Domain code uses TypeScript files, named imports, and exports declared in the
module that exports them. Relative side-effect imports and dynamic `import()`
stay with `layer-boundary`. A default import `with { type: "json" }` is fine,
because a JSON module has no named export.

| Refused form                                                | Write instead                                                   | ZTS code |
| ----------------------------------------------------------- | --------------------------------------------------------------- | -------- |
| A `.js`, `.jsx`, `.mjs`, or `.cjs` file                     | Rename the file to `.ts`, or to `.tsx` for JSX                  | ZTS052   |
| `import x from "./mod.ts"`, `import type X from "./mod.ts"` | `import { name } from "./mod.ts"`                               | ZTS002   |
| `import * as x from "./mod.ts"`                             | Import each name that the file uses                             | ZTS002   |
| `import "npm:pkg"` (a side-effect import of a package)      | Import a named value, and move the effect to an adapter         | ZTS002   |
| `export { x } from "./mod.ts"`, `export * from "./mod.ts"`  | Import the name, and export it from its own module              | ZTS002   |
| `import { x } from "./mod.ts"; export { x };`               | Export the declaration in the module that owns it               | ZTS002   |
| `export default ...`, `export { x as default }`             | `export function name(...)`, or `export const name` for a value | ZTS056   |

### `light-fp/lexical-forms`

Domain code writes strings with a closed set of escapes and names identifiers
with ASCII characters. Legacy octal literals stay with Deno's `no-octal` rule.

| Refused form                                                | Write instead                                                                                                  | ZTS code |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------- |
| An escape outside the closed set, such as `"a\qb"`          | Remove the backslash, or write an allowed escape: ``\n \r \t \b \f \v \0 \\ \' \" \` \$ \xHH \uHHHH \u{H...}`` | ZTS013   |
| A backslash before a line break inside a string or template | Join the lines, or write `\n`                                                                                  | ZTS045   |
| An identifier with a character above U+007F, such as `café` | Rename it with ASCII letters, digits, `_`, or `$`                                                              | ZTS046   |

### `light-fp/declaration-forms`

Domain code binds each name on its own. An arrow assigned to a `const` is an
immutable function value. A function expression or a function assigned to a
mutable binding remains refused. A `using` or `await using` declaration runs a
disposer that no statement shows. It is refused in every position.

| Refused form                                                                           | Write instead                                     | ZTS code |
| -------------------------------------------------------------------------------------- | ------------------------------------------------- | -------- |
| Object destructuring outside the flat local `const { a, b } = pair` form               | Bind the value, then read each named member       | ZTS001   |
| Array destructuring outside the narrow local `const [a, b] = pair` form                | Bind the value, then read each indexed member     | ZTS001   |
| An object parameter or a non-flat positional parameter, such as `function f({ a }: T)` | Accept one named parameter, then read each member | ZTS001   |
| `const f = function ...`                                                               | `const f = (...) => ...`                          | ZTS608   |
| `let f = () => ...`, `let f = function ...`                                            | A `const` arrow or function declaration           | ZTS608   |
| `using r = ...`, `await using r = ...`                                                 | Acquire and release the resource in an adapter    | ZTS001   |

Inside an actual function body, a nonempty `const` array pattern is allowed when
every element is a plain identifier. The same flat pattern is allowed in a
synchronous `for...of` head. Top-level patterns, `let`, `var`, holes, defaults,
rest or nested patterns, `for...in`, `for await...of`, and class static blocks
remain refused. This allowance preserves the source iterator's `next` and
`return` behavior; it does not claim that direct slot reads are equivalent.

A nonempty flat positional parameter is allowed when every element is a plain
identifier, such as `function f([a, b]: readonly [number, number])`. Holes,
rest, defaults, nested patterns, empty patterns, default-wrapped parameters, and
object parameters remain refused. This keeps the source destructuring. The
argument's iterator protocol and ordered reads run exactly as written. The
allowance covers syntax only. It does not validate purity, native iterators,
ownership, or rewrite equivalence.

Inside an actual function body, a nonempty `const` object pattern is also
allowed when every property is a plain shorthand identifier,
`const { a, b } =
pair`. This is one ordered named-member read per property from
a single right-hand-side evaluation; it reads inherited members and getters just
as the explicit `pair.a`/`pair.b` reads would. Renames, defaults, rest or nested
patterns, computed keys, `let`, `var`, parameters, `for...in`, `for await...of`,
top-level patterns, and class static blocks remain refused. The live-iteration
safeguard treats a shorthand binding as its member read, so
`const { items } =
state` followed by `items.push(x)` inside a loop over
`state.items` is refused. This shorthand is a syntax allowance, not purity,
own-field, or general rewrite-equivalence validation.

### `light-fp/function-forms`

Domain code gives each function declaration a full signature, and each call
lists its arguments one by one. Immutable function values may use `const`
arrows.

| Refused form                                                                   | Write instead                                                                         | ZTS code |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | -------- |
| A function expression, such as `run(function () { ... })`                      | A function declaration, or an arrow passed directly as a callback argument            | ZTS001   |
| A generator, `function* g() { yield 1; }`                                      | Return an array                                                                       | ZTS001   |
| A default parameter, `function f(a = 1)`                                       | `function f(a: number \| undefined)`, then `const resolved = a ?? 1;`                 | ZTS054   |
| An optional parameter or pattern, `f(a?: number)`, also in a type or signature | `function f(a: number \| undefined)`                                                  | ZTS055   |
| A rest parameter, `function f(...rest: number[])`, also in a type or signature | `function f(rest: readonly number[])`                                                 | ZTS001   |
| A call-site spread, `f(...args)`, `new F(...args)`                             | Pass positional arguments                                                             | ZTS616   |
| A function declaration without a type on each parameter and on its return      | `function f(a: number): number { ... }`                                               | ZTS601   |
| A function overload, or a repeated call or method signature in one type body   | One function whose parameter type is a union, or one function name for each signature | ZTS001   |
| `g.call(...)`, `g.apply(...)`, `g.bind(...)`                                   | Call `g` directly, use an arrow for partial application, or use `Object.hasOwn`       | ZTS201   |
| A method signature in a type, `{ run(x: T): R }`                               | `{ readonly run: (x: T) => R }`                                                       | -        |
| An exported arrow without a return type, `export const f = (x: T) => x`        | `export const f = (x: T): R => x`, or a type on the binding                           | -        |

A function expression bound to a `const` belongs to `declaration-forms`. An
object method belongs to `record-forms`, and a class method belongs to `no-oo`.

TypeScript does not do the strict check on the parameters of a method signature.
The fix writes a readonly function property. A signature with a computed key or
without a return type has no fix. If two merged interfaces repeat a name, the
fixed text does not compile, and `deno check` reports TS2717. The rule skips
ambient declarations and reports a repeated name as an overload only.

The exported-arrow row covers a module `const`, also one that `export { name }`
exports. An arrow that directly returns a typed arrow needs no return type of
its own. This report has no fix.

### `light-fp/statement-forms`

Domain code branches with `if`/`else` or a return-terminating `switch`, and
iterates a finite collection with `for...of`.

| Refused form                                                         | Write instead                                                  | ZTS code |
| -------------------------------------------------------------------- | -------------------------------------------------------------- | -------- |
| A `switch` with fallthrough or a non-returning case                  | End every case group with an unconditional return              | ZTS001   |
| `while`, `do...while`                                                | Iterate a finite collection with `for...of`                    | ZTS001   |
| A C-style `for (let i = 0; ...; ...)`                                | `for (const x of xs)`, or `for (const i of xs.keys())`         | ZTS001   |
| `for (const k in record)`                                            | `for (const key of Object.keys(record))`                       | ZTS001   |
| A labeled statement, `outer: for (...)`                              | A conditional, or move the loop into a function and return     | ZTS001   |
| `for await (const x of xs)`                                          | Read the stream in an adapter, and pass an array to the domain | ZTS001   |
| `with (record) { ... }`, which resolves names at run time            | Read each field by name, such as `record.field`                | ZTS001   |
| A `for...of` body that changes the collection that the loop iterates | Read one collection and build the changed one separately       | ZTS622   |

Empty labels may group into the next returning case body. The final label must
have a body, every non-empty body must end in a structural return, and no
`break` or `continue` may occur. A default case is not required. This is a
structural termination check, not an exhaustiveness proof.

The `for...of` check covers a mutating method call (`push`, `pop`, `shift`,
`unshift`, `splice`, `sort`, `reverse`, `fill`, `copyWithin`, `set`, `add`,
`delete`, `clear`), a write to a member (`xs[i] = v`, `xs.length = 0`,
`xs[i]++`), and `delete xs[i]`. It applies when the iterable is an identifier or
a chain of member reads such as `state.items`. It compares the binding that
declares the root name and the member reads after it, so an inner parameter that
reuses the name of the iterated collection is a different collection. A `const`
alias of a read chain counts as that chain, so `const ys = xs` followed by
`ys.push(x)` in a loop over `xs` is refused. A `let` binding, a copy such as
`[...xs]`, and a shadowing parameter are not aliases.

Empty statements belong to `no-empty-statement`, which runs in every layer.

### `light-fp/operator-forms`

Domain code compares with strict equality, assigns in its own statement, and
builds values without coercing or hidden-effect operators.

| Refused form                                                                   | Write instead                                                            | ZTS code |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | -------- |
| `==`, `!=`                                                                     | `===`, `!==`                                                             | ZTS001   |
| `x++`, `++x`, `x--`, `--x`                                                     | `x = x + 1`                                                              | ZTS001   |
| A compound assignment, `x += e`, `x **= e`, `x >>>= e`                         | `x = x + e`                                                              | ZTS613   |
| A logical assignment, `x &&= e`, `x \|\|= e`, `x ??= e`                        | `x = x ?? value`                                                         | ZTS001   |
| An assignment in an expression, `const m = (n = 2);`, `f(x = 1)`, `a = b = c;` | Assign in its own statement                                              | spec     |
| An assignment target that calls or assigns, `xs[next()] = 1`, `xs[i++] = 1`    | Compute the key or the object into a `const` first                       | spec     |
| `x instanceof T`                                                               | Discriminate with a tag field such as `_tag`                             | ZTS001   |
| A dynamic `key in record`, or any `in` query outside a function body           | Use a fixed string key inside a function, or check a tag field           | ZTS001   |
| Unary `+x`                                                                     | Remove it from a number, or parse text with `parseFloat`/`parseInt`      | ZTS001   |
| `void x`                                                                       | Write `undefined`, and run an effect as its own statement                | ZTS001   |
| `delete o.key`                                                                 | Build a new object without the key                                       | ZTS001   |
| `new T(...)`                                                                   | Call a factory function, or write an object literal                      | ZTS001   |
| A regex literal, `/a+/g`                                                       | String methods: `includes`, `startsWith`, `endsWith`, `indexOf`, `split` | ZTS001   |
| A sequence expression, `(a(), b())`                                            | Separate statements                                                      | ZTS003   |
| A tagged template, `` tag`x` ``                                                | Call the function with a string argument                                 | ZTS003   |
| An optional call, `f?.()`, `a.b?.()`                                           | Check for `undefined`, then call                                         | ZTS001   |
| An optional computed access, `xs?.[i]`                                         | Check for `undefined`, then index                                        | ZTS001   |
| A conditional in an arm of a conditional, `a ? b : c ? d : e`                  | `match` from `ts-pattern`, or `if`/`else`                                | ZTS621   |
| A comparison with a boolean literal, `x === true`                              | Use the boolean directly: `x` or `!x`                                    | ZTS620   |

This bounded static-field syntax allowance admits a string-literal query such as
`"kind" in value` inside an actual function body, including a concise arrow
body. It uses JavaScript's `HasProperty` semantics: an inherited field counts,
and a Proxy `has` trap can run. It is not own-field validation, a purity
guarantee, or equivalent to `Object.hasOwn`. Dynamic, member, template, numeric,
and symbol keys remain refused. Parameter defaults, module scope, class field
initializers, and static blocks remain outside the allowance.

An optional member read such as `a?.b` or `a?.b()`, a conditional in the test
position, and unary `-`, `!`, `~`, and `typeof` stay allowed. The `RegExp` name
belongs to `ambient-names`, and `new RegExp(...)` already reports as `new`. An
assignment or a sequence in a `for` header belongs to `statement-forms`.

### `light-fp/record-forms`

Domain code builds each record from explicit `key: value` fields and at most one
leading spread. An object literal made only of spreads is an ordered merge. Each
operand is evaluated, and its properties are read in source order. This includes
getters and Proxy traps. A later overlapping field overwrites an earlier one by
definition. The allowance covers syntax only. It does not guarantee purity or
disjoint fields.

| Refused form                                                                                                   | Write instead                                                   | ZTS code |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------- |
| A shorthand property, `{ value }`                                                                              | `{ value: value }`                                              | ZTS001   |
| A method property, `{ run() {} }`                                                                              | A field that holds an arrow, `{ run: (x: T): R => ... }`        | ZTS001   |
| A computed key, `{ [k]: v }`                                                                                   | A literal field name, or `Object.fromEntries`                   | ZTS001   |
| A numeric key, `{ 1: "a" }`                                                                                    | A string key, or an array for dense indices                     | ZTS001   |
| A non-leading spread in a mixed literal, `{ x: 1, ...base }`                                                   | One leading spread, `{ ...base, x: 1 }`                         | ZTS614   |
| `Object.assign`, `Object.freeze`, `Object.isFrozen` (global `Object`)                                          | Object spread, `{ ...base, key: value }`                        | ZTS001   |
| `Object.create`, `Object.setPrototypeOf`, `Object.defineProperty`, `Object.defineProperties` (global `Object`) | A plain record with explicit fields, and functions for behavior | ZTS201   |

A getter and a setter belong to `no-oo`. A shorthand property or a spread in an
object pattern belongs to `declaration-forms`. An array spread stays allowed.
The "write instead" for a mixed literal is a suggestion, not a proof of
equivalence. Reordering changes which field wins. A mixed-literal finding needs
its own semantic justification before you reorder.

### `light-fp/type-forms`

Domain code writes one spelling for each type. Primitive types remain direct in
exported signatures; a transparent alias does not make them safer.

| Refused form                      | Write instead                                  | ZTS code |
| --------------------------------- | ---------------------------------------------- | -------- |
| `value satisfies T`               | Annotate the declaration: `const x: T = value` | ZTS043   |
| `Array<T>`                        | `T[]`, or `readonly T[]` for data              | ZTS058   |
| `ReadonlyArray<T>`                | `readonly T[]`                                 | ZTS059   |
| `void`, including `Promise<void>` | `undefined`                                    | ZTS060   |

`string`, `number`, `boolean`, `object`, `unknown`, arrays and unions of them,
and `Promise` results may appear directly in exported signatures.
`no-unsafe-cast` still reports `any`, and `readonly-data` still reports mutable
declared data. `readonly-data` also reports `Array<T>` in a data position.

### `light-fp/ambient-names`

Domain code reads only a closed set of global names. Every other name that the
file does not bind is a capability, and the file imports it or receives it from
a port.

| Refused form                                                                                                         | Write instead                                                 | ZTS code |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------- |
| A value name that the file does not bind and the allowlist does not name, such as `console`, `Map`, `Error`, `fetch` | Import the name, or receive it as a parameter from a port     | ZTS629   |
| `eval`, `Proxy`, `Reflect`, `Function`, `arguments`                                                                  | Reach the capability through a port, not through a global     | ZTS001   |
| `JSON.parse`, including `JSON["parse"]`                                                                              | Parse in an adapter, and pass a validated value to the domain | spec     |

The allowlist has fourteen names: `Array`, `Boolean`, `Date`, `JSON`, `Math`,
`Number`, `Object`, `String`, `parseFloat`, `parseInt`, `undefined`, `NaN`,
`Infinity`, and `Promise`. A name is bound when the file declares it as a
variable, function, class, enum, namespace, parameter, catch parameter, or
import. The rule checks value positions only. A member property, an object key,
a label, an import or export name, `new.target`, and every name inside a type
stay allowed. `JSON.stringify` stays allowed. `console.log` and `fetch()` also
report under `no-ambient-effects`, because each rule gives its own reason.
`import.meta` reports under `no-ambient-effects` only.

## Suppressing a rule

```ts
// deno-lint-ignore light-fp/no-ambient-effects -- seeded once at startup, never in a request
```

The reason must be at least ten characters. A signed suppression can be reviewed
and removed later.

Prefer a layer declaration when a whole file belongs outside the strict layer:

```ts
// @light-fp adapter
```

## Adopting on an existing codebase

Turning this on everywhere at once produces a diagnostic count nobody will work
through. Two orders that do work:

**By layer.** Mark everything `// @light-fp adapter`, then move files to domain
one at a time as you clean them. The pragma list shrinks as adoption grows, and
`grep` shows the explicit pragmas that remain.

**By ratchet.** Freeze the violation total for each file. The plugin exports the
comparison, and you supply the counter:

```ts
import plugin, {
  type Baseline,
  compare,
  explain,
  measure,
} from "jsr:@srdjan/light-fp-lint@^0.18.0";
import { join, relative, SEPARATOR } from "jsr:@std/path@^1.0.0";

const walk = async function* (dir: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(dir)) {
    const path = join(dir, entry.name);
    if (entry.isDirectory) yield* walk(path);
    else if (entry.isFile && entry.name.endsWith(".ts")) yield path;
  }
};

const readSources = async (
  dir: string,
): Promise<readonly (readonly [string, string])[]> => {
  const sources: (readonly [string, string])[] = [];
  for await (const path of walk(dir)) {
    sources.push([
      relative(Deno.cwd(), path).split(SEPARATOR).join("/"),
      await Deno.readTextFile(path),
    ]);
  }
  return sources.toSorted((a, b) => a[0].localeCompare(b[0]));
};

const baseline: Baseline = {
  "src/legacy.ts": 3,
};

const count = (path: string, source: string): number =>
  Deno.lint.runPlugin(plugin, path, source).length;

Deno.test("lint debt does not grow", async () => {
  const verdict = compare(baseline, measure(count, await readSources("src")));
  if (verdict._tag !== "Unchanged") throw new Error(explain(verdict));
});
```

An increase in a file's total fails. A reduced count fails too, asking you to
tighten the baseline. An empty walk returns `NothingMeasured` and also fails, so
a broken source reader cannot make the ratchet pass vacuously. `runPlugin` works
inside `deno test`, where file access is ordinary, which is why the ratchet
lives there rather than in a rule.

`runPlugin` does not honor `deno-lint-ignore` comments. Suppressed diagnostics
therefore count toward the baseline deliberately: a suppression is debt, and
debt must not pay itself down. This differs from the real `deno lint` CLI, which
honors those comments.

`measure` takes the counter as a parameter rather than calling `runPlugin`
itself, so the comparison stays pure and the effect stays at the edge.

### Ratchet by file and rule

Use this variant to catch a change from one rule to another when the file total
stays the same. Keep the default `plugin` import, the `@std/path` import, and
the source reader above. Replace the file-total baseline, counter, and test with
this block:

```ts
import { assert, assertEquals } from "jsr:@std/assert@^1.0.0";

const baseline: Readonly<Record<string, readonly string[]>> = {
  "src/legacy.ts": ["light-fp/no-throw", "light-fp/operator-forms"],
};

Deno.test("lint debt by rule stays fixed", async () => {
  const files = await readSources("src");
  assert(files.length > 0, "no files were measured");

  const findings = files.map(([path, source]) =>
    [
      path,
      Deno.lint.runPlugin(plugin, path, source).map((finding) => finding.id)
        .toSorted(),
    ] as const
  );
  const current = Object.fromEntries(
    findings.filter(([, ids]) => ids.length > 0),
  );
  assertEquals(
    current,
    baseline,
    `lint debt changed: ${JSON.stringify(current)}`,
  );
});
```

Keep repeated IDs in the baseline. If a rule count drops, check the change and
tighten the baseline. A replacement under the same rule in the same file can
still pass if its count stays the same. As with the file-total recipe, this walk
measures `.ts` files under `src` and counts suppressed findings.

## Local pre-commit hook

Git 2.55 or newer can install the optional named hook from the versioned package
export:

```console
$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@0.18.0/hook install
$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@0.18.0/hook status
$ git hook list --show-scope pre-commit
```

Remove the repository-local `hook.light-fp` namespace:

```console
$ deno run --allow-run=git jsr:@srdjan/light-fp-lint@0.18.0/hook uninstall
```

Install repairs the exact partial state where the command exists but the event
is missing. Install refuses other local conflicts and every non-local conflict.
Uninstall removes installed, partial, or conflicting local values in that
namespace, but refuses non-local values. Neither command changes an existing
traditional pre-commit hook.

The CLI prints successful results to stdout and failures to stderr. Exit codes
are `0` for successful actions and status results, `1` for Git or environment
failures, `2` for invalid usage, `3` when install or uninstall needs newer Git,
and `4` for conflicts or an incomplete status. On older Git, `status` returns
`0` with `installed but inactive: Git <version> is older than 2.55` when the
configuration exists but Git cannot run it.

On older Git, add this command to the pre-commit system you already use:

```console
deno lint
```

Do not replace an existing hook file. The hook checks the working tree, not only
the staged snapshot. It can be bypassed with `git commit --no-verify`, so it is
fast feedback and never a substitute for required CI.

## Agent integration

This checkout provides a local Codex plugin with a Stop hook. The JSR package
excludes the plugin. These commands install the plugin from a local checkout.

```console
$ codex plugin marketplace add /absolute/path/to/light-fp-lint
$ codex plugin add light-fp@light-fp-local
$ codex plugin list
```

Remove the local installation and marketplace when testing is complete:

```console
$ codex plugin remove light-fp@light-fp-local
$ codex plugin marketplace remove light-fp-local
```

Review `hooks/hooks.json` and `hooks/verify.ts` before enabling the plugin.
Plugin hooks are untrusted local commands until the user reviews them. Use
`/hooks` to complete that trust review, then start a new session. The Stop hook
uses the nearest effective Deno lint configuration. It inspects `deno.json` or
`deno.jsonc` statically first and runs `deno lint` only when effective
`lint.plugins` names trusted Light FP entries with no additional unverified
plugins. It returns a fixed message on failure.

## Limits

These limits are measured against the current implementation:

- **The linter has no type information.** Every rule decides from one file's AST
  plus its filename. There is no cross-file resolution in a rule. For rules
  about the imports of a project, see [Project facts](#project-facts).
- **Imported effects are invisible unless the local specifier names an adapter
  boundary.** Wrapping `fetch` in `../ports/http.ts` and importing that helper
  is silent. `layer-boundary` reports exact `adapters`, `adapter`, `infra`,
  `scripts`, or `bin` segments and a `main` basename with any lintable
  TypeScript or JavaScript extension.
- **Ambient checks resolve local value bindings.** Both rules distinguish
  lexical scopes and type-only imports. After an array-pattern hole, recovery
  stops at complex expressions such as regular expressions. An omitted binding
  can then produce an ambient diagnostic. For a bare ambient argument such as
  `use(Deno)`, `ambient-names` reports the reference in domain files.
- **A local table builder can reach an imported effect or return a mutable
  value.** `pure-module` checks where the called function is declared, and not
  what it calls. A module-level `WeakMap` from a local function is not reported.
- **`pure-module` does not see each write to module state.** It does not follow
  an alias, such as `const entries = cache.entries`. It does not see a mutating
  method call such as `cache.set(k, v)`. As a statement, `no-discarded-values`
  reports that call. It also does not see a member in a destructuring pattern or
  a loop head, such as `[cache.a] = values`. In a prelude file, a parameter
  after an array hole can cause a false report when a module binding has its
  name.
- **`no-hidden-rejection` reads the declared return type and the start of the
  call.** It does not see a return type that comes from a port, an alias of
  `Promise<Result<...>>`, a host object in a parameter such as `kv.get(key)`, or
  a host call inside `Promise.all`.
- **Construction is refused only in domain files.** `operator-forms` reports
  every `new` in a domain file. In a prelude file, `pure-module` reports
  construction at module scope, and construction inside a function is allowed.
- **`no-discarded-values` reports every non-transition expression statement in a
  function, except a proven unit call.** That call targets a concrete same-file
  function whose return contract is proven unit: exactly `undefined`, or an
  explicit `void` whose own body never returns a value; apart from the
  declaration identifier, every same-named occurrence must be a direct call
  inside its owning scope. An async helper declared `Promise<undefined>` or
  `Promise<void>` counts when each occurrence is a direct `await` of its call,
  and a parameter typed `(...) => undefined` counts under the same occurrence
  rule. Assignments, updates, generator `yield`, directive prologues, and
  required `super()` calls are also allowed. Other calls, awaits, construction,
  literals, binary expressions, sequences, and `void expr` are reported.
- **Readonly checks use explicit syntax.** The rule covers the data positions
  documented above. Library aliases and inferred types can hide mutability.
  `Array`, `Map`, `Record`, and `Set` are the named types it checks. The rule
  does not report an interface that extends `Record`.
- **Layer paths are rooted at the current working directory.** Run lint from the
  repository root. A filename outside `Deno.cwd()` keeps its whole-path
  fallback, and the same fallback applies when cwd access is denied. An
  adapter-named ancestor outside the intended project path can therefore affect
  the result when lint is launched from a subdirectory over parent paths.
- **Coverage preflight catches whole-file ignores.** A bare
  `// deno-lint-ignore-file` silences the plugin before `require-ignore-reason`
  runs. The project coverage task inspects comment tokens before CLI lint.
- **Exhaustiveness is not checked here.** `statement-forms` accepts a `switch`
  when each case group returns, but it does not prove that the cases cover a
  union. Use an explicit return type and a post-switch `never` check when a
  closed discriminated union must stay exhaustive.
- **Restrictions that need types are not enforced.** These restrictions need
  type or effect information: non-boolean conditions and operand types
  (ZTS100-106, with string `+` as ZTS105), dynamic property access `obj[key]`
  (ZTS605), effectful conditional arms (ZTS612), and `null` handling (ZTS624).
- **Deno's plugin AST drops a standalone `;` and the statements after it.** This
  was measured on Deno 2.9.8. `no-empty-statement` reports the hidden code in
  every layer.
- **Optional-call detection reads source text.** Deno sets `optional` on every
  node of an optional chain, so `operator-forms` looks for `?.` in the source. A
  comment between a callee and its `?.` hides an optional call.
- **Readonly annotations describe a view.** TypeScript can accept a writable
  alias of a readonly record. Copy mutable fields at a boundary when callers
  need isolation.
- **Declared types still need trustworthy inputs.** A type predicate can claim
  more than it checks. A library can also return an inferred `any`. Read
  untrusted data as `unknown` and validate it before constructing a domain
  value. Convert expected host exceptions and promise rejections to `Result` at
  the adapter.
- **External protocol specifiers are not adapter paths.** `npm:`, `node:`,
  `jsr:`, HTTP, and data specifiers are exempt even when their package path
  contains an adapter-named segment. A pure external library in the domain is
  legitimate; `layer-boundary` governs local relative and absolute paths.
  `no-ambient-effects` still reports a value import from a host module of Node.

## Development

```console
$ deno task ci
```

The repository uses local Git hooks. Enable the hooks once per clone.

```console
$ git config core.hooksPath .githooks
```

The pre-commit hook checks the staged snapshot. Changes to the Codex plugin
files also run `deno task verify:plugin`, which requires the Codex CLI. The
commit-msg hook requires a Conventional Commit subject, such as
`fix(rules): allow ordered merges`. It also accepts release subjects such as
`v0.18.0` and the subjects that Git writes for merges, reverts, and fixups.

The gate requires Git 2.55 or newer and fails if the named-hook E2E tests would
skip. If the qualifying Git executable is not first on `PATH`, select it
explicitly:

```console
$ LIGHT_FP_TEST_GIT=/absolute/path/to/git deno task ci
```

For local iteration, `deno task test` remains portable. It may skip only the Git
2.55-specific E2E tests when a qualifying Git executable is unavailable.

## Further reading

- [Before and after examples](https://github.com/srdjan/light-fp-lint/tree/main/examples/src)
- [Rule implementations](src/rules/)
- [Layer resolution](src/layer.ts)
