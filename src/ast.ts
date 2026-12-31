// @light-fp adapter -- shared traversal over the Deno lint AST.
//
// The lint API exposes each node's child fields on its prototype. A rule that
// needs to enumerate all of a node's children (rather than visit named node
// types) iterates those prototype property names. Two rules used to implement
// that walk separately with slightly different key filters; this module is the
// single authority for the walk.

const SKIPPED_KEYS = new Set([
  "constructor",
  "parent",
  "type",
  "range",
  "loc",
]);

/**
 * The child values reachable from an AST node, in prototype-key order. The
 * skipped keys are metadata, not children: `parent` would cycle back up the
 * tree, and `type`/`range`/`loc` are scalars or plain positions with no AST
 * children of their own.
 */
export const childValuesOf = (value: unknown): readonly unknown[] => {
  if (typeof value !== "object" || value === null) return [];
  const prototype = Object.getPrototypeOf(value);
  if (prototype === null) return [];
  return Object.getOwnPropertyNames(prototype)
    .filter((key) => !SKIPPED_KEYS.has(key))
    .map((key) => Reflect.get(value, key));
};

/**
 * The entry that a lookup table holds under `key`. The key can come from the
 * linted file, so a name such as `toString` must not find `Object.prototype`.
 */
export const ownEntry = <T>(
  table: Readonly<Record<string, T>>,
  key: string,
): T | undefined => Object.hasOwn(table, key) ? table[key] : undefined;

export type SyntaxNode = Deno.lint.Node | Deno.lint.TSParameterProperty;

export const isNode = (value: unknown): value is SyntaxNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

/**
 * The member a member expression names statically: the property of a
 * non-computed `obj.name`, or a string-literal key of `obj["name"]`. A computed
 * member with a non-literal key names nothing this can know without running it.
 */
export const memberName = (
  node: Deno.lint.MemberExpression,
): string | undefined => {
  if (!node.computed) {
    return node.property.type === "Identifier" ? node.property.name : undefined;
  }
  return node.property.type === "Literal" &&
      typeof node.property.value === "string"
    ? node.property.value
    : undefined;
};

/** Static property name read by an object-pattern property (`{ a }`, `{ "a": b }`, `{ ["a"]: b }`). */
export const patternPropertyName = (
  property: Deno.lint.ObjectPattern["properties"][number],
): string | undefined => {
  if (property.type !== "Property") return undefined;
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name;
  }
  return property.key.type === "Literal" &&
      typeof property.key.value === "string"
    ? property.key.value
    : undefined;
};

export const destructuredMembersOf = (
  pattern: Deno.lint.Node,
  source: Deno.lint.Node | null | undefined,
  globalName: string,
  isBound: (node: Deno.lint.Identifier) => boolean,
): readonly { readonly node: Deno.lint.Property; readonly name: string }[] => {
  if (
    pattern.type !== "ObjectPattern" ||
    source?.type !== "Identifier" ||
    source.name !== globalName ||
    isBound(source)
  ) return [];
  const matches: {
    readonly node: Deno.lint.Property;
    readonly name: string;
  }[] = [];
  for (const property of pattern.properties) {
    if (property.type !== "Property") continue;
    const name = patternPropertyName(property);
    if (name !== undefined) matches.push({ node: property, name });
  }
  return matches;
};

const isPlainName = (text: string): boolean =>
  text.length > 0 &&
  [...text].every((char, index) =>
    (char >= "a" && char <= "z") || (char >= "A" && char <= "Z") ||
    char === "_" || char === "$" || (index > 0 && char >= "0" && char <= "9")
  );

const commentOrQuotedText =
  /\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`$\\]|\$(?!\{))*`/y;

const arraySlots = (text: string): readonly string[] => {
  if (!text.startsWith("[")) return [];
  const completedSlots: string[] = [];
  let depth = 1;
  let slot = "";
  for (let index = 1; index < text.length; index++) {
    const char = text.charAt(index);
    if ("/\"'`".includes(char)) {
      commentOrQuotedText.lastIndex = index;
      const token = commentOrQuotedText.exec(text)?.[0];
      if (token === undefined) return completedSlots;
      slot += token.startsWith("/") ? " " : token;
      index = commentOrQuotedText.lastIndex - 1;
      continue;
    }
    if ("[{(".includes(char)) depth++;
    if ("]})".includes(char)) depth--;
    if (depth === 0) return [...completedSlots, slot];
    if (char === "<") return completedSlots;
    if (depth === 1 && char === ",") {
      completedSlots.push(slot);
      slot = "";
    } else {
      slot += char;
    }
  }
  return completedSlots;
};

const slotNames = (slot: string): readonly string[] => {
  const text = slot.trim();
  if (text.startsWith("...")) return slotNames(text.slice(3));
  if (text.startsWith("[")) return arraySlots(text).flatMap(slotNames);
  const equals = text.indexOf("=");
  const name = equals === -1 ? text : text.slice(0, equals).trim();
  return isPlainName(name) ? [name] : [];
};

/**
 * The names that a binding pattern declares. A default value, a property key,
 * and a type annotation declare no name.
 *
 * Deno 2.9.8 drops every array-pattern element from the first hole on:
 * `[a, , b]` arrives as `[a]` and `[, b]` as `[]`. When `textOf` is given,
 * the names in the dropped slots are read from the pattern's source text.
 */
export const patternNames = (
  node: SyntaxNode | null,
  textOf?: (pattern: Deno.lint.ArrayPattern) => string,
): readonly string[] => {
  if (!node) return [];
  if (node.type === "Identifier") return [node.name];
  if (node.type === "AssignmentPattern") return patternNames(node.left, textOf);
  if (node.type === "RestElement") return patternNames(node.argument, textOf);
  if (node.type === "ArrayPattern") {
    const kept = node.elements.flatMap((element) =>
      patternNames(element, textOf)
    );
    if (textOf === undefined) return kept;
    const dropped = arraySlots(textOf(node).trim()).slice(node.elements.length);
    return [...kept, ...dropped.flatMap(slotNames)];
  }
  if (node.type === "ObjectPattern") {
    return node.properties.flatMap((property) =>
      patternNames(
        property.type === "Property" ? property.value : property,
        textOf,
      )
    );
  }
  if (node.type === "TSParameterProperty") {
    return patternNames(node.parameter, textOf);
  }
  return [];
};

/**
 * True for a nonempty object pattern whose every property is a plain shorthand
 * identifier (`{ a, b }`). Renames, defaults, rest, nested, and computed
 * properties make the pattern not flat.
 */
export const isFlatShorthandObjectPattern = (
  node: Deno.lint.ObjectPattern,
): boolean =>
  node.properties.length > 0 &&
  node.properties.every((property) =>
    property.type === "Property" && property.kind === "init" &&
    !property.computed && !property.method && property.shorthand &&
    property.key.type === "Identifier" && property.value.type === "Identifier"
  );

/** An identifier, or a chain of non-computed member reads such as `state.items`. */
export const isReadChain = (node: Deno.lint.Node): boolean =>
  node.type === "Identifier" ||
  (node.type === "MemberExpression" && !node.computed &&
    isReadChain(node.object));

/** The identifier at the root of a read chain. */
export const rootOf = (node: Deno.lint.Node): Deno.lint.Node =>
  node.type === "MemberExpression" ? rootOf(node.object) : node;

/** True when one of the binding patterns `patterns` declares `name`. */
const binds = (
  patterns: readonly (SyntaxNode | null)[],
  name: string,
): boolean => patterns.some((pattern) => patternNames(pattern).includes(name));

/**
 * The statements of a scope, with each exported declaration unwrapped. A
 * switch body is one scope, so a case sees the declarations of every case.
 */
const statementsOf = (node: SyntaxNode): readonly Deno.lint.Node[] => {
  if (node.type === "SwitchCase") {
    return node.parent.cases.flatMap((switchCase) => switchCase.consequent);
  }
  if (
    node.type !== "BlockStatement" && node.type !== "Program" &&
    node.type !== "TSModuleBlock"
  ) {
    return [];
  }
  return node.body.map((statement) =>
    (statement.type === "ExportNamedDeclaration" ||
        statement.type === "ExportDefaultDeclaration") && statement.declaration
      ? statement.declaration
      : statement
  );
};

type Binding = {
  readonly alias: Deno.lint.Node | undefined;
  readonly member?: string;
};

const isFunction = (
  node: SyntaxNode,
): node is
  | Deno.lint.FunctionDeclaration
  | Deno.lint.FunctionExpression
  | Deno.lint.ArrowFunctionExpression =>
  node.type === "FunctionDeclaration" ||
  node.type === "FunctionExpression" ||
  node.type === "ArrowFunctionExpression";

/**
 * The binding of `name` that `scope` declares. `alias` is the read chain of a
 * `const` bound to one, and undefined for any other binding. The result is
 * undefined when `scope` does not bind `name`. A `var` in a nested block
 * counts only in that block, not in the whole function: Deno's recommended
 * `no-var` rule refuses `var`.
 */
const bindingIn = (scope: SyntaxNode, name: string): Binding | undefined => {
  const other: Binding = { alias: undefined };
  if (isFunction(scope)) {
    return binds([scope.id, ...scope.params], name) ? other : undefined;
  }
  if (scope.type === "ClassExpression") {
    return binds([scope.id], name) ? other : undefined;
  }
  if (scope.type === "CatchClause") {
    return binds([scope.param], name) ? other : undefined;
  }
  const head =
    scope.type === "ForOfStatement" || scope.type === "ForInStatement"
      ? scope.left
      : scope.type === "ForStatement"
      ? scope.init
      : null;
  if (head?.type === "VariableDeclaration") {
    return binds(head.declarations.map((declarator) => declarator.id), name)
      ? other
      : undefined;
  }
  for (const statement of statementsOf(scope)) {
    if (statement.type === "VariableDeclaration") {
      for (const declarator of statement.declarations) {
        if (
          declarator.id.type === "Identifier" && declarator.id.name === name
        ) {
          const init = declarator.init;
          return statement.kind === "const" && init !== null &&
              isReadChain(init)
            ? { alias: init }
            : other;
        }
        if (
          declarator.id.type === "ObjectPattern" &&
          statement.kind === "const" && declarator.init !== null &&
          isReadChain(declarator.init) &&
          isFlatShorthandObjectPattern(declarator.id) &&
          declarator.id.properties.some((property) =>
            property.type === "Property" &&
            property.value.type === "Identifier" &&
            property.value.name === name
          )
        ) {
          return { alias: declarator.init, member: name };
        }
        if (binds([declarator.id], name)) return other;
      }
    }
    if (
      (statement.type === "FunctionDeclaration" ||
        statement.type === "ClassDeclaration" ||
        statement.type === "ImportDeclaration") &&
      binds(
        statement.type === "ImportDeclaration"
          ? statement.specifiers.map((specifier) => specifier.local)
          : [statement.id],
        name,
      )
    ) {
      return other;
    }
  }
  return undefined;
};

/** The nearest binding of `name` above `node`, with the scope that declares it. The result is undefined for a free name. */
export const bindingOf = (
  node: SyntaxNode,
  name: string,
): (Binding & { readonly scope: SyntaxNode }) | undefined => {
  if (
    node.type === "Program" || node.type === "Line" || node.type === "Block"
  ) {
    return undefined;
  }
  const binding = bindingIn(node.parent, name);
  return binding === undefined
    ? bindingOf(node.parent, name)
    : { ...binding, scope: node.parent };
};

export const localValueExport = (
  specifier: Deno.lint.ExportSpecifier,
): Deno.lint.Identifier | undefined => {
  const { parent, local } = specifier;
  return parent.source === null && parent.exportKind === "value" &&
      specifier.exportKind === "value" && local.type === "Identifier"
    ? local
    : undefined;
};

const collectBindings = (
  sourceCode: Deno.lint.SourceCode,
  addName: (scope: SyntaxNode, name: string) => void,
  includeTypeImports: boolean,
): void => {
  const visited = new Set<SyntaxNode>();
  const textOf = (pattern: Deno.lint.ArrayPattern): string =>
    sourceCode.getText(pattern);

  const add = (scope: SyntaxNode, pattern: SyntaxNode | null): void => {
    for (const name of patternNames(pattern, textOf)) {
      addName(scope, name);
    }
  };
  const isAmbientClass = (node: Deno.lint.ClassDeclaration): boolean =>
    node.declare || /^declare\b/.test(sourceCode.getText(node));

  const visit = (
    value: unknown,
    scope: SyntaxNode,
    variableScope: SyntaxNode,
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, scope, variableScope);
      return;
    }
    if (!isNode(value) || visited.has(value)) return;
    visited.add(value);

    switch (value.type) {
      case "ImportDeclaration":
        if (!includeTypeImports && value.importKind !== "value") break;
        for (const specifier of value.specifiers) {
          if (
            !includeTypeImports && specifier.type === "ImportSpecifier" &&
            specifier.importKind !== "value"
          ) continue;
          add(scope, specifier.local);
        }
        break;
      case "TSImportEqualsDeclaration":
        if (includeTypeImports || value.importKind === "value") {
          add(scope, value.id);
        }
        break;
      case "VariableDeclaration":
        if (!value.declare) {
          for (const declarator of value.declarations) {
            add(value.kind === "var" ? variableScope : scope, declarator.id);
          }
        }
        break;
      case "TSDeclareFunction":
        break;
      case "TSEnumDeclaration":
        if (!value.declare) add(scope, value.id);
        break;
      case "TSModuleDeclaration":
        if (value.declare) return;
        if (value.id.type === "Identifier") add(scope, value.id);
        break;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        if (value.type === "FunctionDeclaration") add(scope, value.id);
        scope = value;
        if (value.type !== "ArrowFunctionExpression") add(scope, value.id);
        for (const parameter of value.params) add(scope, parameter);
        variableScope = value.body ?? value;
        break;
      case "ClassDeclaration":
      case "ClassExpression":
        if (value.type === "ClassDeclaration" && isAmbientClass(value)) return;
        if (value.type === "ClassDeclaration") add(scope, value.id);
        scope = value;
        add(scope, value.id);
        break;
      case "CatchClause":
        scope = value;
        add(scope, value.param);
        break;
      case "SwitchStatement":
        visit(value.discriminant, scope, variableScope);
        scope = value;
        break;
      case "BlockStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
        scope = value;
        break;
      case "StaticBlock":
      case "TSModuleBlock":
        scope = value;
        variableScope = value;
        break;
    }

    for (const child of childValuesOf(value)) {
      visit(child, scope, variableScope);
    }
  };

  const ast = sourceCode.ast;
  visit(ast, ast, ast);
};

export const localBindings = (
  sourceCode: Deno.lint.SourceCode,
): ReadonlySet<string> => {
  const names = new Set<string>();
  collectBindings(sourceCode, (_scope, name) => names.add(name), true);
  return names;
};

const bindingQueries = new WeakMap<
  Deno.lint.Program,
  (node: Deno.lint.Identifier) => boolean
>();

export const valueBindingQuery = (
  sourceCode: Deno.lint.SourceCode,
): (node: Deno.lint.Identifier) => boolean => {
  const cached = bindingQueries.get(sourceCode.ast);
  if (cached !== undefined) return cached;
  const scopes = new WeakMap<SyntaxNode, Set<string>>();
  collectBindings(sourceCode, (scope, name) => {
    const names = scopes.get(scope) ?? new Set<string>();
    names.add(name);
    scopes.set(scope, names);
  }, false);
  const query = (node: Deno.lint.Identifier): boolean => {
    let child: SyntaxNode = node;
    while (
      child.type !== "Program" && child.type !== "Line" &&
      child.type !== "Block"
    ) {
      const parent: SyntaxNode = child.parent;
      if (
        (parent.type !== "SwitchStatement" || parent.discriminant !== child) &&
        scopes.get(parent)?.has(node.name)
      ) return true;
      child = parent;
    }
    return false;
  };
  bindingQueries.set(sourceCode.ast, query);
  return query;
};
