// The shared Button (web/components/ui/button.tsx) renders type="button" unless it gets a type, so a form whose
// only button is a plain <Button> does nothing when pressed. That shipped once: sign-in could not reach Google.
// The rule reports a <form> that holds a <Button> but no submit control. A native <button> without a type submits.
// A custom component inside the form may render the submit control, so name it here with a disable and a reason:
//   // eslint-disable-next-line jobfill/form-has-submit -- <which component submits>
import { staticString } from './util.mjs';

const nameOf = (element) => (element.name.type === 'JSXIdentifier' ? element.name.name : undefined);

function typeOf(element) {
  const attribute = element.attributes.find((item) => item.type === 'JSXAttribute' && item.name.name === 'type');
  if (!attribute) return element.attributes.some((item) => item.type === 'JSXSpreadAttribute') ? 'dynamic' : 'none';
  const value = attribute.value?.type === 'JSXExpressionContainer' ? attribute.value.expression : attribute.value;
  return staticString(value) ?? 'dynamic';
}

function submits(element) {
  const name = nameOf(element);
  const type = typeOf(element);
  if (name === 'Button') return type === 'submit' || type === 'dynamic';
  if (name === 'button') return type !== 'button' && type !== 'reset';
  if (name === 'input') return type === 'submit' || type === 'image' || type === 'dynamic';
  return false;
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      noSubmit: 'This form has no submit button: <Button> is type="button" by default. Add type="submit" to the one that sends it.',
    },
  },
  create(context) {
    const forms = [];
    return {
      JSXOpeningElement(node) {
        if (nameOf(node) === 'form') {
          forms.push({ node, button: false, submit: false });
          return;
        }
        const form = forms.at(-1);
        if (!form) return;
        if (nameOf(node) === 'Button') form.button = true;
        if (submits(node)) form.submit = true;
      },
      'JSXElement:exit'(node) {
        if (nameOf(node.openingElement) !== 'form') return;
        const form = forms.pop();
        if (form.button && !form.submit) context.report({ node: form.node, messageId: 'noSubmit' });
      },
    };
  },
};
