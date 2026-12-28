// A server action that rejects (network, a 500) inside useActionState reaches the error boundary, which replaces the
// page and everything typed into the form. That shipped once, on Add job. keepDraft (web/lib/keep-draft.ts) answers a
// failed value instead, so the form stays and can be sent again.
export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      unguarded: 'A rejected action here unmounts the form and loses what was typed. Pass a function that returns keepDraft(action(...), failed) from web/lib/keep-draft.ts.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'useActionState') return;
        const [action] = node.arguments;
        if (!action) return;
        const inline = action.type === 'ArrowFunctionExpression' || action.type === 'FunctionExpression';
        if (!inline || !/\bkeepDraft\b/.test(context.sourceCode.getText(action))) context.report({ node: action, messageId: 'unguarded' });
      },
    };
  },
};
