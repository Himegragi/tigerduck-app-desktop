function normalizeLabel(text) {
  return text.trim().replace(/\s+/g, " ");
}

const inertElements = new Set(["script", "style", "template"]);

export function noHardcodedCatalogLabels(catalogs) {
  const keysByLabel = new Map();
  for (const catalog of catalogs) {
    for (const [key, value] of Object.entries(catalog)) {
      if (typeof value !== "string") continue;
      const label = normalizeLabel(value);
      if (!/\p{L}/u.test(label)) continue;
      const keys = keysByLabel.get(label) ?? new Set();
      keys.add(key);
      keysByLabel.set(label, keys);
    }
  }

  return {
    meta: {
      type: "problem",
      messages: {
        catalogLabel: "Use a translation key for {{label}}: {{keys}}.",
      },
    },
    create(context) {
      function isVisibleChild(node) {
        if (node.parent.type !== "JSXElement" && node.parent.type !== "JSXFragment") return false;
        return !context.sourceCode.getAncestors(node).some((ancestor) =>
          ancestor.type === "JSXElement" && inertElements.has(ancestor.openingElement.name.name));
      }

      function check(node, text) {
        const label = normalizeLabel(text);
        const keys = keysByLabel.get(label);
        if (keys) {
          context.report({
            node,
            messageId: "catalogLabel",
            data: { label: JSON.stringify(label), keys: [...keys].sort().join(", ") },
          });
        }
      }

      function checkExpression(expression) {
        if (expression.type === "Literal" && typeof expression.value === "string") {
          check(expression, expression.value);
        } else if (expression.type === "TemplateLiteral" && expression.expressions.length === 0) {
          check(expression, expression.quasis[0].value.cooked);
        } else if (expression.type === "ConditionalExpression") {
          checkExpression(expression.consequent);
          checkExpression(expression.alternate);
        } else if (expression.type === "LogicalExpression") {
          if (expression.operator !== "&&") checkExpression(expression.left);
          checkExpression(expression.right);
        }
      }

      return {
        JSXText(node) {
          if (isVisibleChild(node)) check(node, node.value);
        },
        JSXExpressionContainer(node) {
          if (isVisibleChild(node)) checkExpression(node.expression);
        },
      };
    },
  };
}
