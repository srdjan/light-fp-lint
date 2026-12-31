# Findings

Findings from real work with this plugin. An agent adds an entry when it uses
the plugin in a project and one of these is true:

- It suppressed a rule for a pattern that is correct.
- A rule reported correct code, or its hint did not help.
- A defect passed the lint, and a syntactic rule could have caught it.

Add the entry and commit it. Do not change a rule. The user approves each change
by the number of the entry.

## Entry format

Each entry has a heading with the next number and a short title. These fields
follow:

- **Status:** `proposed`, `approved`, `declined`, or `released` with the
  version.
- **Seen:** the date, the project, and the plugin version. Add a line for each
  later project instead of a new entry. Write `private project A` for a private
  repository, with one letter for each.
- **Observed:** the smallest code that shows the problem, and the report. This
  repository is public: write a new example, and do not copy project code.
- **Expected:** what the plugin should do.

## Review

A review happens on request. Propose a change when an entry has two projects, or
when the user asks for it. An approved change starts with a failing test in
`tests/`. After the user publishes the release, set the status to `released` and
move the version pin in the skills.

## Entries

### 1. `pure-module` reports a fixed lookup table

- **Status:** `released` in 0.15.0, from `3e60c0d`. An initializer can call a
  synchronous function that the same file declares. A call of an imported or a
  native function stays reported, with one report for each initializer. Of 204
  suppressions in three local projects, 35 become unnecessary: one in private
  project A, and none in `effektive-lang`, where the builders are imported.
- **Seen:** 2026-12-26, private project A (0.7.5), 11 suppressions of
  `pure-module`. Four of them are private identity sets, which are a different
  case.
- **Seen:** 2026-12-26, `effektive-lang` (0.8.2), 12 suppressions of
  `pure-module`.
- **Observed:** version 0.14.0 reports the call in this module:

  ```ts
  type Row = { readonly code: string; readonly rank: number };

  const buildTable = (codes: readonly string[]): readonly Row[] =>
    codes.map((code, rank) => ({ code: code, rank: rank }));

  export const TABLE = buildTable(["a", "b"]);
  ```

  The hint says to call the function from `main.ts`. The table is constant data,
  so each reader then needs a parameter for it.
- **Expected:** a decision. The rule is deliberate: an import runs nothing. One
  option is to permit a module-level call of a function that the same file
  declares, when every argument is a literal or a module constant. The other
  option is to keep the rule and document the pattern to use.

### 2. `module-forms` reports a JSON import, and its hint cannot compile

- **Status:** `released` in 0.15.0, from `e258bc7`.
- **Seen:** 2026-12-26, `hsx` (0.14.0), one report.
- **Observed:** version 0.14.0 reports a default import in this module:

  ```ts
  import data from "./data.json" with { type: "json" };

  export const version: string = data.version;
  ```

  The hint says to import the named export. A JSON module has only a default
  export, and `deno check` rejects a named import from it with TS1544.
- **Expected:** no report for a default import with `type: "json"`.

### 3. `readonly-data` reports a tuple in a conditional type test

- **Status:** `released` in 0.15.0, from `029a57b`.
- **Seen:** 2026-12-26, `hsx` (0.14.0), three type aliases.
- **Observed:** version 0.14.0 reports both tuples in this module:

  ```ts
  type IsNever<T> = [T] extends [never] ? true : false;
  ```

  The tuples hold no data. They stop the distribution of `T` over a union. The
  autofix writes `readonly [T] extends readonly [never]`, which has the same
  result and is harder to read.
- **Expected:** no report for a tuple in the check type or the `extends` type of
  a conditional type. The two branches stay in scope.

### 4. An adapter rejects although its type promises a `Result`

- **Status:** `released` in 0.15.0, from `9c48fc3`, as the rule
  `no-hidden-rejection`. It reports only an `await` of `Deno`, `fetch`, or
  `crypto`, in every function that declares the type. In 7355 local files, about
  540 awaits match the wider option, and most sampled calls already return a
  `Result`.
- **Seen:** 2026-12-26, a dev-team trial application (0.14.0), one file with
  four functions, from the full-stack template of the gotai skills.
- **Observed:** version 0.14.0 and `deno check` report nothing in this adapter:

  ```ts
  // @light-fp adapter
  type Result<E, A> =
    | { readonly _tag: "Ok"; readonly value: A }
    | { readonly _tag: "Err"; readonly error: E };

  export const readNote = async (
    path: string,
  ): Promise<Result<"unreadable", string>> => ({
    _tag: "Ok",
    value: await Deno.readTextFile(path),
  });
  ```

  For a file that does not exist, the promise rejects with `NotFound`. The
  caller handles `Err`, so its error page does not run.
- **Expected:** a decision. One option is a rule for adapter files: report an
  `await` outside a `try` in an exported function whose declared return type is
  `Promise<Result<...>>`. It also reports an `await` on a call that already
  returns a `Result`, because syntax does not show the type of the call. It
  misses the template, where the type comes from the port and not from the
  function. The other option is to keep this for the reviewer.

### 5. The `readonly-data` fix of `Array<T>[]` does not compile

- **Status:** `released` in 0.16.0, from `968e623`. The fix adds parentheses
  when `[]`, `["key"]`, or `?` follows the readonly type. The same defect was in
  `Array<Array<T>>`, `T[]["length"]`, and `[T[]?]`, and for tuples, so one
  change covers them.
- **Seen:** 2026-12-27, `light-fp-lint` (0.15.0), during work on the `Record`
  report. No project code had this form.
- **Observed:** `deno lint --fix` changes this type:

  ```ts
  export type A = { readonly xs: Array<string>[] };
  ```

  The result is `readonly readonly string[][]`. The compiler reports TS1354. Two
  fixes start at the same offset, and Deno applies both in one pass.
- **Expected:** `readonly (readonly string[])[]`.

### 6. A mapped type without `readonly` gives no report

- **Status:** `proposed`
- **Seen:** 2026-12-29, private project B (0.16.0), in a type that maps a union
  of names to numbers.
- **Observed:** version 0.16.0 reports `Record<Seat, number>`, but it reports
  nothing for the same type in this form:

  ```ts
  type Seat = "north" | "south";
  export type Scores = { [S in Seat]: number };
  ```

- **Expected:** a `readonly-data` report with the fix
  `{ readonly [S in Seat]: number }`. A mapped type over `keyof T` that has no
  modifier keeps the modifiers of `T`, so it needs a separate decision.

### 7. A list of components with different parameters needs a method signature

- **Status:** `proposed`
- **Seen:** 2026-12-29, `hsx` (0.16.0), one public type.
- **Observed:** `function-forms` reports `bind` here, and its autofix does not
  compile at the place where the value is used:

  ```ts
  type Params = Readonly<Record<string, string>>;
  export type Component = {
    bind(params: Params): string;
  };
  type Item = {
    readonly bind: (params: { readonly id: string }) => string;
  };
  export const list = (item: Item): readonly Component[] => [item];
  ```

  With `readonly bind: (params: Params) => string`, the compiler reports TS2322,
  because `Params` can lack `id`. The report is correct: the method signature
  turns off that check. The code checks the parameters at run time.
- **Expected:** a decision. One option is no change: the project records an
  exception with a reason. The other option is a hint that names this case.

### 8. Ambient `declare`, triple-slash/JSDoc `@ts-*`, layer-path encodings, and flat destructuring bypassed core rules

- **Status:** `approved`, landed in `3ecb96d` and `dff652c` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** version 0.16.0 treated `declare const fetch`, `declare class`,
  and `declare namespace` bindings as local shadows in `src/ast.ts`, missed
  `/// @ts-ignore` and `/** @ts-expect-error */` in `no-unsafe-cast`, missed
  percent-encoded or case-variant adapter paths in `src/layer.ts`, and missed
  flat destructured reads such as `const { parse } = JSON`,
  `const { reject } = Promise`, and `const { assign } = Object`.
- **Expected:** ignore ambient `declare` statements in value-binding queries,
  catch triple-slash and JSDoc `@ts-*` suppressions, normalize ASCII
  percent-encoding and case in layer classification, and report flat
  destructured reads of banned global members.

### 9. `no-hidden-rejection` missed wrapper expressions and post-`.catch()` chains

- **Status:** `approved`, landed in `e60f16d` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** version 0.16.0 stayed silent in `Promise<Result<...>>` functions
  on optional-chained or asserted host calls and on chains that add a
  one-argument `.then(...)` after `.catch(...)`:

  ```ts
  const a = await Deno?.readTextFile(path);
  const b = await fetch(url)!;
  const c = await fetch(url).catch(fallback).then((r) => r.json());
  ```

- **Expected:** unwrap `ChainExpression`, `TSAsExpression`,
  `TSSatisfiesExpression`, `TSTypeAssertion`, and `TSNonNullExpression`, and
  treat a rejection as handled only when the outermost unwrapped call handles
  it.

### 10. `prefer-type-for-data` autofix emitted invalid syntax on default exports and line comments

- **Status:** `approved`, landed in `e60f16d` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** `deno lint --fix` aborted with a syntax error on
  `export default interface Foo { readonly x: number }` (rewritten to invalid
  `export default type Foo = ...;`) and on
  `export interface Bar // note\n{ readonly x: number }` (stripping the line
  break so `= { ... };` fell inside the comment).
- **Expected:** report `export default interface` without offering a fix, and
  preserve any trailing line terminator before `=`.

### 11. `statement-forms` flagged loops in returning `switch` cases and missed multiline chains

- **Status:** `approved`, landed in `e60f16d` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** version 0.16.0 reported a returning `switch` case containing
  `for (const y of ys) { if (y === 0) continue; } return 1;`, and missed live
  mutations on formatted multiline chains (`state\n  .items.push(x)` inside
  `for (const x of state.items)`).
- **Expected:** stop unlabeled `break` at nested loops and nested `switch`, stop
  unlabeled `continue` at nested loops only, stop all jumps at nested
  function/static-block boundaries, and normalize read-chain names from AST
  identifiers rather than raw source slices.

### 12. `readonly-data` omitted fixes for `readonly T[][]` and missed curried exported arrows

- **Status:** `approved`, landed in `39b3a55` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** version 0.16.0 reported `readonly string[][]` with no autofix,
  and passed `export const f = (a: number) => (b: string[]): string[] => b;`
  without reporting mutable parameter or return types on the inner curried
  arrow.
- **Expected:** emit the inner array fix when the outer `TSArrayType` is already
  wrapped in `readonly`, and check curried exported arrow chains when the outer
  arrow omits a return type annotation.

### 13. `no-oo` missed computed string-literal keys and reported top-level `declare` forms

- **Status:** `approved`, landed in `39b3a55` for 0.17.0.
- **Seen:** 2026-12-31, `light-fp-lint` (0.16.0), during the 0.16.0 audit.
- **Observed:** version 0.16.0 missed
  `{ ["__proto__"]: {}, ["valueOf"]: () => 1 }` and
  `{ readonly ["valueOf"]: () => number }`, while reporting top-level ambient
  `declare interface`, `declare function`, and `declare enum` declarations.
- **Expected:** inspect computed string-literal keys while ignoring computed
  identifiers, and exempt top-level ambient `declare` declarations (while
  continuing to check non-ambient function overloads).

### 14. `no-ambient-effects` reports pure members that a pattern takes from `Math`

- **Status:** `approved` on 2026-12-31, for the release after 0.17.0.
- **Seen:** 2026-12-31, private project C (0.17.0), in a trial. The project does
  not use the plugin. Two modules take functions such as `max` and `sin` from
  `Math`.
- **Observed:** the rule reports the first line, but not the second line:

  ```ts
  export const { max, min } = Math;
  export const top = Math.max;
  ```

  The report is the same for `const { UTC } = Date`. The rule looks only at the
  object, because `const m = Math` gives access to `random`.
- **Expected:** for a pattern with only static keys and no rest element, report
  only the members that are effects, such as `random` and `now`. Continue to
  report a rest element and a computed key.
