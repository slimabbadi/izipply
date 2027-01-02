'use client';

import { useEffect, useState } from 'react';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { launch } from '@shared/tasks';
import { Button } from '@/components/ui/button';
import { TEMPLATE_LABEL, TEMPLATE_LANGUAGES, fillTemplate, templateText } from '@/lib/templates';
import type { FollowUpTemplate, FollowUpTemplates, TemplateLanguage } from '@/lib/templates';
import styles from './interview-prep.module.css';

/** The language picked last, so the next message opens in it. */
const LANGUAGE_KEY = 'jobfill-follow-up-language';

/**
 * The saved follow-up message, filled in for one job and copied by hand: izipply never sends it. `filledIn` opens it
 * already filled in the language used last, German until one was.
 */
export function FollowUpMessage({ templates, values, talked, filledIn = false }: {
  templates: FollowUpTemplates;
  values: { company: string; role: string; link: string };
  filledIn?: boolean;
  /** Whether there was a conversation to thank them for. */
  talked: boolean;
}) {
  // Read once, when it opens in the browser: the Home row is only drawn after a press.
  const [start] = useState(() => {
    if (!filledIn) return null;
    const language = readStorage('local', LANGUAGE_KEY) === 'en' ? 'en' : 'de';
    return { language, text: fillTemplate(templates[language], values, { talked }) } as const;
  });
  const [language, setLanguage] = useState<TemplateLanguage | null>(start?.language ?? null);
  const [draft, setDraft] = useState<FollowUpTemplate>(start?.text ?? { subject: '', body: '' });
  /** The template text as it was filled in, to tell untouched from edited. */
  const [filled, setFilled] = useState<FollowUpTemplate | null>(start?.text ?? null);
  const [copied, setCopied] = useState(false);
  const [copyProblem, setCopyProblem] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

  const changed = filled
    ? draft.subject !== filled.subject || draft.body !== filled.body
    : draft.subject.trim() !== '' || draft.body.trim() !== '';

  const use = (next: TemplateLanguage) => {
    // Switching language replaces the fields, so an edited draft is only replaced with a yes.
    if (changed && !confirm(`Replace the message you edited with the ${TEMPLATE_LABEL[next]} template?`)) return;
    const text = fillTemplate(templates[next], values, { talked });
    writeStorage('local', LANGUAGE_KEY, next);
    setLanguage(next);
    setDraft(text);
    setFilled(text);
    setCopied(false);
    setCopyProblem(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(templateText(draft));
      setCopyProblem(false);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyProblem(true);
    }
  };

  return (
    <div className={styles.message}>
      <div className={styles.languages} role="group" aria-label="Template language">
        {TEMPLATE_LANGUAGES.map((code) => (
          <Button key={code} aria-pressed={language === code} onClick={() => use(code)}>
            {TEMPLATE_LABEL[code]}
          </Button>
        ))}
      </div>
      <p className="hint">
        {language
          ? 'Filled in from your Settings template. Edit it here; switching language asks first.'
          : 'Choose a language to fill in the template you saved in Settings.'}
      </p>
      <label className={styles.field}>
        <span>Subject</span>
        <input type="text" value={draft.subject} maxLength={200} onChange={(event) => setDraft((value) => ({ ...value, subject: event.target.value }))} />
      </label>
      <label className={styles.field}>
        <span>Message</span>
        <textarea rows={9} value={draft.body} maxLength={5_000} onChange={(event) => setDraft((value) => ({ ...value, body: event.target.value }))} />
      </label>
      <div className={styles.formFoot}>
        {copied && <p role="status" className={styles.saved}>Copied.</p>}
        {copyProblem && <p role="alert" className="problem">Couldn’t copy. Select the text and copy it yourself.</p>}
        <Button disabled={!language || !templateText(draft)} onClick={() => launch('copying the follow-up message', copy)}>Copy message</Button>
      </div>
    </div>
  );
}
