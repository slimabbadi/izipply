import type { WaitlistLocale } from '@/lib/waitlist';
import { COPY } from './copy';
import { PICTURE_DATA } from './picture-data';
import { ReplyLoop as ReplyLoopClient } from './reply-loop-client';

export { CYCLE_PAUSE, FINAL_STEP } from './reply-loop-client';

/**
 * Passes only the active locale's copy and picture data to the client component, so the other
 * language is never serialized into the page or its JavaScript.
 */
export function ReplyLoop({ locale }: { locale: WaitlistLocale }) {
  const { loop, exampleData } = COPY[locale];
  return <ReplyLoopClient copy={loop} exampleData={exampleData} picture={PICTURE_DATA[locale]} />;
}
