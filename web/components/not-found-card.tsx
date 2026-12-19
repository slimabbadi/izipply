import Link from 'next/link';
import { MessageCard } from '@/components/message-card';
import { Button } from '@/components/ui/button';

/** The "not found" message. Its page supplies the landmark: the app shell already has a `main`. */
export function NotFoundCard() {
  return (
    <MessageCard title="That page isn’t here">
      <p className="text-text-2">The job may have been deleted.</p>
      <Button asChild className="mt-2"><Link href="/board">See all jobs</Link></Button>
    </MessageCard>
  );
}
