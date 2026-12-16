'use client';

import { launch } from '@shared/tasks';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { IMPORT_FAILED, IMPORT_TOO_LARGE, MAX_IMPORT_BYTES } from '@/lib/import-limits';

export function ImportBackup() {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function read(file: File) {
    setBusy(true);
    setMessage('');
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        setMessage(IMPORT_TOO_LARGE);
        return;
      }
      // Only the job list, templates and calendar entries are read on the server; the backup also holds your profile and resume.
      const response = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: file,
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
