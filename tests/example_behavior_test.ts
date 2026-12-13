import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl, toFileUrl } from "@std/path";
import { createSignupStore } from "../examples/src/adapters/managed_effect.ts";
import { planProfileFetch } from "../examples/src/domain/api_orchestration.good.ts";
import {
  parseSignup,
  planSignup,
} from "../examples/src/domain/managed_effect.good.ts";
import { checkCompiler } from "./harness.ts";

for (
  const testCase of [
    {
      name: "an Error",
      cause: new Error("network unavailable"),
      message: "network unavailable",
    },
    {
      name: "an uninspectable cause",
      cause: Object.create(null),
      message: "Network request failed",
    },
  ] as const
) {
  Deno.test(`API example: ${testCase.name} becomes a Network result`, async () => {
    const planned = planProfileFetch(
      { request: () => Promise.reject(testCase.cause) },
      "token",
    );

    assertEquals(planned._tag, "Ok");
    if (planned._tag === "Err") return;

    assertEquals(await planned.value.run(), {
      _tag: "Err",
      error: { type: "Network", message: testCase.message },
    });
  });
}

Deno.test("signup rejects invalid input and invalid email", () => {
  const invalidInput = {
    _tag: "Err",
    error: { type: "InvalidInput" },
  } as const;
  assertEquals(parseSignup(null), invalidInput);
  assertEquals(parseSignup({ email: 4, roles: [] }), invalidInput);
  assertEquals(
    parseSignup({ email: "a@example.com", roles: [4] }),
    invalidInput,
  );
  assertEquals(
    parseSignup({ email: "a@example.com", displayName: null, roles: [] }),
    invalidInput,
  );
  assertEquals(parseSignup({ email: "invalid", roles: [] }), {
    _tag: "Err",
    error: { type: "InvalidEmail" },
  });
});

Deno.test("signup represents a missing display name as None", () => {
  assertEquals(parseSignup({ email: "a@example.com", roles: [] }), {
    _tag: "Ok",
    value: {
      _tag: "Ready",
      signup: {
        email: "a@example.com",
        displayName: { _tag: "None" },
        roles: [],
      },
    },
  });
});

Deno.test("signup planning copies roles and returns the same insert data", () => {
  const roles = ["member"];
  const parsed = parseSignup({
    email: "a@example.com",
    displayName: "Avery",
    roles,
  });
  assert(parsed._tag === "Ok");
  roles.push("admin");

  const expected = {
    _tag: "Some",
    value: {
      _tag: "InsertSignup",
      signup: {
        email: "a@example.com",
        displayName: { _tag: "Some", value: "Avery" },
        roles: ["member"],
      },
    },
  } as const;
  assertEquals(planSignup(parsed.value), expected);
  assertEquals(planSignup(parsed.value), expected);
});

Deno.test("signup adapter returns the stored ID and translates a driver failure", async () => {
  const parsed = parseSignup({ email: "a@example.com", roles: [] });
  assert(parsed._tag === "Ok");
  const planned = planSignup(parsed.value);
  assert(planned._tag === "Some");
  const store = createSignupStore();

  const stored = await store(planned.value);
  assertEquals(stored, { _tag: "Ok", value: { _tag: "Stored", id: 1 } });
  assert(stored._tag === "Ok");
  assertEquals(planSignup(stored.value), { _tag: "None" });
  assertEquals(await store(planned.value), {
    _tag: "Err",
    error: { type: "Driver", message: "Email already exists" },
  });
});

Deno.test("signup interpreter rejects an unhandled command variant", async () => {
  const adapter = new URL(
    "../examples/src/adapters/managed_effect.ts",
    import.meta.url,
  );
  const commandPath = "../domain/managed_effect.good.ts";
  const primitivesPath = "../domain/shared/primitives.ts";
  const commandModule = new URL(commandPath, adapter).href;
  const source = (await Deno.readTextFile(adapter))
    .replaceAll(primitivesPath, new URL(primitivesPath, adapter).href);
  const profile = fromFileUrl(
    new URL("../examples/deno.json", import.meta.url),
  );
  const accepted = await checkCompiler(
    source.replaceAll(commandPath, commandModule),
    profile,
  );
  assertEquals(accepted.ok, true, accepted.stderr);

  const extended = await Deno.makeTempFile({ suffix: ".ts" });
  try {
    await Deno.writeTextFile(
      extended,
      `export type { Signup, StoredSignup } from ${
        JSON.stringify(commandModule)
      };
import type { SignupCommand as InsertCommand } from ${
        JSON.stringify(commandModule)
      };
export type SignupCommand = InsertCommand | { readonly _tag: "DeleteSignup"; readonly id: number };\n`,
    );
    const rejected = await checkCompiler(
      source.replaceAll(commandPath, toFileUrl(extended).href),
      profile,
    );
    assertEquals(rejected.ok, false, rejected.stderr);
    assertStringIncludes(rejected.stderr, "TS2322");
    assertStringIncludes(rejected.stderr, "not assignable to type 'never'");
  } finally {
    await Deno.remove(extended);
  }
});
