import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { launch, logFailure } from '@/lib/tasks';
import { PROFILE_FIELDS, profileCompleteness } from '@/lib/fields';
import type { Profile, Resume, ResumeMeta, ResumeVariant } from '@/lib/types';
import {
  addVariant, deleteVariant, getProfile, getResume, getResumeText, onChange, replaceVariantFile, saveCoverLetter,
  saveResume, saveResumeText, updateProfile, updateVariant,
} from '@/lib/store';
import {
  liveVariants, MAX_VARIANTS, MAX_VARIANT_TOTAL_BYTES, variantCapProblem, variantUsage,
} from '@/lib/variants';
import { extractResumeText } from '@/lib/resume-text';
import { Icon } from '@/ui/icons';
import type { StoreData } from '@/ui/useStore';
import { WorkHistoryPanels } from './WorkHistory';
import { SectionGroup } from './SectionGroup';

const GROUPS = [...new Set(PROFILE_FIELDS.map((f) => f.group))];
const WORK_GROUPS = ['Experience', 'Education'];
const BASICS_GROUPS = GROUPS.filter((group) => !WORK_GROUPS.includes(group));
const MAX_FILE = 8 * 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * The resume's plain text, for the resume fit. Typing saves after a pause and when the page goes away. Text the owner
 * typed or changed is never replaced by an upload; only the button does that.
 */
function useResumeText() {
  const [text, setText] = useState('');
  const [ready, setReady] = useState(false);
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Typed here and not written yet */
  const pending = useRef<string>(undefined);

  function flush() {
    clearTimeout(timer.current);
    const value = pending.current;
    if (value === undefined) return;
    pending.current = undefined;
    saveResumeText(value).then(
      () => { if (pending.current === undefined) setNote('Saved'); },
      (error) => {
        console.error('izipply: could not save the resume text:', error);
        pending.current ??= value;
        setNote('Couldn’t save the resume text. Edit it to try again.');
      },
    );
  }

  useEffect(() => {
    let alive = true;
    const load = () =>
      getResumeText().then(
        (saved) => alive && setText(pending.current ?? saved),
        (error) => console.error('Could not read the resume text:', error),
      );
    load().finally(() => alive && setReady(true)).catch(logFailure('reading the resume text'));
    const stop = onChange(() => launch('reading the resume text', load));
    window.addEventListener('pagehide', flush);
    return () => {
      alive = false;
      stop();
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  function type(value: string) {
    setText(value);
    setNote('Saving…');
    clearTimeout(timer.current);
    pending.current = value;
    timer.current = setTimeout(flush, 400);
  }

  /** `previous` is the full file being replaced: text still exactly as read from it is safe to replace. */
  async function read(file: ResumeMeta, previous?: Resume | null, replace = false) {
    setNote('Reading your resume…');
    try {
      const full = 'dataUrl' in file ? file as Resume : await getResume();
      if (!full) {
        setNote('Couldn’t find the stored résumé file. Choose the file again.');
        return;
      }
      const found = await extractResumeText(full);
      if (!found.text) return setNote(found.warning ?? 'No text found in that file.');
      const old = !replace && previous ? (await extractResumeText(previous)).text : '';
      const stored = await getResumeText();
      const current = pending.current ?? stored;
      if (!replace && current.trim() && current !== old) {
        return setNote('Your resume text is unchanged, so your edits are kept.');
      }
      clearTimeout(timer.current);
      pending.current = undefined;
      await saveResumeText(found.text);
      // Typed while that was being written: the box keeps it, and it is saved next.
      setText(pending.current ?? found.text);
      setNote(found.warning ?? `Read from ${full.name}. Check it below.`);
    } catch (error) {
      console.error('izipply: could not read the resume text:', error);
      setNote('Couldn’t read the resume text. Paste it below instead.');
    }
  }

  return { text, ready, note, type, read };
}

export function ProfilePage({ data }: { data: StoreData }) {
  // Local copy so typing isn't interrupted by the storage round trip.
  const [profile, setProfile] = useState<Profile>(data.profile);
  const [fresh, setFresh] = useState(false);
  const [status, setStatus] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Fields edited here and not written yet. Saves send only these, so a field changed meanwhile in the
  // side panel or another tab is kept, and a reload of the stored profile never hides a pending edit.
  const pending = useRef<Profile>({});

  // `data` can still hold the profile from before an edit that was saved as this page unmounted, so read
  // storage directly, and again after every write. The fields are inert until the first read.
  useEffect(() => {
    let alive = true;
    const load = () =>
      getProfile().then(
        (saved) => alive && setProfile({ ...saved, ...pending.current }),
        (error) => console.error('Could not read the saved profile:', error),
      );
    load().finally(() => alive && setFresh(true)).catch(logFailure('reading the profile'));
    const stop = onChange(() => launch('reading the profile', load));
    return () => {
      alive = false;
      stop();
    };
  }, []);

  function flush() {
    clearTimeout(timer.current);
    const fields = pending.current;
    if (!Object.keys(fields).length) return;
    pending.current = {};
    const idle = () => !Object.keys(pending.current).length;
    void updateProfile(fields).then(
      () => { if (idle()) setStatus('Saved'); },
      () => {
        // Newer edits to the same field win; the next save retries the rest.
        pending.current = { ...fields, ...pending.current };
        setStatus('Couldn’t save. Edit a field to try again.');
      },
    );
  }

  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  function update(key: string, value: string) {
    setProfile((current) => ({ ...current, [key]: value }));
    setStatus('Saving…');
    clearTimeout(timer.current);
    pending.current = { ...pending.current, [key]: value };
    timer.current = setTimeout(flush, 400);
  }

  const completeness = profileCompleteness(profile);
  const resumeText = useResumeText();

  async function saveResumeAndRead(next: Resume | null) {
    // Read the old bytes before the save replaces them, so untouched text can still be compared.
    const previous = next && data.resume ? await getResume() : null;
    await saveResume(next);
    // The file is stored by now; a text that can't be read is reported beside the text box, not as a failed upload.
    if (next) await resumeText.read(next, previous);
  }

  function fieldGroup(group: string) {
    return (
      <section className="panel" key={group}>
        <h3>{group}</h3>
        {group === 'Voluntary self-identification' && (
          <p className="muted small">
            US employers ask these for equal-opportunity reporting. Answering is optional; leave them blank to answer
            case by case.
          </p>
        )}
        <div className="grid" inert={!fresh}>
          {PROFILE_FIELDS.filter((f) => f.group === group).map((f) => (
            <label className="field" key={f.key}>
              <span>{f.label}</span>
              {f.options ? (
                <select value={profile[f.key] ?? ''} onChange={(e) => update(f.key, e.target.value)}>
                  <option value="">Leave blank</option>
                  {f.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={f.kind ?? 'text'}
                  value={profile[f.key] ?? ''}
                  onChange={(e) => update(f.key, e.target.value)}
                  autoComplete="off"
                />
              )}
              {f.hint && <small>{f.hint}</small>}
            </label>
          ))}
        </div>
      </section>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Profile</h1>
          <p className="muted">
            What you fill in here goes into application forms. Leave anything blank that you’d rather answer by hand.
          </p>
        </div>
        <p className="save-status small muted" aria-live="polite">
          {status}
        </p>
      </header>

      <SectionGroup title="Basics" description="Contact and eligibility.">
        <section className="panel completeness" aria-labelledby="completeness-h">
          <h3 id="completeness-h">Profile completeness</h3>
          <p className="muted">
            {completeness.filled} of {completeness.total} fields filled. Salutation (which encodes gender), age, gender,
            nationality, disability, photo and the other voluntary self-identification questions are never counted or
            asked for here: leave them blank and answer them case by case. Fields that are often blank by design
            (academic title, preferred name, XING) are left out of the gap list too.
          </p>
          {completeness.missing.length ? (
            <>
              <p className="small">Still missing ({completeness.missing.length}):</p>
              <ul className="gaps small">
                {completeness.missing.map((field) => (
                  <li key={field.key}>{field.label}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="small">Every field izipply counts is filled.</p>
          )}
        </section>
        <div className="section-grid">
          {BASICS_GROUPS.map(fieldGroup)}
        </div>
      </SectionGroup>

      <SectionGroup title="Résumé & variants" description="Documents and variants." grid>
        <section className="panel">
          <h3>Documents</h3>
          <p className="muted small">Attached to the matching upload field of each form you fill.</p>
          <DocumentSlot label="Resume (Lebenslauf)" file={data.resume} onSave={saveResumeAndRead} />
          <DocumentSlot label="Cover letter (Anschreiben)" file={data.coverLetter} onSave={saveCoverLetter} />
        </section>

        <VariantSection variants={data.variants ?? []} resume={data.resume} />

        <section className="panel" aria-labelledby="resume-text-h">
          <h3 id="resume-text-h">Resume text</h3>
          <p className="muted small" id="resume-text-help">
            izipply compares this with a job’s requirements to show your resume fit and what your resume doesn’t mention. It stays in this
            browser and is never synced or sent anywhere; backups you export include it.
          </p>
          <textarea rows={12} value={resumeText.text} disabled={!resumeText.ready}
            aria-labelledby="resume-text-h" aria-describedby="resume-text-help"
            placeholder="Paste your resume as plain text, or add the file above."
            onChange={(e) => resumeText.type(e.target.value)} />
          <div className="resume">
            <p className="small muted" role="status">{resumeText.note}</p>
            {data.resume && (
              <button className="btn" type="button"
                onClick={() => launch('reading the resume', () => resumeText.read(data.resume!, null, true))}>
                {resumeText.text.trim() ? 'Replace with' : 'Read'} text from {data.resume.name}
              </button>
            )}
          </div>
        </section>
      </SectionGroup>

      <SectionGroup title="Work & education" description="Role and history." grid>
        {WORK_GROUPS.map(fieldGroup)}
        <WorkHistoryPanels profile={profile} experience={data.experience} education={data.education} />
      </SectionGroup>
    </>
  );
}

function VariantFields({ name, note, nameLabel, noteLabel, setName, setNote }: {
  name: string;
  note: string;
  nameLabel: string;
  noteLabel: string;
  setName: (value: string) => void;
  setNote: (value: string) => void;
}) {
  return (
    <>
      <label className="field">
        <span>Name</span>
        <input type="text" maxLength={60} aria-label={nameLabel} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Note (optional)</span>
        <textarea rows={2} maxLength={500} aria-label={noteLabel} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </>
  );
}

function VariantSection({ variants, resume }: { variants: ResumeVariant[]; resume: ResumeMeta | null }) {
  const live = liveVariants(variants);
  const usage = variantUsage(variants);
  const usedMb = (usage.bytes / (1024 * 1024)).toFixed(1);
  const totalMb = Math.round(MAX_VARIANT_TOTAL_BYTES / (1024 * 1024));
  const atCap = usage.count >= MAX_VARIANTS;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; note: string } | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');

  function fileSize(bytes: number) {
    return bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  async function resumeFile(chosen: File): Promise<Resume> {
    return {
      name: chosen.name, type: chosen.type || 'application/pdf', size: chosen.size, dataUrl: await readAsDataUrl(chosen),
    };
  }

  /** Runs an action the owner started. A failed write leaves the stored variants as they were and says so. */
  function attempt<T>(what: string, work: () => Promise<T>, done: (result: T) => void) {
    setProblem('');
    setStatus('');
    setBusy(true);
    launch(what, async () => {
      try {
        done(await work());
      } catch (error) {
        console.error(`izipply: could not ${what}:`, error);
        const message = error instanceof Error ? error.message : '';
        setProblem(message && /résumé|variant|MB|name|file/i.test(message)
          ? message
          : `Couldn’t ${what}. Try again.`);
      } finally {
        setBusy(false);
      }
    });
  }

  function startAdd() {
    setAdding(true);
    setEditing(null);
    setName('');
    setNote('');
    setFile(null);
    setProblem('');
    setStatus('');
  }

  function saveNew(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const cleanName = name.trim();
    if (!cleanName) return setProblem('Give this variant a name.');
    if (!file) return setProblem('Choose a résumé file first.');
    const prospective: ResumeVariant = {
      id: 'new', name: cleanName, fileName: file.name, type: file.type || 'application/pdf', size: file.size,
      createdAt: 0, updatedAt: 0,
    };
    const cap = variantCapProblem([...variants, prospective]);
    if (cap) return setProblem(cap);
    attempt('save this variant', async () => addVariant(cleanName, note, await resumeFile(file)), (saved) => {
      setAdding(false);
      setFile(null);
      setName('');
      setNote('');
      setStatus(`Added ${saved.name}.`);
    });
  }

  function saveResumeAsVariant() {
    if (!resume || busy || atCap) return;
    const base = resume.name.replace(/\.[^.]+$/, '').trim() || 'My résumé';
    const variantName = [...base].slice(0, 60).join('').trimEnd();
    const prospective: ResumeVariant = {
      id: 'new', name: variantName, fileName: resume.name, type: resume.type, size: resume.size,
      createdAt: 0, updatedAt: 0,
    };
    const cap = variantCapProblem([...variants, prospective]);
    if (cap) return setProblem(cap);
    attempt('save your résumé as a variant', async () => {
      const file = await getResume();
      if (!file) throw new Error('The saved résumé file isn’t there any more.');
      return addVariant(variantName, undefined, file);
    }, (saved) => {
      setStatus(`Saved ${saved.name} as a variant.`);
    });
  }

  function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (busy || !editing) return;
    const cleanName = editing.name.trim();
    if (!cleanName) return setProblem('Give this variant a name.');
    const patch = { name: cleanName, note: editing.note };
    attempt('save this variant', () => updateVariant(editing.id, patch), (saved) => {
      setEditing(null);
      setStatus(`Saved ${saved.name}.`);
    });
  }

  function replaceFile(variant: ResumeVariant, chosen: File | undefined) {
    if (!chosen || busy) return;
    const prospective = variants.map((item) => item.id === variant.id ? { ...item, size: chosen.size } : item);
    const cap = variantCapProblem(prospective);
    if (cap) return setProblem(cap);
    attempt('replace this variant’s file', async () => replaceVariantFile(variant.id, await resumeFile(chosen)), (saved) => {
      setStatus(`Replaced the file for ${saved.name}.`);
    });
  }

  function remove(variant: ResumeVariant) {
    if (busy) return;
    attempt('delete this variant', () => deleteVariant(variant.id), () => {
      setStatus(`Deleted ${variant.name}. Past applications keep its name.`);
    });
  }

  return (
    <section className="panel" aria-labelledby="variants-h">
      <h3 id="variants-h">Résumé variants</h3>
      <p className="muted small">
        Different versions of your résumé for different kinds of application. They stay in this browser and in your
        local backups, and are never synced.
      </p>
      <p className="hint">
        {usage.count} of {MAX_VARIANTS} variants. Variants use {usedMb} MB of {totalMb} MB.
      </p>
      {live.length === 0 && !adding && <p className="hint">No variants yet. Add one to choose it before you fill a form.</p>}
      {live.length > 0 && (
        <ul className="answers">
          {live.map((variant) => (
            <li key={variant.id} className="answer">
              {editing?.id === variant.id ? (
                <form onSubmit={saveEdit}>
                  <VariantFields name={editing.name} note={editing.note}
                    nameLabel={`Name for ${variant.name}`} noteLabel={`Note for ${variant.name}`}
                    setName={(value) => setEditing({ ...editing, name: value })}
                    setNote={(value) => setEditing({ ...editing, note: value })} />
                  <div className="answer-foot">
                    <button className="btn primary" type="submit" disabled={busy}>Save variant</button>
                    <button className="btn quiet" type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  <div>
                    <strong>{variant.name}</strong>
                    <p className="small muted">{variant.fileName} · {fileSize(variant.size)}</p>
                    {variant.note && <p className="small muted">{variant.note}</p>}
                  </div>
                  <div className="answer-foot">
                    <div className="actions">
                      <button className="btn quiet" type="button" disabled={busy} aria-label={`Edit ${variant.name}`}
                        onClick={() => { setProblem(''); setStatus(''); setAdding(false); setEditing({ id: variant.id, name: variant.name, note: variant.note ?? '' }); }}>
                        Edit
                      </button>
                      <label className="btn quiet">
                        Replace file
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,.txt,.rtf,.odt"
                          className="sr-only"
                          aria-label={`Replace file for ${variant.name}`}
                          disabled={busy}
                          onChange={(e) => {
                            const chosen = e.target.files?.[0];
                            e.target.value = '';
                            replaceFile(variant, chosen);
                          }}
                        />
                      </label>
                      <button className="btn quiet danger" type="button" disabled={busy} aria-label={`Delete ${variant.name}`} onClick={() => remove(variant)}>
                        Delete
                      </button>
                    </div>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form className="answer adding" onSubmit={saveNew}>
          <VariantFields name={name} note={note} nameLabel="Variant name" noteLabel="Variant note"
            setName={setName} setNote={setNote} />
          <div className="resume">
            <p>
              <span className="doc-label">Résumé file</span>
              {file ? (
                <><strong>{file.name}</strong> <span className="muted">({fileSize(file.size)})</span></>
              ) : (
                <span className="muted">No file chosen</span>
              )}
            </p>
            <label className="btn">
              Choose file
              <input
                type="file"
                accept=".pdf,.doc,.docx,.txt,.rtf,.odt"
                className="sr-only"
                aria-label="Variant file"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); setProblem(''); }}
              />
            </label>
          </div>
          <div className="answer-foot">
            <button className="btn primary" type="submit" disabled={busy}>Save variant</button>
            <button className="btn quiet" type="button" disabled={busy} onClick={() => { setAdding(false); setFile(null); }}>Cancel</button>
          </div>
        </form>
      )}
      {!adding && (
        <div className="actions">
          <button className="btn" type="button" disabled={busy || atCap} onClick={startAdd}>
            <Icon name="plus" />Add variant
          </button>
          {resume && (
            <button className="btn quiet" type="button" disabled={busy || atCap} onClick={saveResumeAsVariant}>
              Save your résumé as a variant
            </button>
          )}
        </div>
      )}
      {problem && <p className="problem" role="status">{problem}</p>}
      {status && <p className="form-message small" role="status">{status}</p>}
    </section>
  );
}

function DocumentSlot({ label, file, onSave }: { label: string; file: ResumeMeta | null; onSave: (r: Resume | null) => Promise<void> }) {
  const [error, setError] = useState('');

  async function choose(chosen: File | undefined) {
    setError('');
    if (!chosen) return;
    if (chosen.size > MAX_FILE) {
      setError('That file is over 8 MB. Most application forms reject files that large.');
      return;
    }
    await save(async () => ({ name: chosen.name, type: chosen.type || 'application/pdf', size: chosen.size, dataUrl: await readAsDataUrl(chosen) }));
  }

  /** Stores or removes the file. A failed read or write leaves the stored file as it was, so say so. */
  async function save(next: () => Promise<Resume | null>) {
    try {
      await onSave(await next());
    } catch (e) {
      console.error('izipply: could not save the document:', e);
      setError('Couldn’t save the file. Your stored file is unchanged. Try again.');
    }
  }

  return (
    <div>
      <div className="resume">
        <p>
          <span className="doc-label">{label}</span>
          {file ? (
            <>
              <strong>{file.name}</strong> <span className="muted">({Math.max(1, Math.round(file.size / 1024))} KB)</span>
            </>
          ) : (
            <span className="muted">None added</span>
          )}
        </p>
        <label className="btn">
          {file ? 'Replace file' : 'Choose file'}
          <input type="file" accept=".pdf,.doc,.docx,.txt,.rtf,.odt" className="sr-only" aria-label={label} onChange={(e) => launch('choosing a document', () => choose(e.target.files?.[0]))} />
        </label>
        {file && (
          <button className="btn quiet danger" type="button" onClick={() => launch('removing the document', () => save(async () => null))}>
            Remove
          </button>
        )}
      </div>
      {error && <p className="form-message">{error}</p>}
    </div>
  );
}
