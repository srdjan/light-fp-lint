// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { layerOf } from "../layer.ts";

const isFunctionMember = (member: Deno.lint.Node): boolean => {
  if (
    member.type === "TSMethodSignature" ||
    member.type === "TSCallSignatureDeclaration" ||
    member.type === "TSConstructSignatureDeclaration"
  ) return true;
  if (member.type !== "TSPropertySignature") return false;
  return member.typeAnnotation?.typeAnnotation.type === "TSFunctionType";
};

/**
 * An interface whose members are all functions describes a capability port, which
 * is what interfaces are for here. One that carries data should be a type, so it
 * composes into unions and intersections.
 */
export const preferTypeForData: Deno.lint.Rule = {
  create(context) {
    if (layerOf(context.filename, context.sourceCode) === "adapter") return {};

    return {
      TSInterfaceDeclaration(node) {
        if (
          node.declare ||
          context.sourceCode.getAncestors(node).some((ancestor) =>
            ancestor.type === "TSModuleDeclaration"
          )
        ) return;

        const members = node.body.body;
        if (members.length === 0) return;
        if (members.every(isFunctionMember)) return;

        // `extends` has no type-alias equivalent that preserves the same
        // declaration-merging behavior, so report it without offering a rewrite.
        const extendsClause = node.extends ?? [];
        if (extendsClause.length > 0) {
          context.report({
            node: node.id,
            message: "An interface holding data should be a type.",
            hint:
              "Replace `extends` with an intersection: `type A = B & { ... }`.",
          });
          return;
        }

        // TypeScript forbids `export default type`, so report default-exported
        // interfaces without offering a syntactically invalid rewrite.
        if (node.parent.type === "ExportDefaultDeclaration") {
          context.report({
            node: node.id,
            message: "An interface holding data should be a type.",
            hint:
              "Export a named `type` alias instead; TypeScript does not allow `export default type`.",
          });
          return;
        }

        context.report({
          node: node.id,
          message: "An interface holding data should be a type.",
          hint:
            "Interfaces here describe capability ports; data is a `type` so it composes into unions.",
          fix: (fixer) => {
            const text = context.sourceCode.getText(node);
            const opening = node.body.range[0] - node.range[0];
            // `interface Name<T> {` becomes `type Name<T> = {`, and the
            // declaration gains the trailing semicolon a type alias needs.
            const beforeBody = text.slice(0, opening).replace(
              /^interface\s+/,
              "type ",
            );
            const head = beforeBody.trimEnd();
            const trailing = beforeBody.slice(head.length);
            const separator = /[\r\n\u2028\u2029]/.test(trailing)
              ? `${trailing}= `
              : " = ";
            const body = text.slice(opening);
            return fixer.replaceText(node, `${head}${separator}${body};`);
          },
        });
      },
    };
  },
};
