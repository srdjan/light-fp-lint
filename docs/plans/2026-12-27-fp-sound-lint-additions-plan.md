# fp-sound-lint additions - Plan

Status: approved on 2026-12-27, for all items of
`2026-12-27-fp-sound-lint-comparison.md`. The labels B1 and A1 to A7 come from
that report.

## Constraints

Each unit is one commit with its tests and its README change. Write the test
first, and see it fail for the reason of the unit. A test asserts diagnostics or
the fixed source through the plugin, not a helper function. Keep each change
small, and reuse the helpers in `src/ast.ts`. Do not use `any` or a cast.

Work in a plain local clone, not in a linked worktree. The pre-commit hook runs
tests that call Git. In a linked worktree, Git exports `GIT_DIR` to the hook,
and two tests then change the configuration of the real repository.

The commits reach `main` after `metadoor` and `effektive-lang` pin version
0.15.0. Deno accepts that version from 2026-12-27 at 22:39 UTC.

## Units

| Unit | Files                                                        | Owner          |
| ---- | ------------------------------------------------------------ | -------------- |
| B1   | `src/ast.ts`, `readonly_data.ts`, `ambient_effects.ts`       | main session   |
| A1   | `src/rules/function_forms.ts`                                | Sonnet agent 1 |
| A2   | `src/rules/function_forms.ts`                                | Sonnet agent 1 |
| A5   | `src/rules/readonly_data.ts`                                 | Sonnet agent 2 |
| A6   | `src/rules/readonly_data.ts`                                 | Sonnet agent 2 |
| A3   | `src/rules/ambient_effects.ts`                               | Sonnet agent 3 |
| A4   | `src/rules/pure_module.ts`, `statement_forms.ts`, `ast.ts`   | Sonnet agent 3 |
| A7   | `examples/deno.json`, `tests/strict_profile_test.ts`, README | main session   |

The turn budget of each agent is not measured.

### A1. Refuse method signatures in types

Rule `function-forms`, domain files. Report each member of kind `method` in a
type literal or an interface body. Do not report a member in an ambient
declaration: `declare interface`, `declare module`, `declare global`, or
`declare namespace`. Accessor signatures stay with `no-oo`.

A name that repeats in one body is an overload. Its members keep the overload
report only.

- Message: `A method signature turns off the strict check of its parameters.`
- Hint: `Write a property that holds a function, such as`
  `` `readonly run: (x: T) => R`. ``

The fix rewrites the member as a readonly function property. It keeps the
optional marker, the type parameters, the parameters, and the comments inside
the signature. A computed key, or a member without a return type, gets no fix.

Fixture for the reason of the rule: with `feed(d: Animal): string`, `deno check`
accepts an implementation that takes a `Dog`. With the fixed form, it reports
TS2322.

### A2. Require a return type on an exported arrow

Rule `function-forms`, domain files. Report an arrow that a `const` holds and
the module exports, directly or through `export { name }`, when it has no return
type.

These forms are complete. The binding has a type annotation. The arrow has a
return type. The arrow directly returns an arrow that is complete.

- Message: `An exported arrow lacks a return type.`
- Hint: `Annotate the return type, so that the checks of the result can see it.`

There is no fix.

### A3. Report host modules of Node

Rule `no-ambient-effects`, domain and prelude files. Report an import
declaration that binds at least one value from a host module. A host module is
`node:` and one of these names, with an optional subpath such as
`node:fs/promises`: `child_process`, `cluster`, `dgram`, `dns`, `fs`, `http`,
`http2`, `https`, `inspector`, `net`, `os`, `process`, `readline`, `sqlite`,
`timers`, `tls`, `vm`, `worker_threads`.

`import type` and a declaration with only `type` specifiers stay allowed. Other
`node:` modules stay allowed, including `node:crypto`. Record that limit in the
README.

- Message: `` `node:process` reaches the host without a parameter. `` It names
  the module as the source writes it.
- Hint: `Import it in an adapter, and pass the capability as a parameter.`

### A4. Report a write to module state from a function

Rule `pure-module`, domain and prelude files. Report an assignment, an update,
or a `delete` inside a function when the target is a member expression and its
root name resolves to a binding of the module: a declaration or an import.

A parameter, a local binding, and a shadowed name stay allowed. A write at
module scope already reports as a statement, so it must not report twice. Move
`bindingOf` and the helpers that it needs from `statement_forms.ts` to `ast.ts`,
and change no behavior of `statement-forms`.

- Message: `A write to a module binding keeps state between calls.`
- Hint: `Return the new value, or take the state as a parameter.`

The rule does not follow an alias of the binding, and it does not see a mutating
method call. Record both limits in the README.

### A5. Report a bare Record and a mutable type on a module constant

Rule `readonly-data`. Report `Record<K, V>` in every position that the rule
covers today, unless it is the single argument of `Readonly<...>`. An imported
or local type named `Record` is not the built-in. A `Record` that is directly
the check type or the `extends` type of a conditional type holds no data.

- Message: `Record is mutable; data types use Readonly<Record<K, V>>.`
- Hint: `Rebuild the record with a spread instead of assigning to it.`
- Fix: wrap the reference in `Readonly<...>`.

In domain files, also open the data policy for the annotation of each
module-level `const`, exported or not. A constant that holds a function keeps
its present treatment.

### A6. Require readonly on a property that holds a function

Rule `readonly-data`. Delete the exemption for a property whose type is a
function type. The message and the fix are those of the other properties. The
parameters and the result inside the function type stay outside the policy.

### A7. Extend the compiler profile

Add `erasableSyntaxOnly`, `verbatimModuleSyntax`, and
`noPropertyAccessFromIndexSignature` to `examples/deno.json` and to the README
recipe. Add a case for each flag to `tests/strict_profile_test.ts`: TS1294,
TS1484, and TS4111.

## Acceptance

`deno task ci` exits 0 in the clone after the units are together. The scratch
counts of the report agree with the real rules, or the report gets a correction.
Run `deno lint` in each local project that loads the plugin from this path, and
record the new reports before the commits reach `main`.
