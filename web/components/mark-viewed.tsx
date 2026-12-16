'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { launch } from '@shared/tasks';

/**
 * Tells the server which replies the owner has on screen, so they stop being marked new.
 * `through` is the filing time of the newest one, or null when there is nothing to clear or a
 * search hides a reply. Runs after mount rather than during render: a prefetched page must not
 * clear it. A keepalive request survives leaving the page straight away, and the router refresh
 * drops the cached copy of Today and the board so Back shows them without the old marker. Nothing
 * here changes a job's status or marks mail as read.
 */
export function MarkViewed({ jobId, through }: { jobId: string; through: string | null }) {
  const router = useRouter();
  useEffect(() => {
    // A quiet job has nothing to clear, so opening it writes nothing and refreshes nothing.
    if (!through) return;
    let live = true;
    launch('note the job as viewed', async () => {
      const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/viewed`, {
        method: 'POST', keepalive: true,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ through }),
      });
      if (!response.ok) console.error('Could not note the job as viewed:', response.status);
      else if (live) router.refresh();
    });
    return () => {
      live = false;
    };
  }, [through, jobId, router]);
  return null;
}
