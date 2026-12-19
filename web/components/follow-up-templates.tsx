'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { saveTemplatesAction } from '@/lib/actions';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import { TEMPLATE_LANGUAGES, TEMPLATE_LABEL, TEMPLATE_LIMITS, templatesOrDefaults } from '@/lib/templates';
import type { FollowUpTemplates, TemplatesSaveResult } from '@/lib/templates';
import styles from './follow-up-templates.module.css';
import { Button, SETTING_ACTION } from '@/components/ui/button';

/**
 * The German and English follow-up messages, edited here and copied into a job's own field when
 * used. Nothing is sent from this page, and the placeholders are filled in on the job. Only the
 * fields the owner changed are held: a rejected save keeps them, and every other field follows what
 * the server has, so templates brought in by an import are not saved over with the starter text.
 */
export function FollowUpTemplatesForm({ initial }: { initial: FollowUpTemplates }) {
  const [stored, setStored] = useState(initial);
  const [received, setReceived] = useState(initial);
  if (received !== initial) {
    setReceived(initial);
    setStored(initial);
  }
  const [edits, setEdits] = useState<Record<string, string>>({});
  const submitted = useRef<FormData | null>(null);
  const [result, action, busy] = useActionState<TemplatesSaveResult | null, FormData>(async (previous, form) => {
    submitted.current = form;
    return keepDraft(saveTemplatesAction(previous, form), { ok: false, message: SAVE_FAILED, issues: {} });
  }, null);
  const issues = result && !result.ok ? result.issues : {};

  // A save answers with the stored, trimmed value; show that unless the owner typed more meanwhile.
  useEffect(() => {
    if (!result?.ok) return;
    setStored(templatesOrDefaults(result.value));
    setEdits((current) => Object.fromEntries(
      Object.entries(current).filter(([name, text]) => text !== submitted.current?.get(name)),
    ));
  }, [result]);

  const value = (language: keyof FollowUpTemplates, field: 'subject' | 'body') =>
    edits[`${language}.${field}`] ?? stored[language][field];
  const set = (language: keyof FollowUpTemplates, field: 'subject' | 'body', text: string) =>
    setEdits((current) => ({ ...current, [`${language}.${field}`]: text }));

  return (
    <form action={action} aria-busy={busy || undefined}>
      <div className="setting-body">
        <h2 id="templates-h">Follow-up templates</h2>
        <p>
          One message in each language. A job fills in who it is for and its link when you use a template; here you write
          the words. Use the placeholders <code>{'{company}'}</code>, <code>{'{role}'}</code> and <code>{'{link}'}</code>.
        </p>
        {result && !result.ok && <p role="alert" className="problem">{result.message}</p>}
        {result?.ok && <p role="status" className={styles.saved}>Saved.</p>}
        <div className={styles.languages}>
          {TEMPLATE_LANGUAGES.map((code) => (
            <fieldset key={code} className={styles.language}>
              <legend>{TEMPLATE_LABEL[code]}</legend>
              <label className="field">
                <span>Subject</span>
                <input
                  type="text"
                  name={`${code}.subject`}
                  value={value(code, 'subject')}
                  maxLength={TEMPLATE_LIMITS.subject}
                  aria-invalid={issues[`${code}.subject`] ? true : undefined}
                  onChange={(event) => set(code, 'subject', event.target.value)}
                />
                {issues[`${code}.subject`] && <p className="problem">{issues[`${code}.subject`]}</p>}
              </label>
              <label className="field">
                <span>Message</span>
                <textarea
                  name={`${code}.body`}
                  value={value(code, 'body')}
                  rows={8}
                  maxLength={TEMPLATE_LIMITS.body}
                  aria-invalid={issues[`${code}.body`] ? true : undefined}
                  onChange={(event) => set(code, 'body', event.target.value)}
                />
                {issues[`${code}.body`] && <p className="problem">{issues[`${code}.body`]}</p>}
              </label>
            </fieldset>
          ))}
        </div>
        <p className="hint">Templates are copied into a job’s message field. izipply never sends mail.</p>
      </div>
      <div className="setting-foot">
        <Button type="submit" className={SETTING_ACTION} disabled={busy}>{busy ? 'Saving…' : 'Save templates'}</Button>
      </div>
    </form>
  );
}
