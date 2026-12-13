---
title: Zig explicitness rules - Plan
type: feat
date: 2026-12-13
---

# Zig explicitness rules - Plan

## Goal

Extend seven existing rules so that domain TypeScript follows two Zig
principles: no hidden control flow, and one way to do each thing. The scope is
P1 to P6, P8, and D5 from
[the proposal](2026-12-13-zig-explicitness-rules-proposal.md). That proposal is
the specification. It gives each reported shape, the examples, the diagnostic
messages, and the hints. This plan gives the order, the files, the checks, and
the budgets.

The scope has four choices from the user. P3 belongs to `no-oo`, so it also runs
in the prelude. P6 allows a `.catch` that is the last link of a chain. D5 adds
`call`, `apply`, and `bind` to `function-forms`. D7 adds `deno fmt --check` to
the README gate table, with no rule. P7, P9, D6, and D8 are out of scope.

## Constraints

Each unit is one local commit on `main`. The pre-commit hook runs `deno task ci`
on the staged snapshot. Another session also works in this tree. Each unit
stages only its own files, with explicit paths.

The work adds no rule ID and no option. Each new shape extends a visitor that
the rule already has, where one exists. Each diagnostic uses the message and the
hint from the proposal.

`metadoor` loads `../light-fp-lint/src/mod.ts` with no version pin. Each commit
here therefore changes the `metadoor` lint result at once. `metadoor` already
fails `deno lint` at its commit `6a7a32075`. It has 170 `light-fp` diagnostics:
130 `readonly-data` and 40 `no-unsafe-cast`. The baseline is in the ignored file
`demos/zig-rules/metadoor-baseline.json`. One `deno lint` run over `metadoor`
took 13.9 seconds. This plan does not edit `metadoor`.

## Test procedure

Each rule has a table of cases in its test file. The `check(rule, cases)`
function in `tests/harness.ts` runs the exported plugin through
`Deno.lint.runPlugin`. It counts only the diagnostics of the rule under test.
Therefore the existing `type-forms` overload cases stay valid after unit Z3.

Each unit follows these steps in this order:

1. Add the cases. Give each reported shape one case that fires the stated number
   of times. Give each shape at least one valid neighbor that stays silent. Add
   one adapter case that stays silent. Add one prelude case that matches the
   layer table in the README.
2. Run `deno test -A` on the test file. Each new firing case must fail with
   "expected N ... got 0". This failure shows the gap.
3. Change the rule. Run the test file again. Every case must pass.
4. Update the README section of the rule.
5. Run `deno task ci`.

## Execution

The units run one after another, because they share `README.md` and
`tests/rules_test.ts`. Opus sends each unit to one Sonnet subagent with the unit
text and the proposal section. Each subagent returns the changed files, the
check results, and the open issues. Opus reads the diff line by line, runs the
unit checks, and makes the commit. Opus does unit Z8. The wait for a unit was
not measured.

| Unit | Proposal          | Files                                                    | Size   | Turn budget |
| ---- | ----------------- | -------------------------------------------------------- | ------ | ----------- |
| Z1   | P1                | `src/rules/declaration_forms.ts`, its test, `README.md`  | small  | 20          |
| Z2   | P8                | `src/rules/statement_forms.ts`, its test, `README.md`    | small  | 20          |
| Z3   | P2 and D5         | `src/rules/function_forms.ts`, its test, `README.md`     | medium | 35          |
| Z4   | P4 shape 3        | `src/rules/record_forms.ts`, its test, `README.md`       | small  | 20          |
| Z5   | P3, P4 shapes 1-2 | `src/rules/no_oo.ts`, `tests/rules_test.ts`, `README.md` | medium | 30          |
| Z6   | P5                | `src/rules/ambient_effects.ts`, `tests/rules_test.ts`    | small  | 20          |
| Z7   | P6                | `src/rules/no_throw.ts`, `tests/rules_test.ts`           | small  | 25          |
| Z8   | D7, checks        | `README.md`, ignored files in `demos/zig-rules/`         | small  | Opus        |

Units Z6 and Z7 also change `README.md`. The test file of a restriction rule is
`tests/<rule>_test.ts`, with underscores.

The restriction tables in the README have a ZTS code column. The codes come from
the `zts-model-1` catalog, `docs/ts-restrictions.md` in `_TEAMOK/ZTTP`. That
catalog gives ZTS001 to refused syntax, such as overloads (line 110), decorators
(line 113), and `async` with `await` (line 134). It gives ZTS201 to a member
that the runtime does not hold, such as `Object.create` (line 250). The catalog
has no row for `using`.

### Z1. Refuse `using` and `await using`

Report each `VariableDeclaration` whose `kind` is `"using"` or `"await using"`,
in every position. Firing cases: `using` in a function body, `await using` in an
`async` function body, and `using` in a `for...of` head. Each fires once. Silent
neighbor: `const r = make();`. Add a README table row with code ZTS001. Replace
the code with "acquire and release the resource in an adapter".

### Z2. Refuse `for await...of`

Report each `ForOfStatement` whose `await` is `true`. Firing case:
`for await (const x of xs)` in an `async` function fires once. Silent neighbor:
`for (const x of xs)`. Add a README table row with code ZTS001. Replace the code
with "read the stream in an adapter, and pass an array to the domain".

### Z3. Refuse overloads, and `call`, `apply`, and `bind`

P2 has three shapes. Shape 1: each `TSDeclareFunction` whose `declare` is
`false` and that has no ambient ancestor. An overload list with two signatures
and one implementation fires twice. Shape 2: the second and each later
`TSCallSignatureDeclaration` in one type body. Shape 3: the second and each
later `TSMethodSignature` with `kind` `"method"` and the same key in one type
body. Silent neighbors: `declare function f(): T;`, one call signature, and two
methods with different keys.

D5 reports each `CallExpression` whose callee is a `MemberExpression` with the
member name `call`, `apply`, or `bind`. Use `memberName` in `src/ast.ts`, so
that `g["apply"](u)` also fires. Firing cases: `g.call(u)`, `g.apply(u, [])`,
`g.bind(u)`, and `Object.prototype.hasOwnProperty.call(o, k)`. Each fires once.
Silent neighbors: `apply(g, u)` and a field read `g.call` with no call. D5
diagnostic: "`.apply` is a second spelling of a direct call." The message names
the matched member. Hint: "Call the function directly, use an arrow for partial
application, or use `Object.hasOwn`."

Add README rows: overloads with ZTS001, and the three members with ZTS201.

### Z4. Refuse prototype installation through `Object`

Add `create`, `setPrototypeOf`, `defineProperty`, and `defineProperties` to the
`Object` member list in `record-forms`. That list already holds `assign`,
`freeze`, and `isFrozen`. Its message says that the member "mutates or freezes a
record in place". The four new members get the proposal message instead:
"`Object.create` builds a record with a hidden parent", with the matched member
name. Each firing case fires once. Silent neighbor: `Object.keys(o)`. Add README
rows with ZTS201.

### Z5. Refuse conversion hooks, accessor signatures, and `__proto__`

Extend the `Property` visitor in `no-oo` and add signature visitors. P3 reports
the keys `valueOf`, `toString`, `toJSON`, and `then`. P4 shape 2 reports the key
`__proto__`. Both match a non-computed `Identifier` key or a string `Literal`
key. They match a `Property` only when its parent is an `ObjectExpression`. P3
also reports a `TSPropertySignature` or `TSMethodSignature` with one of the four
keys, in a type literal or a non-ambient interface. P4 shape 1 reports a
`TSMethodSignature` whose `kind` is `"get"` or `"set"`, outside an ambient
declaration.

Firing cases: `{ then: 1 }`, `{ "toJSON": f }`, a type member
`valueOf(): number`, `{ __proto__: base }`, and a type `get x(): number`. Each
fires once. A prelude file with `{ then: 1 }` fires once. Silent neighbors:
`const { then } = x;`, `x.then(f)`, and `{ thenBranch: 1 }`. Update the README
`no-oo` section.

### Z6. Report `import.meta`

Report each `MetaProperty` whose `meta.name` is `"import"`. Firing cases:
`import.meta.url` and `import.meta.main` in a domain file and in a prelude file.
Each fires once. Silent neighbor: `new.target` in a function. Update the README
`no-ambient-effects` section. Also update the `ambient-names` sentence that
lists `import.meta`, so that it names `no-ambient-effects`.

### Z7. Report promise rejection, `.finally`, and a continued `.catch`

Shape 1 reports `Promise.reject` when `Promise` is unbound. Use the binding
check that `src/rules/ambient_names.ts` uses. Shape 2 reports each `.finally`
call. Shape 3 reports a `.catch` call that is the `object` of a parent
`MemberExpression`.

Firing cases, each with one diagnostic: `Promise.reject(e)`, `p.finally(f)`, and
`p.catch(f).then(g)`. `p.catch(f).catch(h)` also fires once, for the first
`.catch`. Silent neighbors: `p.then(g).catch(f)`, `return p.catch(f);`,
`await p.catch(f)`, and a local `Promise` binding. A prelude case stays silent,
because `no-throw` does not run in the prelude. Update the README `no-throw`
section. Update the "What the gate guarantees" bullet on `throw` and `try`.

### Z8. Document the format check, and verify the whole change

Add `deno fmt --check` as a fourth row to the gate table in "What the gate
guarantees". Change "Use the three checks together" to name four checks. This
covers D7.

Then run three checks. Record each result in `demos/zig-rules/`:

1. CLI fixture. Write one domain file under `/tmp` with each new shape. Run
   `deno lint --json` with the plugin. Expect exit 1 and the exact multiset of
   rule IDs. Run one clean control file, and expect exit 0.
2. Examples. Run `deno task examples:lint`. The expectations in
   `tests/example_expectations.ts` must not change. A text search found no new
   shape in the domain examples.
3. `metadoor` delta. Run `deno lint --json` in `metadoor`. Compare the count for
   each rule with the baseline. List each new diagnostic by rule and file. The
   known D5 count is 3. The other counts need to be measured.

## Definition of done

Units Z1 to Z7 are in seven commits. Each commit has a firing case that failed
before the change and passed after it. `deno task ci` passes at each commit. Z8
is one commit with the README change. Its three check results are in the ignored
`demos/zig-rules/` folder. The user receives the `metadoor` delta and decides on
any `metadoor` change.
