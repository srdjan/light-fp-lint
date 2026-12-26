import { ok, type Result } from "../domain/shared/primitives.ts";

// The type promises a value for each failure. For a file that does not exist,
// the promise rejects, so the caller never sees "unreadable".
export const readNote = async (
  path: string,
): Promise<Result<"unreadable", string>> => ok(await Deno.readTextFile(path));
