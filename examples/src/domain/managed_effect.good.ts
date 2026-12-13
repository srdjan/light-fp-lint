import { err, ok, type Result } from "./shared/primitives.ts";

type Maybe<A> =
  | { readonly _tag: "None" }
  | { readonly _tag: "Some"; readonly value: A };

export type Signup = {
  readonly email: string;
  readonly displayName: Maybe<string>;
  readonly roles: readonly string[];
};

type ReadySignup = { readonly _tag: "Ready"; readonly signup: Signup };
export type StoredSignup = { readonly _tag: "Stored"; readonly id: number };

type SignupError =
  | { readonly type: "InvalidInput" }
  | { readonly type: "InvalidEmail" };

export type SignupCommand = {
  readonly _tag: "InsertSignup";
  readonly signup: Signup;
};

export function parseSignup(input: unknown): Result<SignupError, ReadySignup> {
  if (
    typeof input !== "object" || input === null || !("email" in input) ||
    !("roles" in input)
  ) {
    return err({ type: "InvalidInput" });
  }

  const email = input.email;
  const inputRoles = input.roles;
  const displayName = "displayName" in input ? input.displayName : undefined;
  if (
    typeof email !== "string" || !Array.isArray(inputRoles) ||
    ("displayName" in input && typeof displayName !== "string")
  ) {
    return err({ type: "InvalidInput" });
  }

  const roles: readonly unknown[] = [...inputRoles];
  if (!roles.every((role) => typeof role === "string")) {
    return err({ type: "InvalidInput" });
  }
  const parts = email.split("@");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return err({ type: "InvalidEmail" });
  }

  return ok({
    _tag: "Ready",
    signup: {
      email: email,
      displayName: typeof displayName === "string"
        ? { _tag: "Some", value: displayName }
        : { _tag: "None" },
      roles: roles,
    },
  });
}

export function planSignup(
  state: ReadySignup | StoredSignup,
): Maybe<SignupCommand> {
  return state._tag === "Ready"
    ? { _tag: "Some", value: { _tag: "InsertSignup", signup: state.signup } }
    : { _tag: "None" };
}
