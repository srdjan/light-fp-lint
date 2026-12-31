// @light-fp adapter -- a lint rule adapts Deno's visitor API: it reports through a
// void callback and is driven by mutation it does not own.
import { isDomain } from "../layer.ts";

const LINE_SUPPRESSION = /^\/*\s*@ts-(ignore|expect-error|nocheck)\b/;
const BLOCK_SUPPRESSION = /^\**\s*@ts-(ignore|expect-error|nocheck)\b/;

const CAST_HINT =
  "Annotate the declaration, narrow the value, or put the brand cast beside its local brand declaration.";

const isBrandMarker = (member: Deno.lint.Node): boolean => {
  if (
    member.type !== "TSPropertySignature" || !member.readonly || member.optional
  ) {
    return false;
  }
  const type = member.typeAnnotation?.typeAnnotation;
  return type?.type === "TSTypeOperator" && type.operator === "unique" &&
    type.typeAnnotation.type === "TSSymbolKeyword";
};

const localBrandNames = (ast: Deno.lint.Program): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const statement of ast.body) {
    const node = statement.type === "ExportNamedDeclaration"
      ? statement.declaration
      : statement;
    if (
      node?.type === "TSTypeAliasDeclaration" &&
      node.typeAnnotation.type === "TSIntersectionType" &&
      node.typeAnnotation.types.some((part) =>
        part.type === "TSTypeLiteral" && part.members.some(isBrandMarker)
      )
    ) {
      names.add(node.id.name);
    }
  }
  return names;
};

const declaresType = (node: Deno.lint.Node, name: string): boolean => {
  switch (node.type) {
    case "ExportNamedDeclaration":
      return node.declaration !== null && declaresType(node.declaration, name);
    case "TSTypeAliasDeclaration":
    case "TSInterfaceDeclaration":
    case "TSEnumDeclaration":
    case "ClassDeclaration":
    case "ClassExpression":
    case "TSModuleDeclaration":
      return node.id?.type === "Identifier" && node.id.name === name;
    default:
      return false;
  }
};

const shadowsBrand = (scope: Deno.lint.Node, name: string): boolean => {
  if (
    "typeParameters" in scope &&
    scope.typeParameters?.params.some((parameter) =>
      parameter.name.name === name
    )
  ) return true;
  if (scope.type === "BlockStatement" || scope.type === "TSModuleBlock") {
    return scope.body.some((statement) => declaresType(statement, name));
  }
  if (scope.type === "SwitchStatement") {
    return scope.cases.some((branch) =>
      branch.consequent.some((statement) => declaresType(statement, name))
    );
  }
  return scope.type === "ClassExpression" && declaresType(scope, name);
};

const targetName = (typeNode: Deno.lint.Node): string | undefined => {
  if (typeNode.type !== "TSTypeReference") return undefined;
  const name = typeNode.typeName;
  if (name.type === "Identifier") return name.name;
  return undefined;
};

const isConstAssertion = (typeNode: Deno.lint.Node): boolean =>
  targetName(typeNode) === "const";

/**
 * `light-fp/no-unsafe-cast` reports `as`, angle-bracket casts, `!`, `any`, and
 * comments that start with `@ts-ignore`, `@ts-expect-error`, or `@ts-nocheck`.
 * Allows `as const` and an assertion to a local brand used by smart constructors.
 */
export const noUnsafeCast: Deno.lint.Rule = {
  create(context) {
    if (!isDomain(context.filename, context.sourceCode)) return {};

    const brands = localBrandNames(context.sourceCode.ast);

    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const pattern = comment.type === "Line"
            ? LINE_SUPPRESSION
            : BLOCK_SUPPRESSION;
          const match = pattern.exec(comment.value);
          if (!match) continue;
          context.report({
            range: comment.range,
            message: `\`@ts-${match[1]}\` switches the type checker off.`,
            hint:
              "The gate depends on `deno check` proving what the linter cannot. Fix the type instead.",
          });
        }
      },

      TSAsExpression(node) {
        if (isConstAssertion(node.typeAnnotation)) return;
        const name = targetName(node.typeAnnotation);
        if (
          name && brands.has(name) &&
          !context.sourceCode.getAncestors(node).some((scope, index, scopes) =>
            (scope.type !== "SwitchStatement" ||
              scope.discriminant !== (scopes[index + 1] ?? node)) &&
            shadowsBrand(scope, name)
          )
        ) return;
        context.report({
          node,
          message:
            "A cast overrules the type checker, which is what makes a brand forgeable.",
          hint: CAST_HINT,
        });
      },

      TSTypeAssertion(node) {
        context.report({
          node,
          message: "Angle-bracket casts overrule the type checker.",
          hint: CAST_HINT,
        });
      },

      TSNonNullExpression(node) {
        context.report({
          node,
          message: "`!` asserts a value is present without proving it.",
          hint:
            "Narrow with a check, or return `err(...)` when the value is missing.",
        });
      },

      TSAnyKeyword(node) {
        context.report({
          node,
          message: "`any` disables checking for everything it touches.",
          hint:
            "Use `unknown` and narrow it, so the parse happens once and explicitly.",
        });
      },
    };
  },
};
