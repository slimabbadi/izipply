import { useEffect, useRef, useState } from 'react';
import { launch, logFailure } from '@/lib/tasks';
import { PROFILE_FIELDS, profileCompleteness } from '@/lib/fields';
import type { Profile, Resume } from '@/lib/types';
import { getProfile, getResumeText, onChange, saveCoverLetter, saveResume, saveResumeText, updateProfile } from '@/lib/store';
import { extractResumeText } from '@/lib/resume-text';
import type { StoreData } from '@/ui/useStore';
import { WorkHistoryPanels } from './WorkHistory';

const GROUPS = [...new Set(PROFILE_FIELDS.map((f) => f.group))];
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

  /** `previous` is the file being replaced: text still exactly as read from it is safe to replace. */
  async function read(file: Resume, previous?: Resume | null, replace = false) {
    setNote('Reading your resume…');
    try {
      const found = await extractResumeText(file);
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
      setNote(found.warning ?? `Read from ${file.name}. Check it below.`);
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
    const previous = data.resume;
    await saveResume(next);
    // The file is stored by now; a text that can't be read is reported beside the text box, not as a failed upload.
    if (next) await resumeText.read(next, previous);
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

      <section className="panel completeness" aria-labelledby="completeness-h">
        <h2 id="completeness-h">Profile completeness</h2>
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

      <section className="panel">
        <h2>Documents</h2>
        <p className="muted small">Attached to the matching upload field of each form you fill.</p>
        <DocumentSlot label="Resume (Lebenslauf)" file={data.resume} onSave={saveResumeAndRead} />
        <DocumentSlot label="Cover letter (Anschreiben)" file={data.coverLetter} onSave={saveCoverLetter} />
      </section>

      <section className="panel">
        <h2 id="resume-text-h">Resume text</h2>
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

      {GROUPS.map((group) => (
        <section className="panel" key={group}>
          <h2>{group}</h2>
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
      ))}

      <WorkHistoryPanels profile={profile} experience={data.experience} education={data.education} />
    </>
  );
}

function DocumentSlot({ label, file, onSave }: { label: string; file: Resume | null; onSave: (r: Resume | null) => Promise<void> }) {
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
