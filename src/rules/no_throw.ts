// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import {
  destructuredMembersOf,
  memberName,
  valueBindingQuery,
} from "../ast.ts";
import { isDomain } from "../layer.ts";

/**
 * Banning `try` alongside `throw` is what removes the need for any return-type
 * analysis. A function that can neither throw nor catch can only report failure
 * as a value, and `deno check` propagates that value's type from there. The
 * promise spellings follow: `Promise.reject` throws, `.finally` is hidden
 * cleanup, and a `.catch` that a later link continues is a hidden try. A
 * `.catch` as the last link of a chain stays allowed.
 */
export const noThrow: Deno.lint.Rule = {
  create(context) {
    if (!isDomain(context.filename, context.sourceCode)) return {};

    const isBound = valueBindingQuery(context.sourceCode);
    const reportPromiseReject = (node: Deno.lint.Node): void => {
      context.report({
        node,
        message: "`Promise.reject` is a throw that the next await raises.",
        hint:
          "Resolve with an err value, and put the failure in the return type.",
      });
    };

    return {
      MemberExpression(node) {
        if (node.object.type !== "Identifier") return;
        if (node.object.name !== "Promise" || isBound(node.object)) return;
        if (memberName(node) !== "reject") return;
        reportPromiseReject(node);
      },

      VariableDeclarator(node) {
        for (
          const { node: property, name } of destructuredMembersOf(
            node.id,
            node.init,
            "Promise",
            isBound,
          )
        ) {
          if (name === "reject") reportPromiseReject(property);
        }
      },

      AssignmentExpression(node) {
        for (
          const { node: property, name } of destructuredMembersOf(
            node.left,
            node.right,
            "Promise",
            isBound,
          )
        ) {
          if (name === "reject") reportPromiseReject(property);
        }
      },

      CallExpression(node) {
        if (node.callee.type !== "MemberExpression") return;
        const member = memberName(node.callee);
        if (member === "finally") {
          context.report({
            node,
            message: "A `.finally` call is cleanup that runs out of sight.",
            hint: "Do the cleanup in an adapter.",
          });
        }
        const continued = node.parent.type === "MemberExpression" &&
          node.parent.object === node;
        if (member === "catch" && continued) {
          context.report({
            node,
            message:
              "A `.catch` in the middle of a chain is a try block that later links do not see.",
            hint:
              "Move the catch to the last link, or convert the rejection to a Result in the prelude.",
          });
        }
      },

      ThrowStatement(node) {
        context.report({
          node,
          message:
            "Domain code reports failure as a value, not as an exception.",
          hint:
            'Return `err({ _tag: "..." })`, and wrap genuinely throwing calls with handleThrow at the boundary.',
        });
      },

      TryStatement(node) {
        context.report({
          node,
          message:
            "Domain code has nothing to catch, because nothing in it throws.",
          hint:
            "Move the try into the prelude's handleThrow or into an adapter, and match on the Result it returns.",
        });
      },
    };
  },
};
