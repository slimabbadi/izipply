'use client';

import { launch } from '@shared/tasks';
import { useState } from 'react';
import { useNotice } from './notice';
import { saveSortingSettingsAction } from '@/lib/actions';
import type { JudgeName } from '@/lib/db/schema';
import type { Sorting, SortingSaveResult } from '@/lib/judge';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import { RULE_LIMITS, WATCH_KINDS, type RuleField, type WordRules } from '@/lib/word-rules';
import styles from './sorting-settings.module.css';
import { Button, SETTING_ACTION } from '@/components/ui/button';

const WATCH_LABEL = {
  rejection: 'Rejection',
  interview: 'Interview',
  offer: 'Offer',
  received: 'Application received',
} as const;

const toText = (rules: WordRules): Record<RuleField, string> => ({
  rejection: rules.watch.rejection.join('\n'),
  interview: rules.watch.interview.join('\n'),
  offer: rules.watch.offer.join('\n'),
  received: rules.watch.received.join('\n'),
  excludePhrases: rules.excludePhrases.join('\n'),
  ignoreSenders: rules.ignoreSenders.join('\n'),
});

type Draft = Record<RuleField, string> & { judge: JudgeName; wordMatching: boolean };

/**
 * Which model reads replies, whether the phrase lists do too, and the owner's own phrases. At least
 * one of the two always sorts. Only what the owner changed is held, so a page refresh from the
 * worker doesn't wipe a half-typed list.
 */
export function SortingSettings({ initial, judges }: { initial: Sorting; judges: { name: JudgeName; label: string }[] }) {
  const notice = useNotice();
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [result, setResult] = useState<SortingSaveResult | null>(null);
  const [busy, setBusy] = useState(false);

  const stored: Draft = { ...toText(initial.wordRules), judge: initial.judge, wordMatching: initial.wordMatchingEnabled };
  const draft: Draft = { ...stored, ...edits };
  // A model whose key is gone isn't on offer, and word matching sorts in its place.
  const judge = judges.some((j) => j.name === draft.judge) ? draft.judge : 'words';
  const noModel = judges.every((j) => j.name === 'words');
  const modelOff = judge === 'words';
  const wordMatching = modelOff || draft.wordMatching;
  const issues = result && !result.ok ? (result.issues ?? {}) : {};
  const edit = (change: Partial<Draft>) => setEdits((current) => ({ ...current, ...change }));

  async function save() {
    const sent = edits;
    const lines = (field: RuleField) => draft[field].split('\n');
    setBusy(true);
    setResult(null);
    const saved = await keepDraft<SortingSaveResult>(
      saveSortingSettingsAction({
        judge,
        wordMatchingEnabled: wordMatching,
        wordRules: {
          watch: Object.fromEntries(WATCH_KINDS.map((kind) => [kind, lines(kind)])),
          excludePhrases: lines('excludePhrases'),
          ignoreSenders: lines('ignoreSenders'),
        },
      }),
      { ok: false, message: SAVE_FAILED },
    );
    setBusy(false);
    setResult(saved);
    if (!saved.ok) return;
    // What was saved now comes from the server; anything typed since stays.
    setEdits((current) => Object.fromEntries(
      Object.entries(current).filter(([field, value]) => value !== sent[field as keyof Draft]),
    ));
    notice('Sorting settings saved.');
  }

  const list = (field: RuleField, label: string, placeholder: string) => (
    <label className="field">
      <span>{label}</span>
      <textarea
        name={field}
        rows={4}
        value={draft[field]}
        placeholder={placeholder}
        spellCheck={false}
        aria-invalid={issues[field] ? true : undefined}
        onChange={(event) => edit({ [field]: event.target.value })}
      />
      {issues[field] && <span className="problem">{issues[field]}</span>}
    </label>
  );

  return (
    <form
      aria-busy={busy || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        launch('saving the sorting settings', save);
      }}
    >
      <div className="setting-body">
        <h2 id="judge-h">Sorting replies</h2>
        <p>
          An AI model reads each email that names a company on your list and decides what it is. Its text is sent to
          the model’s provider. With word matching also on, it checks every answer, flags the reply when it reads it
          differently, and decides if the model can’t be reached. With word matching off, such an email is left
          unsorted.
        </p>
        <p>
          Mail that names no company on your list is never sent to a model. Word matching reads it on this server to
          find past applications, even with the switch off.
        </p>
        <div className={styles.sorters}>
          <label className="field">
            <span>AI model</span>
            <select
              name="judge"
              value={judge}
              aria-describedby="sorter-hint"
              onChange={(event) => edit({ judge: event.target.value as JudgeName })}
            >
              {judges.map((j) => (
                <option key={j.name} value={j.name} disabled={j.name === 'words' && !wordMatching}>
                  {j.name === 'words' ? 'Off' : j.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.switch}>
            <input
              type="checkbox"
              role="switch"
              name="wordMatching"
              checked={wordMatching}
              disabled={modelOff}
              aria-describedby="sorter-hint"
              onChange={(event) => edit({ wordMatching: event.target.checked })}
            />
            <span>Word matching</span>
          </label>
        </div>
        <p id="sorter-hint" className="hint">
          {noModel
            ? 'No AI model is set up, so word matching stays on. To use Jev, add TYPESAFE_API_KEY to web/.env.local and restart.'
            : modelOff
              ? 'Word matching stays on while the AI model is off.'
              : wordMatching
                ? 'At least one of the two stays on.'
                : 'The AI model is sorting alone. Turn word matching on to switch the model off.'}
        </p>

        <h3 className={styles.group}>Watch phrases</h3>
        <p className="hint">
          One phrase per line, added to the built-in German and English ones. Upper case, umlauts and punctuation don’t
          matter. Up to {RULE_LIMITS.items} lines in each list. Word matching uses them.
        </p>
        <div className={styles.lists}>
          {list('rejection', WATCH_LABEL.rejection, 'we filled the role internally')}
          {list('interview', WATCH_LABEL.interview, 'pick a slot')}
          {list('offer', WATCH_LABEL.offer, 'welcome to the team')}
          {list('received', WATCH_LABEL.received, 'your profile reached us')}
        </div>

        <h3 className={styles.group}>Exceptions</h3>
        <div className={styles.lists}>
          {list('excludePhrases', 'Exclude phrases', 'coding challenge')}
          {list('ignoreSenders', 'Ignore senders or domains', 'news@example.com\nexample.org')}
        </div>
        <p className="hint">
          Word matching skips an excluded phrase. Mail from an ignored sender or domain is never filed or sent to a
          model. Changes apply to emails sorted after you save.
        </p>
        {result && !result.ok && <p role="alert" className="problem">{result.message}</p>}
      </div>
      <div className="setting-foot">
        <Button type="submit" className={SETTING_ACTION} disabled={busy}>{busy ? 'Saving…' : 'Save sorting settings'}</Button>
      </div>
    </form>
  );
}
