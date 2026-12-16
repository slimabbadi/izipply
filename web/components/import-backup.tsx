'use client';

import { launch } from '@shared/tasks';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  IMPORT_FORMATS, IMPORT_FAILED, IMPORT_INVALID_JSON, IMPORT_NOT_BACKUP, IMPORT_TOO_LARGE, MAX_IMPORT_BYTES,
} from '@/lib/import-limits';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function ImportBackup() {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function read(file: File) {
    setBusy(true);
    setMessage('');
    try {
      const backup = parseJson(await file.text());
      if (backup === undefined) {
        setMessage(IMPORT_INVALID_JSON);
        return;
      }
      if (typeof backup !== 'object' || backup === null || Array.isArray(backup)) {
        setMessage(IMPORT_NOT_BACKUP);
        return;
      }
      const source = backup as Record<string, unknown>;
      if (typeof source.format !== 'string' || !IMPORT_FORMATS.includes(source.format as typeof IMPORT_FORMATS[number])) {
        setMessage(IMPORT_NOT_BACKUP);
        return;
      }
      // Only the job list, templates, calendar entries and effort records leave this device; the backup also holds your profile and resume.
      const payload = JSON.stringify({
        format: source.format,
        applications: source.applications ?? [],
        templates: source.templates ?? null,
        calendarEntries: source.calendarEntries ?? [],
        effortEntries: source.effortEntries ?? [],
      });
      if (new TextEncoder().encode(payload).byteLength > MAX_IMPORT_BYTES) {
        setMessage(IMPORT_TOO_LARGE);
        return;
      }
      const response = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      });
      if (!response.ok) {
        if (response.status === 413) {
          setMessage(IMPORT_TOO_LARGE);
          return;
        }
        if (response.status === 400 || response.status === 415) {
          let detail = IMPORT_FAILED;
          try {
            const body: unknown = await response.json();
            if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
              detail = body.error;
            }
          } catch (error) {
            console.error('Could not read the import error:', error);
          }
          setMessage(detail);
          return;
        }
        setMessage(IMPORT_FAILED);
        return;
      }
      const body: unknown = await response.json();
      if (typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string') {
        setMessage(body.message);
        router.refresh();
      } else {
        setMessage(IMPORT_FAILED);
      }
    } catch {
      setMessage(IMPORT_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p role="status" className="file-status">{message}</p>
      <label className="btn primary file">
        {busy ? 'Importing…' : 'Choose backup file'}
        <input
          type="file"
          accept="application/json,.json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) launch('importing the backup', () => read(file));
          }}
        />
      </label>
    </>
  );
}
