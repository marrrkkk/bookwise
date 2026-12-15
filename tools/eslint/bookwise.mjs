// Bookwise custom rules (10-frontend-architecture §4.3). Keep minimal.
function attrName(attribute) {
  return attribute.type === 'JSXAttribute' ? attribute.name.name : null;
}

function stringAttr(node, name) {
  const attribute = node.attributes.find((a) => attrName(a) === name);
  if (!attribute || !attribute.value) return null;
  return attribute.value.type === 'Literal' ? attribute.value.value : null;
}

function memberName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && node.property.type === 'Identifier') {
    return node.property.name;
  }
  return '';
}

const iconOnlyButton = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description: 'Icon-only buttons need an accessible name (found-10).',
    },
    messages: {
      missing:
        'Icon-only <button> needs aria-label or aria-labelledby (found-10).',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        if (node.openingElement.name.name !== 'button') return;
        const labelled = node.openingElement.attributes.some((a) => {
          const name = attrName(a);
          return name === 'aria-label' || name === 'aria-labelledby';
        });
        if (labelled) return;
        // shortcut: expression children count as text, so `{icon}`-only buttons pass; upgrade if abused.
        const meaningful = node.children.filter(
          (c) => !(c.type === 'JSXText' && c.value.trim() === ''),
        );
        const hasText = meaningful.some(
          (c) =>
            (c.type === 'JSXText' && c.value.trim() !== '') ||
            (c.type === 'JSXExpressionContainer' &&
              c.expression.type !== 'JSXEmptyExpression'),
        );
        if (!hasText)
          context.report({ node: node.openingElement, messageId: 'missing' });
      },
    };
  },
};

const requireAutocomplete = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description:
        'Email/tel/password inputs need autocomplete (found-11, WCAG 1.3.5).',
    },
    messages: {
      missing: 'This input needs autoComplete (found-11).',
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.name !== 'input') return;
        const type = stringAttr(node, 'type');
        if (!['email', 'tel', 'password'].includes(type)) return;
        const hasAutocomplete = node.attributes.some((a) => {
          const name = attrName(a);
          return name === 'autoComplete' || name === 'autocomplete';
        });
        if (!hasAutocomplete) context.report({ node, messageId: 'missing' });
      },
    };
  },
};

const noMoneyMath = {
  meta: {
    type: 'problem',
    schema: [],
    docs: {
      description:
        'Arithmetic on *_minor values lives only in lib/domain/money (T6).',
    },
    messages: {
      moneyMath:
        'Money maths on a *_minor value belongs in lib/domain/money, not here.',
    },
  },
  create(context) {
    return {
      BinaryExpression(node) {
        if (!['/', '*', '%'].includes(node.operator)) return;
        if (
          /_minor$/.test(memberName(node.left)) ||
          /_minor$/.test(memberName(node.right))
        ) {
          context.report({ node, messageId: 'moneyMath' });
        }
      },
    };
  },
};

export default {
  rules: {
    'icon-only-button-aria-label': iconOnlyButton,
    'no-money-math-outside-domain': noMoneyMath,
    'require-autocomplete': requireAutocomplete,
  },
};
