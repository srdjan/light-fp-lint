import { ADAPTER, check, DOMAIN, fires, silent } from "./harness.ts";

const RESULT = `type Result<E, A> =
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "Err"; readonly error: E };
`;

const reader = (body: string): string =>
  `${RESULT}export const read = async (path: string): Promise<Result<string, string>> => {\n${body}\n};`;

const OK = `return { _tag: "Ok", value: text };`;
const ERR = `return { _tag: "Err", error: "unreadable" };`;

check("no-hidden-rejection", [
  {
    name: "a host await outside a try",
    source: reader(`const text = await Deno.readTextFile(path);\n${OK}`),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "the rule runs in the domain too",
    source: reader(`const text = await Deno.readTextFile(path);\n${OK}`),
    filename: DOMAIN,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a private function has a caller too",
    source:
      `const read = async (path: string): Promise<Result<string, string>> => ({ _tag: "Ok", value: await Deno.readTextFile(path) });`,
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a function declaration",
    source:
      `export async function read(path: string): Promise<Result<string, string>> { return ok(await Deno.readTextFile(path)); }`,
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a constructed command",
    source: reader(
      `const { stdout } = await new Deno.Command("git", { args: [path] }).output();\nreturn decode(stdout);`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "fetch and crypto",
    source: reader(
      `const answer = await fetch(path);\nconst text = await crypto.subtle.digest("SHA-256", bytes);\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection", 2),
  },
  {
    name: "a stream of a host API",
    source: reader(
      `const names: string[] = [];\nfor await (const entry of Deno.readDir(path)) names.push(entry.name);\nreturn { _tag: "Ok", value: names.join() };`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a try with only a finally",
    source: reader(
      `try { const text = await Deno.readTextFile(path); ${OK} } finally { close(); }`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "an await in the catch block",
    source: reader(
      `try { return parse(path); } catch { const text = await Deno.readTextFile(path); ${OK} }`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "an await in a try with a catch is fine",
    source: reader(
      `try { const text = await Deno.readTextFile(path); ${OK} } catch { ${ERR} }`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a chain that handles the rejection is fine",
    source: reader(
      `const one = await Deno.readTextFile(path).catch(() => "");\nreturn await Deno.readTextFile(path).then(JSON.parse).then(ok, err);`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a call that already returns a Result is fine",
    source: reader(`const text = await readNote(path);\nreturn text;`),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a function without a Result in its type can reject",
    source:
      `export const read = async (path: string): Promise<string> => await Deno.readTextFile(path);`,
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a callback inside the function is another function",
    source: reader(
      `return await handleThrow(async () => await Deno.readTextFile(path), String);`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a local binding is not the host API",
    source: reader(
      `const fetch = (url: string) => port.get(url);\nreturn await fetch(path);`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "declare const Deno does not shadow the host API",
    source:
      `declare const Deno: { readTextFile: (p: string) => Promise<string> };\n${
        reader(`const text = await Deno.readTextFile(path);\n${OK}`)
      }`,
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "an optional host chain outside a try",
    source: reader(`const text = await Deno?.readTextFile(path);\n${OK}`),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a host await wrapped in as",
    source: reader(
      `const text = await (fetch(path) as Promise<Response>);\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a host await wrapped in satisfies",
    source: reader(
      `const text = await (fetch(path) satisfies Promise<Response>);\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a host await wrapped in an angle-bracket type assertion",
    source: reader(
      `const text = await (<Promise<Response>>fetch(path));\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a host await with a non-null assertion",
    source: reader(`const text = await fetch(path)!;\n${OK}`),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a host await with nested wrappers",
    source: reader(`const text = await (Deno?.readTextFile(path)!);\n${OK}`),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a catch followed by a one-arg then can still reject",
    source: reader(
      `const text = await fetch(path).catch(fallback).then((r) => r.json());\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a two-arg then followed by a one-arg then can still reject",
    source: reader(
      `const text = await fetch(path).then(ok, err).then((r) => r.json());\n${OK}`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a for-await over a wrapped host stream",
    source: reader(
      `const names: string[] = [];\nfor await (const entry of Deno?.readDir(path)!) names.push(entry.name);\nreturn { _tag: "Ok", value: names.join() };`,
    ),
    filename: ADAPTER,
    expect: fires("no-hidden-rejection"),
  },
  {
    name: "a handled rejection wrapped in as is fine",
    source: reader(
      `const text = await (fetch(path).catch(() => null) as Promise<Response | null>);\n${OK}`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "an optional catch at the outermost call is fine",
    source: reader(
      `const text = await Deno.readTextFile(path)?.catch(() => "");\n${OK}`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a catch followed by a two-arg then handles rejection",
    source: reader(
      `const text = await fetch(path).catch(fallback).then(ok, err);\n${OK}`,
    ),
    filename: ADAPTER,
    expect: silent,
  },
  {
    name: "a non-null assertion inside a chain handled by catch is fine",
    source: reader(`const text = await fetch(path)!.catch(() => null);\n${OK}`),
    filename: ADAPTER,
    expect: silent,
  },
]);
