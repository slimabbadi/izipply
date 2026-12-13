'use client';

import { useState, useTransition } from 'react';
import type { PostingDetails } from '@shared/types';
import { saveJobDetailsAction, type JobDetailsResult } from '@/lib/actions';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';

/** One panel's saves of job details: whether one is in flight, and what went wrong with the last. */
export function useSaveDetails(jobId: string) {
  const [busy, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const save = (change: PostingDetails, seen: PostingDetails, done?: (stored: PostingDetails) => void) => {
    setProblem(null);
    start(async () => {
      const result = await keepDraft<JobDetailsResult>(saveJobDetailsAction(jobId, change, seen), { ok: false, message: SAVE_FAILED });
      // State set after an await needs a transition of its own.
      start(() => {
        if (result.ok) done?.(result.value);
        else setProblem(result.message);
      });
    });
  };
  return { busy, problem, setProblem, save };
}
