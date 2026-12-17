import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { launch } from '@/lib/tasks';
import { updateWorkHistory } from '@/lib/store';
import { cleanWorkHistory } from '@/lib/work-history';
import type { EducationEntry, ExperienceEntry, Profile } from '@/lib/types';
import { Icon } from '@/ui/icons';

interface HistoryNotice {
  text: string;
  undo?: () => Promise<void>;
}

interface Props {
  profile: Profile;
  experience: ExperienceEntry[];
  education: EducationEntry[];
}

const emptyExperience = (): ExperienceEntry => ({
  title: '', company: '', location: '', startMonth: '', endMonth: '', current: false, description: '',
});

const emptyEducation = (): EducationEntry => ({
  school: '', degree: '', field: '', startMonth: '', endMonth: '', years: '', grade: '',
});

const experienceName = (entry: ExperienceEntry) => entry.title || entry.company || 'this job';
const educationName = (entry: EducationEntry) => entry.school || entry.degree || 'this education entry';

function monthText(value: string): string {
  const [year, month] = value.split('-');
  return year && month ? `${month}/${year}` : '';
}

function dateRange(startMonth: string, endMonth: string, current = false): string {
  const from = monthText(startMonth);
  const to = current ? 'Present' : monthText(endMonth);
  return [from, to].filter(Boolean).join(' – ');
}

function insertNewest<T extends { startMonth: string }>(list: T[], entry: T, current: boolean): T[] {
  if (current) return [entry, ...list];
  const at = list.findIndex((other) => {
    const otherCurrent = 'current' in other && (other as { current?: boolean }).current === true;
    if (otherCurrent) return false;
    if (!entry.startMonth) return !other.startMonth;
    if (!other.startMonth) return false;
    return other.startMonth < entry.startMonth;
  });
  if (at < 0) return [...list, entry];
  return [...list.slice(0, at), entry, ...list.slice(at)];
}

export function WorkHistoryPanels({ profile, experience: storedExperience, education: storedEducation }: Props) {
  const [experience, setExperience] = useState(storedExperience);
  const [education, setEducation] = useState(storedEducation);
  const [notices, setNotices] = useState<HistoryNotice[]>([]);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const experienceRef = useRef(experience);
  experienceRef.current = experience;
  const educationRef = useRef(education);
  educationRef.current = education;

  useEffect(() => { setExperience(storedExperience); }, [storedExperience]);
  useEffect(() => { setEducation(storedEducation); }, [storedEducation]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  function pushNotice(notice: HistoryNotice) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const undo = notice.undo;
    const shown: HistoryNotice = undo
      ? {
          ...notice,
          undo: async () => {
            clearTimeout(timer);
            timers.current.delete(timer!);
            await undo();
          },
        }
      : notice;
    timer = setTimeout(() => {
      timers.current.delete(timer!);
      setNotices((current) => current.filter((item) => item !== shown));
    }, 10_000);
    timers.current.add(timer);
    setNotices((current) => [shown, ...current]);
  }

  async function saveExperience(next: ExperienceEntry[]) {
    const cleaned = cleanWorkHistory({ experience: next, education: educationRef.current }).experience;
    const previous = experienceRef.current;
    experienceRef.current = cleaned;
    setExperience(cleaned);
    try {
      await updateWorkHistory({ experience: cleaned });
    } catch (error) {
      experienceRef.current = previous;
      setExperience(previous);
      throw error;
    }
  }

  async function saveEducation(next: EducationEntry[]) {
    const cleaned = cleanWorkHistory({ experience: experienceRef.current, education: next }).education;
    const previous = educationRef.current;
    educationRef.current = cleaned;
    setEducation(cleaned);
    try {
      await updateWorkHistory({ education: cleaned });
    } catch (error) {
      educationRef.current = previous;
      setEducation(previous);
      throw error;
    }
  }

  async function removeExperience(index: number) {
    const previous = experienceRef.current;
    const removed = previous[index];
    if (!removed) return;
    setNotices([]);
    await saveExperience(previous.filter((_, i) => i !== index));
    pushNotice({
      text: `Removed ${experienceName(removed)}.`,
      undo: async () => {
        const list = [...experienceRef.current];
        list.splice(Math.min(index, list.length), 0, removed);
        await saveExperience(list);
      },
    });
  }

  async function removeEducation(index: number) {
    const previous = educationRef.current;
    const removed = previous[index];
    if (!removed) return;
    setNotices([]);
    await saveEducation(previous.filter((_, i) => i !== index));
    pushNotice({
      text: `Removed ${educationName(removed)}.`,
      undo: async () => {
        const list = [...educationRef.current];
        list.splice(Math.min(index, list.length), 0, removed);
        await saveEducation(list);
      },
    });
  }

  return (
    <>
      <ExperienceSection
        entries={experience}
        profile={profile}
        onSave={async (next) => {
          setNotices([]);
          await saveExperience(next);
        }}
        onRemove={removeExperience}
      />
      <EducationSection
        entries={education}
        profile={profile}
        onSave={async (next) => {
          setNotices([]);
          await saveEducation(next);
        }}
        onRemove={removeEducation}
      />
      {notices.length > 0 && (
        <div className="toast-area" role="status">
          {notices.map((notice, index) => (
            <div className="toast" key={index}>
              {notice.text}
              {notice.undo && (
                <button
                  type="button"
                  onClick={() => {
                    const undo = notice.undo!;
                    setNotices((current) => current.filter((item) => item !== notice));
                    launch('undoing the history change', async () => {
                      try {
                        await undo();
                      } catch (error) {
                        console.error('izipply: could not undo the history change:', error);
                        setNotices((current) => [{ text: 'Couldn’t undo that change. Try again.' }, ...current]);
                      }
                    });
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function EntryControls({
  label,
  index,
  count,
  onMove,
  onEdit,
  onRemove,
}: {
  label: string;
  index: number;
  count: number;
  onMove: (index: number, delta: number) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="actions">
      <button className="btn quiet" type="button" onClick={onEdit} aria-label={`Edit ${label}`}>Edit</button>
      <button className="btn quiet" type="button" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label={`Move ${label} up`}>Move up</button>
      <button className="btn quiet" type="button" disabled={index === count - 1} onClick={() => onMove(index, 1)} aria-label={`Move ${label} down`}>Move down</button>
      <button className="btn quiet danger" type="button" onClick={onRemove} aria-label={`Remove ${label}`}>Remove</button>
    </div>
  );
}

interface ExperienceProps {
  entries: ExperienceEntry[];
  profile: Profile;
  onSave: (next: ExperienceEntry[]) => Promise<void>;
  onRemove: (index: number) => Promise<void>;
}

function ExperienceSection({ entries, profile, onSave, onRemove }: ExperienceProps) {
  const [editor, setEditor] = useState<{ index: number | null; draft: ExperienceEntry } | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  function attempt(work: () => Promise<void>, failure: string) {
    setProblem('');
    setBusy(true);
    work()
      .then(() => setProblem(''))
      .catch((error) => {
        console.error('izipply: could not save work experience:', error);
        setProblem(failure);
      })
      .finally(() => setBusy(false));
  }

  function move(index: number, delta: number) {
    const to = index + delta;
    if (to < 0 || to >= entries.length) return;
    const next = [...entries];
    const [entry] = next.splice(index, 1);
    if (entry) next.splice(to, 0, entry);
    attempt(() => onSave(next), 'Couldn’t save the new order. Try again.');
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    const cleaned = cleanWorkHistory({ experience: [editor.draft] }).experience[0];
    if (!cleaned) {
      setProblem('Add a job title or company first.');
      return;
    }
    const next = editor.index === null
      ? insertNewest(entries, cleaned, cleaned.current)
      : entries.map((entry, index) => (index === editor.index ? cleaned : entry));
    attempt(async () => {
      await onSave(next);
      setEditor(null);
    }, 'Couldn’t save this job. Try again.');
  }

  const draft = editor?.draft;
  const setDraft = (patch: Partial<ExperienceEntry>) => editor && setEditor({ ...editor, draft: { ...editor.draft, ...patch } });
  const canStart = !entries.length && !editor && (!!profile.currentCompany?.trim() || !!profile.currentTitle?.trim());

  return (
    <section className="panel" aria-labelledby="work-history-h">
      <h3 id="work-history-h">Work experience</h3>
      <p className="muted small">
        The jobs you list on application forms, newest first. It stays in this browser and in your local backups, and is
        never synced.
      </p>
      {entries.length === 0 && !editor && <p className="hint">No jobs added yet.</p>}
      {entries.length > 0 && (
        <ul className="answers">
          {entries.map((entry, index) => (
            <li key={`${index}-${entry.title}-${entry.company}`} className="answer">
              {editor?.index === index && draft ? (
                <ExperienceForm draft={draft} setDraft={setDraft} onSubmit={save} onCancel={() => setEditor(null)} busy={busy} />
              ) : (
                <>
                  <div>
                    <strong>{entry.title || 'Untitled role'}</strong>
                    {(entry.company || entry.location) && (
                      <p className="small muted">{[entry.company, entry.location].filter(Boolean).join(' · ')}</p>
                    )}
                    {dateRange(entry.startMonth, entry.endMonth, entry.current) && (
                      <p className="small muted">{dateRange(entry.startMonth, entry.endMonth, entry.current)}</p>
                    )}
                  </div>
                  <EntryControls
                    label={experienceName(entry)}
                    index={index}
                    count={entries.length}
                    onMove={move}
                    onEdit={() => { setProblem(''); setEditor({ index, draft: { ...entry } }); }}
                    onRemove={() => attempt(() => onRemove(index), 'Couldn’t remove this job. Try again.')}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {editor?.index === null && draft && (
        <ExperienceForm draft={draft} setDraft={setDraft} onSubmit={save} onCancel={() => setEditor(null)} busy={busy} />
      )}
      {problem && <p className="problem" role="status">{problem}</p>}
      {!editor && (
        <div className="actions">
          <button className="btn" type="button" onClick={() => { setProblem(''); setEditor({ index: null, draft: emptyExperience() }); }}>
            <Icon name="plus" />Add experience
          </button>
          {canStart && (
            <button
              className="btn quiet"
              type="button"
              onClick={() => {
                setProblem('');
                setEditor({
                  index: null,
                  draft: {
                    ...emptyExperience(),
                    title: profile.currentTitle ?? '',
                    company: profile.currentCompany ?? '',
                    location: profile.location ?? '',
                  },
                });
              }}
            >
              Start from your current job
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function ExperienceForm({
  draft,
  setDraft,
  onSubmit,
  onCancel,
  busy,
}: {
  draft: ExperienceEntry;
  setDraft: (patch: Partial<ExperienceEntry>) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <form className="answer adding" onSubmit={onSubmit}>
      <div className="grid">
        <label className="field">
          <span>Job title</span>
          <input type="text" autoFocus maxLength={120} value={draft.title} onChange={(e) => setDraft({ title: e.target.value })} />
        </label>
        <label className="field">
          <span>Company</span>
          <input type="text" maxLength={120} value={draft.company} onChange={(e) => setDraft({ company: e.target.value })} />
        </label>
        <label className="field">
          <span>Location</span>
          <input type="text" maxLength={120} value={draft.location} onChange={(e) => setDraft({ location: e.target.value })} />
        </label>
        <label className="field">
          <span>Start month</span>
          <input type="month" value={draft.startMonth} onChange={(e) => setDraft({ startMonth: e.target.value })} />
        </label>
        {!draft.current && (
          <label className="field">
            <span>End month</span>
            <input type="month" value={draft.endMonth} onChange={(e) => setDraft({ endMonth: e.target.value })} />
          </label>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={draft.current}
            onChange={(e) => setDraft({ current: e.target.checked, ...(e.target.checked ? { endMonth: '' } : {}) })}
          />
          <span>I currently work here</span>
        </label>
        <label className="field">
          <span>Description</span>
          <textarea rows={3} maxLength={2000} value={draft.description} onChange={(e) => setDraft({ description: e.target.value })} />
        </label>
      </div>
      <div className="actions">
        <button className="btn primary" type="submit" disabled={busy}>Save job</button>
        <button className="btn quiet" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

interface EducationProps {
  entries: EducationEntry[];
  profile: Profile;
  onSave: (next: EducationEntry[]) => Promise<void>;
  onRemove: (index: number) => Promise<void>;
}

function EducationSection({ entries, profile, onSave, onRemove }: EducationProps) {
  const [editor, setEditor] = useState<{ index: number | null; draft: EducationEntry } | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  function attempt(work: () => Promise<void>, failure: string) {
    setProblem('');
    setBusy(true);
    work()
      .then(() => setProblem(''))
      .catch((error) => {
        console.error('izipply: could not save education:', error);
        setProblem(failure);
      })
      .finally(() => setBusy(false));
  }

  function move(index: number, delta: number) {
    const to = index + delta;
    if (to < 0 || to >= entries.length) return;
    const next = [...entries];
    const [entry] = next.splice(index, 1);
    if (entry) next.splice(to, 0, entry);
    attempt(() => onSave(next), 'Couldn’t save the new order. Try again.');
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    const cleaned = cleanWorkHistory({ education: [editor.draft] }).education[0];
    if (!cleaned) {
      setProblem('Add a school or degree first.');
      return;
    }
    const next = editor.index === null
      ? insertNewest(entries, cleaned, false)
      : entries.map((entry, index) => (index === editor.index ? cleaned : entry));
    attempt(async () => {
      await onSave(next);
      setEditor(null);
    }, 'Couldn’t save this education entry. Try again.');
  }

  const draft = editor?.draft;
  const setDraft = (patch: Partial<EducationEntry>) => editor && setEditor({ ...editor, draft: { ...editor.draft, ...patch } });
  const canStart = !entries.length && !editor && (!!profile.school?.trim() || !!profile.degree?.trim() || !!profile.major?.trim());

  return (
    <section className="panel" aria-labelledby="education-history-h">
      <h3 id="education-history-h">Education history</h3>
      <p className="muted small">
        The degrees and schools you list on application forms, newest first. It stays in this browser and in your local
        backups, and is never synced.
      </p>
      {entries.length === 0 && !editor && <p className="hint">No education added yet.</p>}
      {entries.length > 0 && (
        <ul className="answers">
          {entries.map((entry, index) => (
            <li key={`${index}-${entry.school}-${entry.degree}`} className="answer">
              {editor?.index === index && draft ? (
                <EducationForm draft={draft} setDraft={setDraft} onSubmit={save} onCancel={() => setEditor(null)} busy={busy} />
              ) : (
                <>
                  <div>
                    <strong>{entry.degree || entry.school || 'Untitled degree'}</strong>
                    {entry.school && entry.degree && <p className="small muted">{entry.school}</p>}
                    {(entry.field || entry.grade) && (
                      <p className="small muted">{[entry.field, entry.grade].filter(Boolean).join(' · ')}</p>
                    )}
                    {(dateRange(entry.startMonth, entry.endMonth) || entry.years) && (
                      <p className="small muted">{dateRange(entry.startMonth, entry.endMonth) || entry.years}</p>
                    )}
                  </div>
                  <EntryControls
                    label={educationName(entry)}
                    index={index}
                    count={entries.length}
                    onMove={move}
                    onEdit={() => { setProblem(''); setEditor({ index, draft: { ...entry } }); }}
                    onRemove={() => attempt(() => onRemove(index), 'Couldn’t remove this education entry. Try again.')}
                  />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {editor?.index === null && draft && (
        <EducationForm draft={draft} setDraft={setDraft} onSubmit={save} onCancel={() => setEditor(null)} busy={busy} />
      )}
      {problem && <p className="problem" role="status">{problem}</p>}
      {!editor && (
        <div className="actions">
          <button className="btn" type="button" onClick={() => { setProblem(''); setEditor({ index: null, draft: emptyEducation() }); }}>
            <Icon name="plus" />Add education
          </button>
          {canStart && (
            <button
              className="btn quiet"
              type="button"
              onClick={() => {
                setProblem('');
                setEditor({
                  index: null,
                  draft: {
                    ...emptyEducation(),
                    school: profile.school ?? '',
                    degree: profile.degree ?? '',
                    field: profile.major ?? '',
                  },
                });
              }}
            >
              Start from your degree
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function EducationForm({
  draft,
  setDraft,
  onSubmit,
  onCancel,
  busy,
}: {
  draft: EducationEntry;
  setDraft: (patch: Partial<EducationEntry>) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <form className="answer adding" onSubmit={onSubmit}>
      <div className="grid">
        <label className="field">
          <span>School</span>
          <input type="text" autoFocus maxLength={160} value={draft.school} onChange={(e) => setDraft({ school: e.target.value })} />
        </label>
        <label className="field">
          <span>Degree</span>
          <input type="text" maxLength={120} value={draft.degree} onChange={(e) => setDraft({ degree: e.target.value })} />
        </label>
        <label className="field">
          <span>Field of study</span>
          <input type="text" maxLength={120} value={draft.field} onChange={(e) => setDraft({ field: e.target.value })} />
        </label>
        <label className="field">
          <span>Start month</span>
          <input type="month" value={draft.startMonth} onChange={(e) => setDraft({ startMonth: e.target.value })} />
        </label>
        <label className="field">
          <span>End month</span>
          <input type="month" value={draft.endMonth} onChange={(e) => setDraft({ endMonth: e.target.value })} />
        </label>
        <label className="field">
          <span>Years (optional)</span>
          <input type="text" maxLength={40} placeholder="e.g. 2015 – 2019" value={draft.years} onChange={(e) => setDraft({ years: e.target.value })} />
          <small>Only if you’d rather give years than months.</small>
        </label>
        <label className="field">
          <span>Grade</span>
          <input type="text" maxLength={60} value={draft.grade} onChange={(e) => setDraft({ grade: e.target.value })} />
        </label>
      </div>
      <div className="actions">
        <button className="btn primary" type="submit" disabled={busy}>Save education</button>
        <button className="btn quiet" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
