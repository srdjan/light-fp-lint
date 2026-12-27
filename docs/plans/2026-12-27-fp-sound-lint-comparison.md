# fp-sound-lint compared with light-fp-lint - Report

Status: approved on 2026-12-27, with option A for D1 and D2. The plan is
`2026-12-27-fp-sound-lint-additions-plan.md`.

## Result

The fp-sound-lint specification describes a separate type-aware linter with 15
rules, FPS000 to FPS014. This plugin already covers the main intent of eight of
them in domain files: FPS001, FPS005, FPS006, FPS008, FPS009, FPS012, FPS013,
and FPS014.

The comparison found one defect in this plugin and seven useful additions. Four
additions extend rules for domain and prelude files. Two extend a domain-only
rule, and one changes the documented compiler profile. No addition needs type
information or a new rule ID.

I do not recommend a second linter. Its specification contains rules that
conflict with each other, and its chosen compiler API fails under Deno today.

| Label | Change                                                         | Extends              | Reports | Autofix | Priority |
| ----- | -------------------------------------------------------------- | -------------------- | ------: | ------- | -------- |
| B1    | Fix a table lookup that finds inherited names                  | `readonly-data`      |       0 | -       | high     |
| A1    | Refuse method signatures in types                              | `function-forms`     |     228 | yes     | high     |
| A2    | Require a return type on an exported arrow                     | `function-forms`     |      36 | no      | high     |
| A3    | Report host modules of Node, such as `node:process`            | `no-ambient-effects` |       1 | no      | high     |
| A4    | Report a write to module state from a function                 | `pure-module`        |       1 | no      | high     |
| A5    | Report a bare `Record` and a mutable type on a module constant | `readonly-data`      |      81 | yes     | medium   |
| A6    | Require `readonly` on a property that holds a function         | `readonly-data`      |      18 | yes     | medium   |
| A7    | Add three flags to the documented compiler profile             | `examples/deno.json` |       - | -       | medium   |

"Reports" is the number of new findings in 993 domain and prelude files of 12
local projects. This repository is one of the 12.

## Evidence and its limits

I used Deno 2.9.10 and version 0.15.0 of this plugin at commit `35e8593`.

I ran 77 probe cases through `Deno.lint.runPlugin`, with the path of a domain
file or an adapter file. I ran `deno check` on the main shapes that the plugin
did not report, with three compiler profiles.

A scratch plugin counted each candidate shape in tracked `.ts` and `.tsx` files.
It used `layerOf` from this repository. It skipped declaration, vendor,
generated, golden, `dist`, and `apps` files.

The counts have four limits. `runPlugin` ignores suppressions. The projects pin
different plugin versions, and only 413 of the 993 files have no report today.
The scratch plugin approximates scopes. I read samples of each shape, and I did
not judge every report.

## B1. A table lookup finds inherited names

`readonly-data` reads `MUTABLE_COLLECTIONS[node.typeName.name]` at
`src/rules/readonly_data.ts:447`. The key comes from the linted file. A type
named `toString` or `constructor` therefore finds a function on
`Object.prototype`.

```ts
type toString = { readonly a: number };
export type A = { readonly x: toString }; // reported, and the code is correct
```

The report says `data types use function toString() { [native code] }`. With
`--fix`, the plugin proposes that text as the new type. Deno finds the syntax
error and does not write the file.

`src/rules/ambient_effects.ts` has the same lookup at lines 63 to 66, 125, 131,
142, and 166. An unbound call `toString()` reports there as an ambient effect.

The severity is low, because such type names are rare. The fix is one shared
lookup that uses `Object.hasOwn`. FPS011 (safe record indexing) describes this
exact defect class.

## Additions

### A1. Refuse method signatures in types

Source: FPS002. TypeScript checks the parameters of a method signature less
strictly than those of a function property. A port can then accept a function
that crashes.

```ts
type Animal = { readonly name: string };
type Dog = Animal & { readonly bark: string };
const dogOnly = (dog: Dog): string => dog.bark.toUpperCase();

type MethodPort = { feed(d: Animal): string };
type PropertyPort = { readonly feed: (d: Animal) => string };

export const a: MethodPort = { feed: dogOnly }; // deno check accepts this
export const b: PropertyPort = { feed: dogOnly }; // TS2322
```

The rule reports a non-ambient `TSMethodSignature` of kind `method`. The fix
writes `readonly feed: (d: Animal) => string`. A repeated name stays with the
overload report and gets no fix.

Counts: 160 in `effektive-lang`, 35 in `metadoor`, and 33 in one other project.
I converted all 173 method signatures under `src` in a copy of `effektive-lang`,
in every layer. `deno check src` returned exit code 0 before and after.

### A2. Require a return type on an exported arrow

Source: FPS003 and FPS007, which read inferred types. `function-forms` requires
a return type on a function declaration, but not on an exported arrow. Without
one, three other checks do not run on that function:

`readonly-data` cannot see a mutable result. `no-hidden-rejection` cannot see
`Promise<Result<...>>`. The compiler does not report a missing `switch` case
with TS2366 (missing return), unless `noImplicitReturns` is on.

```ts
export const pair = (x: number) => [x, x]; // no report: the type is number[]
```

An arrow that directly returns an arrow with a return type is complete, such as
`(deps) => (id: string): Result<E, A> => ...`. The count excludes 8 of these.
The built-in Deno rule `explicit-module-boundary-types` reports them, so it is
not an exact replacement.

### A3. Report host modules of Node

Source: FPS013. `no-ambient-effects` reports `process` and `Deno`. The same
capability passes when a domain file imports it:

```ts
import { env } from "node:process"; // no report today
export const home = (): string | undefined => env.HOME;
```

The rule reports a value import of a closed list: `fs`, `child_process`, `net`,
`http`, `https`, `http2`, `process`, `os`, `worker_threads`, `dgram`, `dns`,
`tls`, `timers`, `cluster`, `readline`, `vm`, `inspector`, and `sqlite`. Type
imports stay allowed. Pure modules such as `node:path` and `node:url` stay
allowed.

`node:crypto` stays out of the list. Both uses in the measured files are pure:
`createHash` and `timingSafeEqual`. The one remaining report is a SQLite import,
and it is correct.

### A4. Report a write to module state from a function

Source: FPS004. The README says that module scope contains no mutable
declaration. This module keeps state between calls, and both the plugin and
`deno check` accept it:

```ts
const cache = { n: 0 };
export const next = (): number => {
  cache.n = cache.n + 1;
  return cache.n;
};
```

The rule reports an assignment to a member inside a function, when the root name
is a module binding or an import. A local accumulator stays allowed. The
`bindingOf` helper in `src/rules/statement_forms.ts` already resolves the
binding, and it can move to `src/ast.ts`.

The one report in the measured files is a write to `lastIndex` of a shared
regular expression. It is correct.

### A5. Report a bare `Record` and a mutable type on a module constant

Source: FPS003. `readonly-data` reports `{ [key: string]: T }` but accepts
`Record<string, T>`, which is the same mutable type. It also accepts
`export const xs: string[] = ["a"]`, because it checks only function types on a
binding.

The rule reports `Record<K, V>` outside `Readonly<...>` in the positions that it
already covers, and it adds the annotation of a module constant. The fix writes
`Readonly<Record<K, V>>`.

Counts: 46 in type declarations, 24 on module constants, and 11 in exported
signatures.

### A6. Require `readonly` on a property that holds a function

Source: FPS003. A caller can replace `port.read` when the property has no
`readonly`. `readonly-data` exempts these properties on purpose, in decision
KTD4 of the plan of 2026-12-13. A1 changes the reason for that exemption,
because its fix writes `readonly` on each converted member. This change deletes
the exemption.

### A7. Extend the compiler profile

Source: FPS000 and FPS006. `examples/deno.json` sets four flags. Add
`erasableSyntaxOnly`, `verbatimModuleSyntax`, and
`noPropertyAccessFromIndexSignature`. Deno 2.9.10 honors them: the probe gave
TS1294 for an `enum`, TS1484 for an unmarked type import, and TS4111 for a
dotted read of an index signature.

These flags apply to every layer. The plugin does not report `enum` or
`namespace` in adapter files. It also accepts `import x = require(...)` and
`export =` in domain files. No measured file uses either form.

The profile needs no lint rule. A rule cannot see which configuration the user
passes to `deno check`.

## Coverage of each specification rule

"Core" and "shell" in the specification match `domain` and `adapter` here.

| Rule   | Coverage in domain files today                                          | Action               |
| ------ | ----------------------------------------------------------------------- | -------------------- |
| FPS000 | Outside the plugin. The README documents four flags.                    | A7                   |
| FPS001 | `no-unsafe-cast`. An inferred `any` needs types.                        | none                 |
| FPS002 | Not covered.                                                            | A1                   |
| FPS003 | `readonly-data`, for explicit syntax.                                   | A2, A5, A6           |
| FPS004 | Partly. Local `let` and local accumulation are allowed on purpose.      | A4                   |
| FPS005 | `no-oo` and `operator-forms`.                                           | none                 |
| FPS006 | `no-oo`, except import forms.                                           | A7                   |
| FPS007 | `deno check` proves it when the function declares its return type.      | A2                   |
| FPS008 | `no-throw`, with no `assertNever` exception.                            | none                 |
| FPS009 | `no-throw`.                                                             | none                 |
| FPS010 | `no-hidden-rejection`, for host calls only.                             | none, see "Rejected" |
| FPS011 | `noUncheckedIndexedAccess` covers missing keys, but not inherited keys. | B1, and deferred     |
| FPS012 | `no-discarded-values` and `type-forms`. This plugin is stricter.        | none                 |
| FPS013 | `layer-boundary`, plus the project graph check for resolved imports.    | A3                   |
| FPS014 | `require-ignore-reason`. It permits a suppression that has a reason.    | none                 |

In adapter files, the specification applies ten rules, and this plugin applies
four. The recommended Deno rules `no-explicit-any` and `ban-ts-comment` cover
part of the difference.

## Rejected

**A ban on every `let`, `push`, and assignment (FPS004).** The 2026-12-13 plan
keeps local accumulation. The bypass that matters is shared state, and A4 covers
it.

**A ban on sort methods that return the changed array.** The files contain 297
mutating calls whose value is used. Of these, 248 start from an expression such
as `[...xs]`, and 46 use a local array. Only 3 use a parameter, and one of those
is not an array. `deno check` already refuses `sort` on a readonly array.

**A `never` check in each `default` branch (FPS007).** Of 195 `switch`
statements over a tag, 157 have no `default`. Another 20 have a `default` with
no `never` check. Most of the samples parse untrusted input, so the branch is
correct. The 2026-12-13 plan also permits an intentional fallback branch.

**`Promise<T>` only as a result type (FPS010).** The files have 279 plain
promises and 131 with a result type in ports and exported functions. Some plain
ones use an alias of `Result`. Finding 4 in `docs/findings.md` already chose the
narrower rule.

**A ban on suppressions (FPS014).** Finding 1 counted 204 suppressions in three
projects. A ban moves whole files to the adapter layer, which removes more
checks.

**A configuration file, zone globs, and SARIF output.** Deno passes no options
to a plugin. The layer header is visible in each file. `deno lint --json`
already gives machine output.

## Deferred

**Own-key checks on `Record<string, V>` (FPS011).** At run time,
`table["constructor"]` returns a function, and the compiler types it as `V`. The
files have 110 dynamic reads of a value that the same file declares as such a
record. Only 8 have an `Object.hasOwn` check. I did not judge how many of the
others can receive an untrusted key. That needs to be measured before a rule.

**A type-aware companion.** It could see an inferred `any`, an inferred mutable
result, and a port that rejects. It cannot run inside the plugin: Deno refuses
to start a process from a lint plugin. It would be a separate command, such as
`check:project-graph`.

A smoke test with TypeScript 7.1.2 read inferred types from one small project.
`typescript/async` worked on Deno in 203 ms. `typescript/sync` failed on Deno
with "Bad file descriptor" and worked on Node 24.21.0. Only finding 4 needs
types today. Start this work when a second finding needs them.

## Defects in the specification

These points need a correction if the specification is used elsewhere.

1. FPS012 reports a statement only when its type is `void` or `undefined`. The
   statement `save(order);` that returns a `Result` therefore passes. That is
   the most important discard to report.
2. FPS010 permits an `async` function that returns `TaskResult`. A `TaskResult`
   is a function, and an `async` function must return a `Promise`. The compiler
   reports TS1064, so the exception can never apply.
3. FPS005 bans `new` in the shell, except in `assertNever`. An adapter then
   cannot write `new URL(...)`, `new Map()`, or `new Response(...)`.
4. FPS004 bans `set`, `push`, and property assignment in the shell too. An
   adapter then cannot set a header or write to a key-value store. The list also
   omits `add`, `delete`, `fill`, and `copyWithin`.
5. FPS001 bans every `as` except `as const`. The configuration has a
   `brandWrapperName`, but no rule uses it. No code can then create a brand.
6. FPS011 requires an `Object.hasOwn` check. That check does not narrow the
   type: with `noUncheckedIndexedAccess`, the read is still `V | undefined`. The
   author needs a second check, and FPS001 bans `!`.
7. FPS014 is off in the shell in the table. The text says that it also rejects
   an incomplete suppression in the shell.
8. FPS014 bans suppressions in the core, but the configuration can set any rule
   to `off`. A project can remove the guarantee without a visible comment.
9. FPS003 promises an autofix with no remaining report. A fix cannot do this for
   an inferred type or a type from a library.
10. FPS013 rejects a package when its exported types contain `any` or a mutable
    array. This probably rejects most packages. A run over real dependencies can
    confirm it.
11. FPS000 omits `noImplicitReturns`. It includes `noImplicitOverride`, which
    has no effect when FPS005 bans classes.

## Order of work

If the user approves, each label is one unit with a failing test first, a README
change, and one commit. The order is B1, A3, A4, A1, A6, A5, A2, and A7. The
first three give at most one report each. A2 comes late because it has no
autofix.

`metadoor`, `effektive-lang`, and nine other local projects load this plugin
from a local path with no version pin. Each rule commit on `main` changes their
lint result at once. The section "Measured result" gives the totals. The first
version of this report named only two projects, which was wrong.

## Measured result

On 2026-12-27, I ran `deno lint` with the finished rules on copies of the 11
projects. They give 302 new reports, and no old report disappeared.

| Report                                | `metadoor` | `effektive-lang` | Nine others |
| ------------------------------------- | ---------: | ---------------: | ----------: |
| A1, a method signature                |         29 |              160 |           0 |
| A2, an exported arrow without a type  |         22 |                0 |          38 |
| A5, a bare `Record`                   |         38 |                7 |           2 |
| A5, another type on a module constant |          4 |                0 |           2 |
| B1, A3, A4, and A6                    |          0 |                0 |           0 |

The scratch counts in this report are higher, because they include files that
these projects do not lint. The A3 report was in such a file. The A6 count
includes properties inside `Readonly<{ ... }>` and inside private or callable
signatures, which the rule accepts. The rest are in a project that pins another
version.

Three of the nine others had no report before, and they have none now. The other
six already had between 192 and 1692 reports.

`deno lint --fix` on the copy of `metadoor` left only the 22 reports of A2. The
type check then gave 21 errors, all in code that changes a record after its
creation. That code needs a manual change.

## Decisions

D1. Scope. Option A: B1 and A1 to A7. Recommended. Option B: only B1, A3, and
A4, which close bypasses and give two reports in total. Option C: no change.

D2. Migration of the two projects with no pin. Option A: pin both to 0.15.0
before the first rule commit, and remove the pin after their fixes. Recommended.
Option B: keep the local path, and fix both projects after each rule commit.
