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

- **Status:** `proposed`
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
