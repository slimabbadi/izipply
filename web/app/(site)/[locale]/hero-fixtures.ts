import type { ComponentProps } from 'react';
import type { ReplyList } from '@/components/reply-list';
import type { TodaySchedule } from '@/components/today-schedule';
import type { WaitlistLocale } from '@/lib/waitlist';

type ReplyListProps = ComponentProps<typeof ReplyList>;
type ScheduleProps = ComponentProps<typeof TodaySchedule>;

export interface HeroFixtures {
  emails: ReplyListProps['emails'];
  jobs: ReplyListProps['jobs'];
  schedule: ScheduleProps['rows'];
}

const DAY = Date.UTC(2026, 0, 5, 9, 41);
const JOB_NORDLICHT = {
  id: 'job-nordlicht',
  label: 'Nordlicht Software, Frontend Developer',
  status: 'applied' as const,
  company: 'Nordlicht Software',
  title: 'Frontend Developer',
  location: 'Hamburg',
  notes: '',
  basics: { company: 'Nordlicht Software', title: 'Frontend Developer', status: 'applied' as const, applied: 'Applied 2 Jan 2026' },
};
const JOB_KRANICH = {
  id: 'job-kranich',
  label: 'Kranich Logistik, Product Designer',
  status: 'applied' as const,
  company: 'Kranich Logistik',
  title: 'Product Designer',
  location: 'Berlin',
  notes: '',
  basics: { company: 'Kranich Logistik', title: 'Product Designer', status: 'applied' as const, applied: 'Applied 28 Dec 2025' },
};

/** Made-up mail, jobs and schedule shaped like the server's, for the real Home components in the hero. */
export const HERO_FIXTURES: Record<WaitlistLocale, HeroFixtures> = {
  en: {
    emails: [
      {
        id: 'founder-reply-1',
        from: 'Nordlicht Software <jobs@nordlicht.example>',
        subject: 'Invitation to a first interview',
        excerpt: 'Thanks for your application. We’d like to meet you for a first conversation next week.',
        kind: 'interview',
        jobId: 'job-nordlicht',
        unsure: false,
        reason: '',
        contradicts: null,
        when: '2 h ago',
        company: 'Nordlicht Software',
        title: 'Frontend Developer',
        receivedAt: DAY,
        partial: false,
      },
      {
        id: 'founder-reply-2',
        from: 'Kranich Logistik <recruiting@kranich.example>',
        subject: 'Your application as Product Designer',
        excerpt: 'Thank you for your interest. We have decided to move ahead with other candidates.',
        kind: 'rejected',
        jobId: 'job-kranich',
        unsure: false,
        reason: '',
        contradicts: null,
        when: '1 day ago',
        company: 'Kranich Logistik',
        title: 'Product Designer',
        receivedAt: DAY - 86_400_000,
        partial: false,
      },
    ],
    jobs: [JOB_NORDLICHT, JOB_KRANICH],
    schedule: [
      {
        id: 'founder-schedule-1',
        jobId: 'job-hafenwerk',
        day: '2026-01-03',
        over: true,
        label: 'Follow up',
        job: 'Hafenwerk Studio, Frontend Developer',
        notes: '',
        when: '2 days overdue',
      },
      {
        id: 'founder-schedule-2',
        jobId: 'job-nordlicht',
        day: '2026-01-08',
        over: false,
        label: 'Interview at 10:00',
        job: 'Nordlicht Software, Frontend Developer',
        notes: '',
        when: 'Thu 10:00',
      },
    ],
  },
  de: {
    emails: [
      {
        id: 'founder-reply-1',
        from: 'Nordlicht Software <jobs@nordlicht.example>',
        subject: 'Einladung zum Kennenlernen',
        excerpt: 'Danke für deine Bewerbung. Wir würden dich gern nächste Woche zu einem ersten Gespräch treffen.',
        kind: 'interview',
        jobId: 'job-nordlicht',
        unsure: false,
        reason: '',
        contradicts: null,
        when: '2 h ago',
        company: 'Nordlicht Software',
        title: 'Frontend Developer',
        receivedAt: DAY,
        partial: false,
      },
      {
        id: 'founder-reply-2',
        from: 'Kranich Logistik <recruiting@kranich.example>',
        subject: 'Deine Bewerbung als Product Designer',
        excerpt: 'Danke für dein Interesse. Wir haben uns entschieden, mit anderen Kandidaten weiterzumachen.',
        kind: 'rejected',
        jobId: 'job-kranich',
        unsure: false,
        reason: '',
        contradicts: null,
        when: '1 day ago',
        company: 'Kranich Logistik',
        title: 'Product Designer',
        receivedAt: DAY - 86_400_000,
        partial: false,
      },
    ],
    jobs: [JOB_NORDLICHT, JOB_KRANICH],
    schedule: [
      {
        id: 'founder-schedule-1',
        jobId: 'job-hafenwerk',
        day: '2026-01-03',
        over: true,
        label: 'Follow up',
        job: 'Hafenwerk Studio, Frontend Developer',
        notes: '',
        when: '2 days overdue',
      },
      {
        id: 'founder-schedule-2',
        jobId: 'job-nordlicht',
        day: '2026-01-08',
        over: false,
        label: 'Interview at 10:00',
        job: 'Nordlicht Software, Frontend Developer',
        notes: '',
        when: 'Thu 10:00',
      },
    ],
  },
};
