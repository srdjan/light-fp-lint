import type {
  Signup,
  SignupCommand,
  StoredSignup,
} from "../domain/managed_effect.good.ts";
import {
  causeMessage,
  handleThrow,
  type Result,
} from "../domain/shared/primitives.ts";

type DriverError = { readonly type: "Driver"; readonly message: string };

export function createSignupStore(): (
  command: SignupCommand,
) => Promise<Result<DriverError, StoredSignup>> {
  const rows = new Map<
    string,
    { readonly id: number; readonly signup: Signup }
  >();

  function insertSignup(signup: Signup): Promise<StoredSignup> {
    if (rows.has(signup.email)) {
      return Promise.reject(new Error("Email already exists"));
    }
    const id = rows.size + 1;
    rows.set(signup.email, { id, signup });
    return Promise.resolve({ _tag: "Stored", id });
  }

  return (command) => {
    switch (command._tag) {
      case "InsertSignup":
        return handleThrow(
          () => insertSignup(command.signup),
          (cause) => ({
            type: "Driver",
            message: causeMessage(cause, "Signup driver failed"),
          }),
        );
    }
    const remaining: never = command._tag;
    return remaining;
  };
}
