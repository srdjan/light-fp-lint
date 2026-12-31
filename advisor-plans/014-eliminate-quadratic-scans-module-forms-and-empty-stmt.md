# Plan 014: Eliminate quadratic scans in `module-forms` and `no-empty-statement`

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on. Touch
> only the files listed as in scope. If any STOP condition occurs, stop and
> report; do not improvise around it. When done, update the status row for this
> plan in `advisor-plans/README.md`, unless a reviewer says they maintain the
> index.
>
> **Drift check, run first**:
> `git diff 7fcd968 -- src/rules/module_forms.ts src/rules/no_empty_statement.ts tests/module_forms_test.ts tests/no_empty_statement_test.ts`
> If any in-scope file changed since this plan was written, compare the Current
> state excerpts against the live code. If they mismatch, stop and report.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `7fcd968` and `2026-12-31`

## Why this matters

Two lint rules currently exhibit quadratic `O(N^2)` runtime on large files:

1. `module-forms` (`src/rules/module_forms.ts:27-34,101`) rebuilds a `Set` of
   imported names by scanning all of `context.sourceCode.ast.body` inside
   **every** `ExportNamedDeclaration` — including `export const a = 1;` and
   `export function f() {}`, where `node.specifiers` is empty! On a 1,500-export
   file, this costs **45.07 ms** per run (`O(E * N)`).
2. `no-empty-statement` (`src/rules/no_empty_statement.ts:20-29`) runs
   `comments.reduce(...)` across every comment in the entire file for every
   inter-statement gap (`O(S * C)`), reallocating the masked string on each
   comment match. On a 1,500-statement / 1,500-comment file, this costs **15.33
   ms** per run — and because `no-empty-statement` runs in **every** layer
   (domain, prelude, and adapter), it affects every file in a repository.

Caching `importedNames` lazily once per file (skipping when
`node.specifiers.length === 0`) and binary-searching sorted comments in
`codeBetween` drops both hotspots to linear/log-linear time with identical
diagnostics.

## Current state

- `src/rules/module_forms.ts` (adapter module, 130 lines):
  - Lines 27–34:
    ```ts
    const importedNames = (): ReadonlySet<string> =>
      new Set(
        context.sourceCode.ast.body.flatMap((statement) =>
          statement.type === "ImportDeclaration"
            ? statement.specifiers.map((specifier) => specifier.local.name)
            : []
        ),
      );
    ```
  - Lines 90–120 (`ExportNamedDeclaration`): calls
    `const imported = importedNames();` unconditionally before
    `for (const specifier of node.specifiers)` even when
    `node.specifiers.length === 0`.
- `src/rules/no_empty_statement.ts` (adapter module, 136 lines):
  - Lines 17–29:
    ```ts
    const comments = context.sourceCode.getAllComments();

    /** The source text between two offsets, with each comment blanked out. */
    const codeBetween = (from: number, to: number): string =>
      comments.reduce(
        (masked, comment) =>
          comment.range[0] >= from && comment.range[1] <= to
            ? masked.slice(0, comment.range[0] - from) +
              " ".repeat(comment.range[1] - comment.range[0]) +
              masked.slice(comment.range[1] - from)
            : masked,
        context.sourceCode.text.slice(from, to),
      );
    ```
  - Note: `codeBetween(from, to)` is called in `reportHiddenCode`
    (`codeBetween(from, to).search(/\S/)`), `reportEmptyElse`
    (`/\belse\b/.exec(codeBetween(from, node.range[1]))`), and `SwitchCase`
    (`codeBetween(from, node.range[1]).indexOf(":")`). Every caller relies on
    the exact returned string length and character offsets matching
    `context.sourceCode.text.slice(from, to)` (comments replaced by equal-length
    spaces so offsets like `from + offset`, `from + found.index`, and
    `from + colon + 1` stay exact!).
  - **Strict-typing note (`tests/package_test.ts`)**: `src/mod.ts` is
    type-checked under `noUncheckedIndexedAccess: true` and
    `exactOptionalPropertyTypes: true`. Indexing `comments[mid]` or
    `comments[index]` returns `Deno.lint.Comment | undefined`; always narrow
    with an `undefined` check instead of assuming non-undefined.
- `tests/module_forms_test.ts` (183 lines) and
  `tests/no_empty_statement_test.ts` (162 lines) cover both rules.

## Commands you will need

| Purpose              | Command                                                                                          | Expected on success |
| -------------------- | ------------------------------------------------------------------------------------------------ | ------------------- |
| Typecheck            | `deno check src tests tools`                                                                     | Exits 0             |
| Focused tests        | `deno test -A tests/module_forms_test.ts tests/no_empty_statement_test.ts tests/package_test.ts` | All tests pass      |
| Lint/format check    | `deno fmt --check && deno lint`                                                                  | Exits 0             |
| Full CI verification | `deno task ci`                                                                                   | Exits 0             |

## Scope

**In scope, the only files/directories to modify:**

- `src/rules/module_forms.ts` - skip `importedNames` when
  `node.specifiers.length === 0` and lazily cache it once per file
- `src/rules/no_empty_statement.ts` - binary-search comments for `[from, to]`
  and build the masked string in one linear pass
- `tests/module_forms_test.ts` - add boundary/regression test (multiple
  `export { ... }` lists sharing cached imports + many declaration exports)
- `tests/no_empty_statement_test.ts` - add boundary/regression tests (multiple
  comments inside one gap, comments directly abutting `from`/`to`, comment
  partially overlapping `[from, to]` edge if ever encountered, exact range
  offsets for `else` / hidden semicolon after comments)

**Out of scope, do not touch even if related:**

- `src/rules/module_forms.ts` `isJsonImport` attribute key check (`CORR-08`,
  deferred to a separate rule-behavior approval)
- Any other rules or `src/ast.ts`

## Git/workflow guidance

- Branch name: local `main` (per `AGENTS.md`)
- Commit style: Conventional Commits, e.g.
  `perf(rules): cache imported names and binary-search comments`
- Do not push, open a PR, publish a package, or deploy.

## Steps

### Step 1: Optimize `src/rules/module_forms.ts`

1. Cache `importedNames` lazily inside `create(context)`:
   ```ts
   let cachedImported: ReadonlySet<string> | undefined;
   const importedNames = (): ReadonlySet<string> =>
     cachedImported ??= new Set(
       context.sourceCode.ast.body.flatMap((statement) =>
         statement.type === "ImportDeclaration"
           ? statement.specifiers.map((specifier) => specifier.local.name)
           : []
       ),
     );
   ```
2. In `ExportNamedDeclaration(node)`, after the `if (node.source)` early return,
   return early if `node.specifiers.length === 0` before calling
   `importedNames()`. (Even better: only call `importedNames()` if at least one
   `ExportSpecifier` has `nameOf(specifier.exported) !== "default"`, or call it
   once after checking `node.specifiers.length === 0` — both are `O(1)`
   amortized per file.)

**Verify**: `deno test -A tests/module_forms_test.ts` -> all tests pass.

### Step 2: Optimize `codeBetween` in `src/rules/no_empty_statement.ts`

1. Prepare a sorted view of `comments` (Deno emits `getAllComments()` in source
   order, and checking monotonicity in one linear pass or ensuring sorted order
   guarantees binary-search correctness even if a future runtime changes order):
   ```ts
   const rawComments = context.sourceCode.getAllComments();
   const isSorted = rawComments.every((comment, index) => {
     const prev = rawComments[index - 1];
     return prev === undefined || prev.range[0] <= comment.range[0];
   });
   const comments = isSorted
     ? rawComments
     : rawComments.toSorted((left, right) => left.range[0] - right.range[0]);
   ```
2. Implement `firstCommentAtOrAfter(offset: number): number` via standard
   lower-bound binary search on `comment.range[0] >= offset` (remember
   `noUncheckedIndexedAccess`: guard `const midComment = comments[mid];`):
   ```ts
   const firstCommentAtOrAfter = (offset: number): number => {
     let low = 0;
     let high = comments.length;
     while (low < high) {
       const mid = (low + high) >>> 1;
       const comment = comments[mid];
       if (comment !== undefined && comment.range[0] < offset) {
         low = mid + 1;
       } else {
         high = mid;
       }
     }
     return low;
   };
   ```
3. Rewrite `codeBetween(from: number, to: number): string`:
   - If `to <= from`, return `""`.
   - Start at `index = firstCommentAtOrAfter(from)`.
   - Fast path: if `comments[index]` is `undefined` or
     `comments[index].range[0] >= to`, return
     `context.sourceCode.text.slice(from, to)` directly with zero intermediate
     allocations!
   - Otherwise, assemble `parts: string[]` in a single forward pass with
     `cursor = from`:
     ```ts
     const text = context.sourceCode.text;
     const parts: string[] = [];
     let cursor = from;
     for (
       let index = firstCommentAtOrAfter(from);
       index < comments.length;
       index++
     ) {
       const comment = comments[index];
       if (comment === undefined || comment.range[0] >= to) break;
       if (comment.range[1] > to) continue;
       if (comment.range[0] > cursor) {
         parts.push(text.slice(cursor, comment.range[0]));
       }
       const start = Math.max(comment.range[0], cursor);
       if (comment.range[1] > start) {
         parts.push(" ".repeat(comment.range[1] - start));
         cursor = comment.range[1];
       }
     }
     if (cursor < to) parts.push(text.slice(cursor, to));
     return parts.join("");
     ```
   - Verify exact length invariant: `codeBetween(from, to).length === to - from`
     for all `from <= to`, and every comment with
     `comment.range[0] >= from && comment.range[1] <= to` is replaced with the
     exact same number of `" "` spaces at identical indices!

**Verify**:
`deno check src tests tools && deno test -A tests/no_empty_statement_test.ts tests/package_test.ts`
-> all tests pass (including `noUncheckedIndexedAccess` check in
`tests/package_test.ts`).

### Step 3: Add regression tests and measure before/after timing

1. In `tests/module_forms_test.ts`, add a test with multiple separate
   `export { a }; export { b };` lists alongside declaration exports verifying
   both imported re-exports are reported while local declaration exports stay
   silent.
2. In `tests/no_empty_statement_test.ts`, add tests covering:
   - Multiple consecutive comments before a hidden `;` (verifying exact reported
     `range` offset on the semicolon after the comments).
   - Multiple comments between `if (x) { run(); }` and `else ;` (verifying exact
     reported `range` starting at `else`).
   - Adjacent comments touching the start and end of a gap with no whitespace
     (`/* a *//* b */` and `/* a */;/* b */`).
3. Run a one-off timing verification (using a temporary script outside the repo
   or in-memory test) on a synthetic 1,500-export / 1,500-comment domain file
   confirming `module-forms` and `no-empty-statement` drop from ~45 ms / ~15 ms
   down to low single-digit milliseconds, then run
   `deno fmt --check && deno task ci`.

**Verify**: `deno task ci` exits 0 with 0 failures and synthetic benchmark shows
a clear speedup (well under 5 ms for each rule on 1,500 items).

## Test plan

- `tests/module_forms_test.ts`: multiple export lists + declaration exports.
- `tests/no_empty_statement_test.ts`: multi-comment gaps, adjacent comments,
  exact diagnostic `range` assertions after comments.
- Strict compiler check: `tests/package_test.ts` verifies
  `noUncheckedIndexedAccess: true`.
- Verification command: `deno task ci` -> exits 0.

## Done criteria

All must hold:

- [ ] `deno check src tests tools` exits 0
- [ ] `deno test -A tests/module_forms_test.ts tests/no_empty_statement_test.ts tests/package_test.ts`
      exits 0
- [ ] `deno task ci` exits 0
- [ ] No files outside the in-scope list are modified
- [ ] Diagnostics and ranges are 100% identical to before on all existing and
      new cases
- [ ] `advisor-plans/README.md` status row updated, unless reviewer owns the
      index

## STOP conditions

Stop and report back if:

- Current-state excerpts do not match `src/rules/module_forms.ts` or
  `src/rules/no_empty_statement.ts`.
- Any diagnostic range or message changes on existing tests.
- `tests/package_test.ts` fails under `noUncheckedIndexedAccess: true`.
- A step's verification fails twice after reasonable local correction.
- The fix requires touching out-of-scope files.

## Maintenance notes

- Do not remove the exact-length space-replacement property of `codeBetween`;
  `SwitchCase`, `reportHiddenCode`, and `reportEmptyElse` all add string offsets
  directly onto `from`.
