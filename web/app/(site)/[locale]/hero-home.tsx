import { NoticeProvider } from '@/components/notice';
import { ReplyList } from '@/components/reply-list';
import { TodaySchedule } from '@/components/today-schedule';
import type { WaitlistLocale } from '@/lib/waitlist';
import { HERO_FIXTURES } from './hero-fixtures';

/**
 * The interactive hero: the real Home widgets from web/components, given made-up props shaped like
 * the server's. Nothing here copies the app's markup; the server renders the app's own components.
 */
export function HeroHome({ locale }: { locale: WaitlistLocale }) {
  const fixtures = HERO_FIXTURES[locale];
  return (
    <NoticeProvider>
      <div className="lp-real-home">
        <div className="topbar page-head">
          <div>
            <p className="crumb">Home</p>
            <p className="page-meta">{locale === 'de' ? 'Montag, 5. Januar' : 'Monday, 5 January'}</p>
          </div>
        </div>
        <div className="content">
          <ReplyList
            emails={fixtures.emails}
            jobs={fixtures.jobs}
            timeZone="UTC"
            mailbox=""
          />
          <TodaySchedule today="2026-01-05" rows={fixtures.schedule} />
        </div>
      </div>
    </NoticeProvider>
  );
}
