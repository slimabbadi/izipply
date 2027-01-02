// @vitest-environment node
import rule from '../../eslint-rules/action-state-keeps-draft.mjs';
import { errors, tester } from './tester.mjs';

const unguarded = (code) => ({ code, errors: errors('unguarded', 1) });

tester.run('action-state-keeps-draft', rule, {
  valid: [
    'useActionState((previous, form) => keepDraft(save(previous, form), failed), null);',
    'useActionState(async (previous, form) => { mark(form); return keepDraft(save(previous, form), failed); }, null);',
  ],
  invalid: [
    unguarded('useActionState(saveAction, null);'),
    unguarded('useActionState(saveAction.bind(null, id), null);'),
    unguarded('useActionState((previous, form) => saveAction(previous, form), null);'),
  ],
});
