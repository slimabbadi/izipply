import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MessageCard } from '@/components/message-card';
import { PageHydration } from '@/components/hydration-mark';
import { Button } from '@/components/ui/button';
import { signInAction, signOutAction } from '@/lib/actions';
import { viewer } from '@/lib/auth';
import { PRIVATE_ROBOTS } from '@/lib/site';

export const metadata: Metadata = { title: 'Sign in', robots: PRIVATE_ROBOTS };

export default async function SignIn() {
  const who = await viewer();
  if (who === 'owner') redirect('/');
  return (
    <main className="centered">
      {who === 'stranger' ? (
        <MessageCard title="Sign in">
          <p className="text-text-2">This is a private job list, and the account you used isn’t the owner’s.</p>
          <form action={signOutAction} className="mt-2"><Button type="submit" variant="primary" className="shadow-none">Use another account</Button></form>
        </MessageCard>
      ) : (
        <MessageCard title="Sign in">
          <p className="text-text-2">Your job applications and the replies to them.</p>
          <form action={signInAction} className="mt-2"><Button type="submit" variant="primary" className="shadow-none">Sign in with Google</Button></form>
        </MessageCard>
      )}
      <PageHydration />
    </main>
  );
}
