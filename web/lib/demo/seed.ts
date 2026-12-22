import { urlKey } from '@shared/job';
import type { Status } from '@shared/types';
import { dayMoment, dayOf, dayPlus } from '../dates';
import type { Db } from '../db';
import {
  appSettings, calendarEntries, effortEntries, emails, gmailMessages, interviewInvitations, jobActivities,
  jobPrepNotes, jobReferences, jobs, jobViews, mcpProposals, statusEvents,
} from '../db/schema';

/**
 * A realistic demo board for the real app: 25 live jobs across every status, one in Trash, status
 * history, mail waiting and filed, schedule entries, own calendar entries and effort records,
 * interview prep, posting references and one agent suggestion. Everything is fictional, and every
 * date is relative to `now` at seed time so the demo never looks stale.
 */

const DAY = 86_400_000;

interface JobSeed {
  id: string;
  company: string;
  title: string;
  location: string;
  source: string;
  status: Status;
  /** Status changes, oldest first. The last one must equal `status`. */
  events: { status: Status; at: Date }[];
  notes?: string;
  salary?: string;
  arrangement?: 'on-site' | 'hybrid' | 'remote';
  tags?: string[];
  favourite?: boolean;
  postingText?: string;
  companyMeta?: { website?: string; industry?: string; size?: string; description?: string; employmentType?: string; salary?: string; workMode?: string };
  requirements?: string[];
  tasks?: string[];
  noResponseAt?: Date;
  deletedAt?: Date;
  url?: string;
}

/** Bump this when the seed's rows or shape change, so existing demo schemas are recreated. */
export const DEMO_SEED_VERSION = '2';

/** Writes the demo rows with `db` as given, without starting its own transaction. */
async function seedDemoRows(db: Db, now: Date): Promise<void> {
  const onDay = (daysAgo: number, hour = 12): Date => {
    if (daysAgo === 0) return new Date(now.getTime());
    const day = dayPlus(dayOf(now), -daysAgo);
    const noon = dayMoment(day, now);
    return new Date(noon.getTime() + (hour - 12) * 3_600_000);
  };
  const day = (daysAgo: number) => dayPlus(dayOf(now), -daysAgo);

  const timeline = (
    id: string,
    company: string,
    title: string,
    location: string,
    source: string,
    status: Status,
    changes: { status: Status; at: Date }[],
    extra: Partial<JobSeed> = {},
  ): JobSeed => ({
    id, company, title, location, source, status, events: changes, ...extra,
  });

  const seeds: JobSeed[] = [
    // Saved
    timeline('demo-saved-1', 'Kranich Logistik GmbH', 'Dispositionsassistenz (m/w/d)', 'Hamburg', 'StepStone', 'saved',
      [{ status: 'saved', at: onDay(2, 10) }], {
        notes: 'Spedition mit eigener Flotte; Ansprechpartnerin Frau Brandt.',
        arrangement: 'hybrid', tags: ['logistics'], salary: '42.000–48.000 €',
        url: 'https://jobs.kranich-logistik.example/disposition',
      }),
    timeline('demo-saved-2', 'Feldmark Verlag', 'Online-Redakteur:in', 'Leipzig', 'LinkedIn', 'saved',
      [{ status: 'saved', at: onDay(5, 15) }], {
        notes: 'Teilzeit möglich, Website ist gerade im Relaunch.',
        arrangement: 'remote', tags: ['content', 'editorial'],
        url: 'https://jobs.feldmark-verlag.example/online-redaktion',
      }),
    timeline('demo-saved-3', 'Lindenberg Bank', 'Junior Produktmanager Digital', 'Frankfurt am Main', 'Company site', 'saved',
      [{ status: 'saved', at: onDay(9, 9) }], {
        favourite: true, arrangement: 'hybrid', tags: ['finance', 'favourite'],
        salary: '55.000–62.000 €', url: 'https://karriere.lindenberg-bank.example/digital',
      }),

    // Filled, not sent
    timeline('demo-filled-1', 'Sonnenhang Energie', 'Projektkoordinator Solartechnik', 'Freiburg', 'Personio', 'filled',
      [{ status: 'filled', at: onDay(1, 16) }], {
        notes: 'Bewerbungsformular ausgefüllt, Unterlagen noch prüfen.',
        arrangement: 'hybrid', tags: ['renewables'],
        url: 'https://sonnenhang-energie.example/jobs/projektkoordination',
      }),
    timeline('demo-filled-2', 'Moosbach & Töchter', 'Verkäufer:in Innendienst', 'München', 'StepStone', 'filled',
      [{ status: 'filled', at: onDay(3, 11) }], {
        notes: 'Anschreiben für den Innendienst angepasst.',
        arrangement: 'on-site', tags: ['sales'],
        url: 'https://moosbach-toechter.example/karriere/innendienst',
      }),

    // Applied
    timeline('demo-applied-today', 'Nordlicht Software GmbH', 'Senior Frontend Engineer (React)', 'Berlin', 'LinkedIn', 'applied',
      [{ status: 'applied', at: onDay(0) }], {
        favourite: true,
        arrangement: 'remote',
        tags: ['frontend', 'react', 'favourite'],
        salary: '78.000–92.000 €',
        url: 'https://jobs.nordlicht-software.example/senior-frontend-engineer',
        postingText: 'Wir suchen eine erfahrene Frontend-Entwicklerin oder einen erfahrenen Frontend-Entwickler für unser Produktteam in Berlin. Du arbeitest mit React, TypeScript und Next.js an einer Anwendung, die täglich von tausenden Menschen genutzt wird.',
        companyMeta: {
          website: 'https://nordlicht-software.example',
          industry: 'Software & Datenanalyse',
          size: '80–120 Mitarbeitende',
          description: 'Nordlicht Software baut eine Plattform für kommunale Energieplanung. Das Team arbeitet remote-first mit einem Büro in Berlin-Mitte.',
          employmentType: 'Vollzeit, unbefristet',
          salary: '78.000–92.000 €',
          workMode: 'Remote (DE)',
        },
        requirements: [
          'Mehrjährige Erfahrung mit React und TypeScript',
          'Sicheres Gespür für barrierefreie und schnelle Oberflächen',
          'Erfahrung mit Tests (Vitest, Playwright) und Code Reviews',
        ],
        tasks: [
          'Weiterentwicklung der Webanwendung im Produktteam',
          'Abstimmung von Schnittstellen und Komponenten mit Design und Backend',
          'Betreuung von Reviews und technischen Entscheidungen',
        ],
      }),
    timeline('demo-applied-1d', 'Hafenlicht Design', 'UI Engineer', 'Rostock', 'LinkedIn', 'applied',
      [{ status: 'applied', at: onDay(1, 9) }], {
        arrangement: 'hybrid', tags: ['frontend', 'design-systems'],
        salary: '68.000–80.000 €',
        url: 'https://hafenlicht-design.example/jobs/ui-engineer',
      }),
    timeline('demo-applied-3d', 'Silberdistel Reisen', 'Product Owner Reiseplattform', 'Augsburg', 'StepStone', 'applied',
      [{ status: 'applied', at: onDay(3, 10) }], {
        arrangement: 'hybrid', tags: ['product'],
        url: 'https://silberdistel-reisen.example/karriere/product-owner',
      }),
    timeline('demo-applied-5d', 'Morgenrot Immobilien', 'Marketing Manager:in', 'Stuttgart', 'Company site', 'applied',
      [{ status: 'applied', at: onDay(5, 14) }], {
        arrangement: 'on-site', tags: ['marketing'],
        url: 'https://morgenrot-immobilien.example/stellen/marketing-manager',
      }),
    timeline('demo-applied-18d', 'Eichenhain Pflege', 'IT-Support', 'Bremen', 'JOIN', 'applied',
      [{ status: 'applied', at: onDay(18, 11) }], {
        arrangement: 'on-site', tags: ['support', 'it'],
        url: 'https://eichenhain-pflege.example/jobs/it-support',
      }),
    timeline('demo-applied-25d', 'Bernstein & Eder Steuerberatung', 'Softwareentwickler:in', 'Nürnberg', 'StepStone', 'applied',
      [{ status: 'applied', at: onDay(25, 9) }], {
        arrangement: 'hybrid', tags: ['backend'],
        url: 'https://bernstein-eder.example/karriere/softwareentwicklung',
      }),
    timeline('demo-applied-40d', 'Wattenmeer Werft', 'Technische:r Redakteur:in', 'Kiel', 'Company site', 'applied',
      [{ status: 'applied', at: onDay(40, 10) }], {
        arrangement: 'on-site', tags: ['technical-writing'],
        url: 'https://wattenmeer-werft.example/jobs/technische-redaktion',
        noResponseAt: onDay(8, 16),
      }),

    // Interviewing
    timeline('demo-interview-1', 'Aurora Health Labs', 'Frontend Developer', 'München', 'Greenhouse', 'interviewing',
      [{ status: 'applied', at: onDay(10, 9) }, { status: 'interviewing', at: onDay(3, 15) }], {
        favourite: true, arrangement: 'hybrid', tags: ['frontend', 'health-tech'],
        salary: '72.000–86.000 €',
        url: 'https://boards.greenhouse.io/aurorahealthlabs/jobs/401',
        postingText: 'Aurora Health Labs entwickelt eine digitale Patientenakte für Kliniken. Für unser Frontend-Team suchen wir eine erfahrene React-Entwicklerin oder einen erfahrenen React-Entwickler.',
        companyMeta: {
          website: 'https://aurorahealth-labs.example',
          industry: 'Digital Health',
          size: '120–180 Mitarbeitende',
          description: 'Wir arbeiten in crossfunktionalen Teams an einer datenschutzfreundlichen Plattform für Kliniken im DACH-Raum.',
          employmentType: 'Vollzeit',
          salary: '72.000–86.000 €',
          workMode: 'Hybrid (2 Tage Büro)',
        },
        requirements: [
          'Sehr gute React- und TypeScript-Kenntnisse',
          'Erfahrung mit komplexen Formularen und Barrierefreiheit',
          'Deutsch und Englisch verhandlungssicher',
        ],
        tasks: [
          'Komponenten für die Patientenakte entwickeln',
          'Qualität und Performance der Oberfläche sicherstellen',
        ],
      }),
    timeline('demo-interview-2', 'Rabenau Robotics', 'Software Engineer Controls', 'Dresden', 'Greenhouse', 'interviewing',
      [{ status: 'applied', at: onDay(12, 10) }, { status: 'interviewing', at: onDay(2, 14) }], {
        arrangement: 'hybrid', tags: ['embedded', 'robotics'],
        url: 'https://boards.greenhouse.io/rabenaurobotics/jobs/118',
      }),
    timeline('demo-interview-3', 'Tresorwerk Fintech', 'Backend Engineer (Go)', 'Leipzig', 'Personio', 'interviewing',
      [{ status: 'applied', at: onDay(15, 9) }, { status: 'interviewing', at: onDay(6, 13) }], {
        arrangement: 'remote', tags: ['backend', 'go'],
        url: 'https://tresorwerk-fintech.example/jobs/backend-go',
      }),
    timeline('demo-interview-4', 'Grünfeld Mobilität', 'Mobile Developer', 'Karlsruhe', 'StepStone', 'interviewing',
      [{ status: 'applied', at: onDay(21, 11) }, { status: 'interviewing', at: onDay(9, 16) }], {
        arrangement: 'hybrid', tags: ['mobile'],
        url: 'https://gruenfeld-mobilitaet.example/karriere/mobile-developer',
      }),
    timeline('demo-interview-5', 'Lerchenwald Optik', 'Frontend Engineer', 'Jena', 'LinkedIn', 'interviewing',
      [{ status: 'applied', at: onDay(8, 10) }, { status: 'interviewing', at: onDay(1, 14) }], {
        arrangement: 'hybrid', tags: ['frontend'],
        url: 'https://lerchenwald-optik.example/jobs/frontend-engineer',
      }),

    // Offer
    timeline('demo-offer-1', 'Blauwal Data', 'Senior React Developer', 'Hamburg', 'Greenhouse', 'offer',
      [{ status: 'applied', at: onDay(17, 9) }, { status: 'interviewing', at: onDay(9, 11) }, { status: 'offer', at: onDay(1, 10) }], {
        favourite: true, arrangement: 'remote', tags: ['react', 'data'],
        salary: '85.000–98.000 €',
        url: 'https://boards.greenhouse.io/blauwalddata/jobs/77',
      }),

    // Rejected
    timeline('demo-rejected-1', 'Kontor Nord', 'Frontend Developer', 'Lübeck', 'LinkedIn', 'rejected',
      [{ status: 'applied', at: onDay(20, 9) }, { status: 'rejected', at: onDay(4, 12) }], {
        arrangement: 'hybrid', tags: ['frontend'],
        url: 'https://kontor-nord.example/jobs/frontend-developer',
      }),
    timeline('demo-rejected-2', 'Farnkraut Studio', 'Webentwickler:in', 'Weimar', 'Company site', 'rejected',
      [{ status: 'applied', at: onDay(30, 10) }, { status: 'interviewing', at: onDay(22, 14) }, { status: 'rejected', at: onDay(12, 9) }], {
        arrangement: 'on-site', tags: ['web'],
        url: 'https://farnkraut-studio.example/karriere/webentwicklung',
      }),
    timeline('demo-rejected-3', 'Ostwind Logistik', 'Softwareentwickler', 'Magdeburg', 'StepStone', 'rejected',
      [{ status: 'applied', at: onDay(35, 11) }, { status: 'rejected', at: onDay(20, 15) }], {
        arrangement: 'on-site', tags: ['software'],
        url: 'https://ostwind-logistik.example/jobs/softwareentwickler',
      }),
    timeline('demo-rejected-4', 'Mondstein Versicherung', 'IT-Analyst:in', 'Düsseldorf', 'JOIN', 'rejected',
      [{ status: 'applied', at: onDay(42, 9) }, { status: 'interviewing', at: onDay(32, 10) }, { status: 'rejected', at: onDay(25, 16) }], {
        arrangement: 'hybrid', tags: ['analysis'],
        url: 'https://mondstein-versicherung.example/jobs/it-analyst',
      }),
    timeline('demo-rejected-5', 'Hügelland Energie', 'Datenmanager:in', 'Kassel', 'Company site', 'rejected',
      [{ status: 'applied', at: onDay(50, 10) }, { status: 'rejected', at: onDay(30, 11) }], {
        arrangement: 'hybrid', tags: ['data'],
        url: 'https://huegelland-energie.example/karriere/datenmanagement',
      }),

    // Withdrawn
    timeline('demo-withdrawn-1', 'Buchfink Verlag', 'E-Commerce Manager:in', 'Göttingen', 'StepStone', 'withdrawn',
      [{ status: 'applied', at: onDay(28, 9) }, { status: 'withdrawn', at: onDay(10, 10) }], {
        arrangement: 'hybrid', tags: ['ecommerce'],
        url: 'https://buchfink-verlag.example/jobs/ecommerce-manager',
      }),
    timeline('demo-withdrawn-2', 'Pfeffer & Salz Catering', 'Operations Manager:in', 'Potsdam', 'LinkedIn', 'withdrawn',
      [{ status: 'applied', at: onDay(22, 10) }, { status: 'withdrawn', at: onDay(5, 16) }], {
        arrangement: 'on-site', tags: ['operations'],
        url: 'https://pfeffer-salz-catering.example/jobs/operations-manager',
      }),

    // In Trash
    timeline('demo-trashed-1', 'Vergissmeinnicht Versand', 'Lagerleiter:in', 'Erfurt', 'StepStone', 'rejected',
      [{ status: 'applied', at: onDay(16, 9) }, { status: 'rejected', at: onDay(7, 11) }], {
        arrangement: 'on-site', tags: ['warehouse'],
        url: 'https://vergissmeinnicht-versand.example/jobs/lagerleitung',
        deletedAt: onDay(2, 9),
      }),
  ];

  const jobRows = seeds.map((seed) => {
    const events = seed.events.slice().sort((a, b) => a.at.getTime() - b.at.getTime());
    const appliedEvent = events.find((event) => event.status === 'applied');
    const lastEvent = events[events.length - 1]!;
    const createdAt = new Date(events[0]!.at.getTime() - (events[0]!.status === 'applied' ? 0 : 1_800_000));
    const url = seed.url ?? '';
    const key = url ? urlKey(url) : '';
    return {
      row: {
        id: seed.id,
        company: seed.company,
        title: seed.title,
        location: seed.location,
        url,
        urlKey: key,
        source: seed.source,
        status: seed.status,
        notes: seed.notes ?? '',
        salary: seed.salary ?? '',
        arrangement: seed.arrangement ?? null,
        tags: seed.tags ?? [],
        favourite: seed.favourite ?? false,
        postingText: seed.postingText ?? null,
        companyMeta: seed.companyMeta ?? null,
        requirements: seed.requirements ?? null,
        tasks: seed.tasks ?? null,
        appliedAt: appliedEvent?.at ?? null,
        noResponseAt: seed.noResponseAt ?? null,
        createdAt,
        updatedAt: new Date(Math.max(lastEvent.at.getTime(), createdAt.getTime())),
        deletedAt: seed.deletedAt ?? null,
        trashedAt: seed.deletedAt ?? null,
      },
      events: events.map((event, index) => ({
        id: `demo-se-${seed.id}-${index}`,
        jobId: seed.id,
        status: event.status,
        at: event.at,
      })),
    };
  });

  const emailSeeds = [
    // Waiting for the owner's check on Home.
    {
      id: 'demo-email-pending-interview',
      from: 'Mara Lindner <mara.lindner@silberdistel-reisen.example>',
      subject: 'Einladung zum Erstgespräch – Product Owner Reiseplattform',
      excerpt: 'Guten Tag Frau Hoffmann, vielen Dank für Ihre Bewerbung. Wir würden Sie gern in einem ersten Gespräch kennenlernen. Passt Ihnen ein Termin in den nächsten Tagen?',
      receivedAt: onDay(1, 14),
      filedAt: onDay(1, 14),
      kind: 'interview' as const,
      phrase: 'erstgespräch',
      wordsKind: 'interview' as const,
      invited: true,
      jobId: 'demo-applied-3d',
      company: '',
      role: '',
      state: 'pending' as const,
    },
    {
      id: 'demo-email-pending-rejected',
      from: 'Recruiting <personal@morgenrot-immobilien.example>',
      subject: 'Ihre Bewerbung als Marketing Manager:in',
      excerpt: 'Guten Tag Frau Hoffmann, wir haben uns nach sorgfältiger Prüfung für eine andere Person entschieden. Wir wünschen Ihnen weiterhin viel Erfolg bei der Suche.',
      receivedAt: onDay(2, 10),
      filedAt: onDay(2, 10),
      kind: 'rejected' as const,
      phrase: 'andere person',
      wordsKind: 'rejected' as const,
      jobId: 'demo-applied-5d',
      company: '',
      role: '',
      state: 'pending' as const,
    },
    // It reads like a rejection, but an interview invitation is attached, so no status is suggested.
    {
      id: 'demo-email-pending-conflict',
      from: 'Ole Petersen <ole.petersen@hafenlicht-design.example>',
      subject: 'Your application as UI Engineer',
      excerpt: 'Hi Lena, Unfortunately, the position has been filled. A second one on the same team is still open, and we would like to meet you. The time is in the attached invite. Best, Ole Petersen',
      receivedAt: new Date(now.getTime() - 3_600_000),
      filedAt: new Date(now.getTime() - 3_600_000),
      kind: 'rejected' as const,
      phrase: 'position has been filled',
      wordsKind: 'rejected' as const,
      invited: true,
      jobId: 'demo-applied-1d',
      company: '',
      role: '',
      state: 'pending' as const,
    },

    // Older mail filed under jobs, already looked at.
    {
      id: 'demo-email-nordlicht-received',
      from: 'Jana Krüger <jana.krueger@nordlicht-software.example>',
      subject: 'Eingangsbestätigung Ihrer Bewerbung',
      excerpt: 'Vielen Dank für Ihre Bewerbung als Senior Frontend Engineer. Wir haben Ihre Unterlagen erhalten und melden uns in Kürze bei Ihnen.',
      receivedAt: onDay(0),
      filedAt: onDay(0),
      kind: 'received' as const,
      phrase: 'erhalten',
      wordsKind: 'received' as const,
      jobId: 'demo-applied-today',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-aurora-interview',
      from: 'Tobias Reimann <tobias.reimann@aurorahealth-labs.example>',
      subject: 'Einladung zum technischen Interview',
      excerpt: 'Gern möchten wir Sie zu einem technischen Gespräch mit unserem Frontend-Team einladen. Der Termin dauert etwa 60 Minuten und findet online statt.',
      receivedAt: onDay(3, 15),
      filedAt: onDay(3, 15),
      kind: 'interview' as const,
      phrase: 'einladung',
      wordsKind: 'interview' as const,
      jobId: 'demo-interview-1',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-rabenau-received',
      from: 'Jobs <jobs@rabenau-robotics.example>',
      subject: 'Bewerbungseingang: Software Engineer Controls',
      excerpt: 'Wir bestätigen den Eingang Ihrer Bewerbung und prüfen sie in den nächsten Tagen.',
      receivedAt: onDay(11, 11),
      filedAt: onDay(11, 11),
      kind: 'received' as const,
      phrase: 'eingang',
      wordsKind: 'received' as const,
      jobId: 'demo-interview-2',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-tresorwerk-interview',
      from: 'Nadia Özer <nadia.oezer@tresorwerk-fintech.example>',
      subject: 'Nächster Schritt: Gespräch mit dem Backend-Team',
      excerpt: 'Wir laden Sie herzlich zu einem Gespräch mit dem Backend-Team ein. Bitte nennen Sie uns zwei Terminvorschläge.',
      receivedAt: onDay(5, 13),
      filedAt: onDay(5, 13),
      kind: 'interview' as const,
      phrase: 'gespräch',
      wordsKind: 'interview' as const,
      jobId: 'demo-interview-3',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-gruenfeld-interview',
      from: 'Personal <personal@gruenfeld-mobilitaet.example>',
      subject: 'Einladung zum Kennenlernen – Mobile Developer',
      excerpt: 'Vielen Dank für Ihr Interesse. Wir möchten Sie gern in einem virtuellen Kennenlernen näher kennenlernen.',
      receivedAt: onDay(8, 12),
      filedAt: onDay(8, 12),
      kind: 'interview' as const,
      phrase: 'kennenlernen',
      wordsKind: 'interview' as const,
      jobId: 'demo-interview-4',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-blauwal-offer',
      from: 'Katrin Bode <katrin.bode@blauwalddata.example>',
      subject: 'Angebot für die Position Senior React Developer',
      excerpt: 'Wir freuen uns, Ihnen ein Angebot für die Position Senior React Developer zu unterbreiten. Anbei finden Sie die Eckpunkte und den Vertragsentwurf.',
      receivedAt: onDay(1, 10),
      filedAt: onDay(1, 10),
      kind: 'offer' as const,
      phrase: 'angebot',
      wordsKind: 'offer' as const,
      jobId: 'demo-offer-1',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-kontor-rejected',
      from: 'Kontor Nord <jobs@kontor-nord.example>',
      subject: 'Absage: Frontend Developer',
      excerpt: 'Vielen Dank für Ihr Interesse an einer Mitarbeit. Leider müssen wir Ihnen mitteilen, dass wir die Stelle anderweitig besetzen.',
      receivedAt: onDay(4, 12),
      filedAt: onDay(4, 12),
      kind: 'rejected' as const,
      phrase: 'leider',
      wordsKind: 'rejected' as const,
      jobId: 'demo-rejected-1',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-farnkraut-rejected',
      from: 'Farnkraut Studio <hello@farnkraut-studio.example>',
      subject: 'Ihre Bewerbung als Webentwickler:in',
      excerpt: 'Wir haben uns für eine andere Kandidatin entschieden und wünschen Ihnen alles Gute.',
      receivedAt: onDay(12, 9),
      filedAt: onDay(12, 9),
      kind: 'rejected' as const,
      phrase: 'andere kandidatin',
      wordsKind: 'rejected' as const,
      jobId: 'demo-rejected-2',
      company: '',
      role: '',
      state: 'accepted' as const,
    },
    {
      id: 'demo-email-ostwind-rejected',
      from: 'Ostwind Logistik <recruiting@ostwind-logistik.example>',
      subject: 'Absage nach Ihrer Bewerbung',
      excerpt: 'Vielen Dank für Ihre Zeit. Leider können wir Ihre Bewerbung in diesem Prozess nicht weiter berücksichtigen.',
      receivedAt: onDay(20, 15),
      filedAt: onDay(20, 15),
      kind: 'rejected' as const,
      phrase: 'leider',
      wordsKind: 'rejected' as const,
      jobId: 'demo-rejected-3',
      company: '',
      role: '',
      state: 'accepted' as const,
    },

    // Applications found in mail that are not on the board yet.
    {
      id: 'demo-email-found-kastanienhof-1',
      from: 'Kastanienhof Seniorenresidenz <bewerbung@kastanienhof.example>',
      subject: 'Eingangsbestätigung Ihrer Bewerbung als Verwaltungskraft',
      excerpt: 'Wir bestätigen den Eingang Ihrer Bewerbung als Verwaltungskraft in Teilzeit.',
      receivedAt: onDay(6, 11),
      filedAt: onDay(6, 11),
      kind: 'received' as const,
      phrase: 'eingang',
      wordsKind: 'received' as const,
      jobId: null,
      company: 'Kastanienhof Seniorenresidenz',
      role: 'Verwaltungskraft',
      state: 'found' as const,
    },
    {
      id: 'demo-email-found-kastanienhof-2',
      from: 'Kastanienhof Seniorenresidenz <bewerbung@kastanienhof.example>',
      subject: 'Ihre Bewerbung als Verwaltungskraft',
      excerpt: 'Leider haben wir uns für eine andere Bewerberin entschieden. Wir bedanken uns für Ihr Interesse.',
      receivedAt: onDay(4, 10),
      filedAt: onDay(4, 10),
      kind: 'rejected' as const,
      phrase: 'leider',
      wordsKind: 'rejected' as const,
      jobId: null,
      company: 'Kastanienhof Seniorenresidenz',
      role: 'Verwaltungskraft',
      state: 'found' as const,
    },
    {
      id: 'demo-email-found-kiesel',
      from: 'Bewerbung <bewerbung@kiesel-partner.example>',
      subject: 'Eingangsbestätigung: Buchhalter:in',
      excerpt: 'Vielen Dank für Ihre Bewerbung als Buchhalter:in. Wir melden uns nach Prüfung der Unterlagen.',
      receivedAt: onDay(9, 9),
      filedAt: onDay(9, 9),
      kind: 'received' as const,
      phrase: 'vielen dank',
      wordsKind: 'received' as const,
      jobId: null,
      company: 'Kiesel & Partner',
      role: 'Buchhalter:in',
      state: 'found' as const,
    },

    // Ignored application for the Trash and ignored mail widget and Settings.
    {
      id: 'demo-email-ignored-wolkenrand',
      from: 'Wolkenrand Medien <jobs@wolkenrand-medien.example>',
      subject: 'Ihre Bewerbung als Social Media Manager:in',
      excerpt: 'Leider müssen wir Ihnen mitteilen, dass wir die Stelle bereits besetzt haben.',
      receivedAt: onDay(15, 10),
      filedAt: onDay(15, 10),
      kind: 'rejected' as const,
      phrase: 'leider',
      wordsKind: 'rejected' as const,
      jobId: null,
      company: 'Wolkenrand Medien',
      role: 'Social Media Manager:in',
      state: 'ignored' as const,
    },
  ];

  const viewedJobs = [...new Set(emailSeeds.filter((email) => email.state === 'accepted' && email.jobId).map((email) => email.jobId!))];

  const activityRows = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', jobId: 'demo-applied-18d', kind: 'follow-up' as const,
      day: day(2), time: null, notes: 'Beim Recruiting nach dem Stand fragen.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', jobId: 'demo-saved-2', kind: 'deadline' as const,
      day: dayPlus(dayOf(now), 2), time: null, notes: 'Bewerbung fertigstellen und abschicken.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', jobId: 'demo-applied-1d', kind: 'follow-up' as const,
      day: dayPlus(dayOf(now), 4), time: null, notes: 'Kurzes Update per E-Mail.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', jobId: 'demo-interview-1', kind: 'interview' as const,
      day: dayPlus(dayOf(now), 1), time: '14:30', notes: 'Technisches Gespräch mit dem Team Lead, 60 Minuten online.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', jobId: 'demo-interview-2', kind: 'interview' as const,
      day: dayPlus(dayOf(now), 4), time: '10:00', notes: 'Vor Ort in Dresden, Eingang B.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6', jobId: 'demo-interview-3', kind: 'interview' as const,
      day: dayPlus(dayOf(now), 2), time: '16:00', notes: 'Systemdesign-Gespräch mit zwei Engineers.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7', jobId: 'demo-interview-4', kind: 'interview' as const,
      day: dayPlus(dayOf(now), 6), time: '11:00', notes: 'Kennenlernen mit dem Mobile-Team.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8', jobId: 'demo-interview-5', kind: 'interview' as const,
      day: dayPlus(dayOf(now), 3), time: '09:30', notes: 'Erstes Gespräch mit der Teamleitung.', completedAt: null,
    },
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9', jobId: 'demo-interview-1', kind: 'follow-up' as const,
      day: day(5), time: null, notes: 'Unterlagen nachgereicht.', completedAt: onDay(5, 17),
    },
  ];

  const calendarEntryRows = [
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', title: 'Career fair Berlin', day: dayPlus(dayOf(now), 3),
      time: '10:00', notes: 'Booths: Nordlicht Software, Rabenau Robotics. Lebensläufe mitnehmen.',
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', title: 'Networking call with former colleague', day: dayPlus(dayOf(now), 1),
      time: '18:00', notes: 'Fragen, wie es bei Blauwal Data im Team läuft.',
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', title: 'Agentur für Arbeit: Beratungstermin', day: day(2),
      time: '09:00', notes: 'Unterlagen zur Eigenbemühungen-Liste mitnehmen.',
    },
  ];

  const effortRows = [
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', day: day(0), employer: 'Career fair Berlin', position: '',
      kind: 'fair' as const, result: 'Zwei Recruiterinnen gesprochen',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2', day: day(1), employer: 'Silberdistel Reisen',
      position: 'Product Owner Reiseplattform', kind: 'call' as const, result: 'Einladung zum Erstgespräch',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3', day: day(3), employer: 'Agentur für Arbeit', position: '',
      kind: 'agency' as const, result: 'Beratungstermin vereinbart',
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4', day: day(6), employer: 'Kiesel & Partner',
      position: 'Buchhalter:in', kind: 'unsolicited' as const, result: 'Eingangsbestätigung erhalten',
    },
  ];

  const referenceRows = [
    {
      jobId: 'demo-applied-today',
      description: 'Nordlicht Software GmbH sucht für das Produktteam in Berlin eine Senior Frontend Engineer (React).\n\nAufgaben:\n- Weiterentwicklung der Webanwendung mit React, TypeScript und Next.js\n- Abstimmung mit Design und Backend\n- Code Reviews und technische Entscheidungen\n\nProfil:\n- Mehrjährige Erfahrung mit React und TypeScript\n- Freude an barrierefreien Oberflächen und automatisierten Tests\n- Deutsch und Englisch',
      contacts: [{ name: 'Jana Krüger', role: 'Tech Recruiter', email: 'jana.krueger@nordlicht-software.example' }],
      updatedAt: onDay(1, 12),
    },
    {
      jobId: 'demo-interview-1',
      description: 'Aurora Health Labs entwickelt eine digitale Patientenakte für Kliniken. Für unser Frontend-Team suchen wir eine erfahrene React-Entwicklerin oder einen erfahrenen React-Entwickler.\n\nWir arbeiten hybrid mit zwei Bürotagen pro Woche in München.',
      contacts: [{ name: 'Tobias Reimann', role: 'Engineering Manager', email: 'tobias.reimann@aurorahealth-labs.example' }],
      updatedAt: onDay(2, 12),
    },
  ];

  const prepRows = [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', jobId: 'demo-applied-today', createdAt: onDay(1, 13), updatedAt: onDay(1, 13),
      notes: 'Aufgaben im Produktteam: Energieplanung für Kommunen. Auf Barrierefreiheit und Testkultur im Anschreiben eingehen.',
      questions: 'Wie arbeitet das Team an Designsystem und Komponenten?\nWelche Rolle spielt Next.js im Rendering?',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2', jobId: 'demo-interview-1', createdAt: onDay(2, 15), updatedAt: onDay(2, 15),
      notes: 'Gespräch mit Team Lead. Auf digitale Patientenakte und Datenschutz vorbereiten.',
      questions: 'Wie sieht der Release-Prozess aus?\nWelche Teams arbeiten an der Patientenakte?',
    },
  ];

  const proposalRows = [
    {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      kind: 'edit' as const,
      jobId: 'demo-applied-1d',
      expectedRevision: 0,
      payload: { patch: { notes: 'Portfolio auf Nachfrage am Telefon nachgereicht.' }, reason: 'Noted from a phone call' },
      snapshot: { notes: '' },
      status: 'pending' as const,
      tokenName: 'Claude Desktop',
      createdAt: new Date(now.getTime() - 2 * 3_600_000),
    },
  ];

  const writeRows = async (tx: Db) => {
    await tx.insert(appSettings).values({
      id: 'app',
      judge: 'words',
      wordMatchingEnabled: true,
      accent: 'teal',
      accentUpdatedAt: onDay(15, 12),
    }).onConflictDoUpdate({
      target: appSettings.id,
      set: {
        judge: 'words',
        wordMatchingEnabled: true,
        accent: 'teal',
        accentUpdatedAt: onDay(15, 12),
        homeLayout: null,
        followUpTemplates: null,
      },
    });

    await tx.insert(jobs).values(jobRows.map((entry) => entry.row));
    await tx.insert(statusEvents).values(jobRows.flatMap((entry) => entry.events));

    await tx.insert(jobViews).values(viewedJobs.map((jobId) => ({ jobId, viewedAt: now })));
    await tx.insert(emails).values(emailSeeds);
    // Each interview invitation hangs off a cached message row.
    const invitations = [
      { emailId: 'demo-email-pending-interview', uid: 'demo-invite-silberdistel-1', days: 2, title: 'Erstgespräch – Product Owner Reiseplattform', organizer: 'Silberdistel Reisen' },
      { emailId: 'demo-email-pending-conflict', uid: 'demo-invite-hafenlicht-1', days: 7, title: 'Interview: UI Engineer', organizer: 'Hafenlicht Design' },
    ];
    await tx.insert(gmailMessages).values(invitations.map(({ emailId }) => {
      const email = emailSeeds.find(({ id }) => id === emailId)!;
      return {
        id: email.id,
        from: email.from,
        subject: email.subject,
        text: `${email.subject}\n\n${email.excerpt}`,
        receivedAt: email.receivedAt,
        queuedAt: email.receivedAt,
        fetchedAt: email.receivedAt,
        judgedAt: email.receivedAt,
        invited: true,
      };
    }));
    await tx.insert(interviewInvitations).values(invitations.map(({ emailId, days, ...invitation }) => {
      const startsAt = new Date(now.getTime() + days * DAY);
      startsAt.setUTCHours(13, 0, 0, 0);
      return { messageId: emailId, sequence: 0, method: 'REQUEST' as const, startsAt, ...invitation };
    }));

    await tx.insert(jobActivities).values(activityRows);
    await tx.insert(calendarEntries).values(calendarEntryRows);
    await tx.insert(effortEntries).values(effortRows);
    await tx.insert(jobReferences).values(referenceRows.map((row) => ({ ...row, contacts: row.contacts })));
    await tx.insert(jobPrepNotes).values(prepRows);
    await tx.insert(mcpProposals).values(proposalRows);
  };
  await writeRows(db);
}

export async function seedDemoDb(db: Db, now = new Date(), options: { transaction?: boolean } = {}): Promise<void> {
  if (options.transaction === false) {
    await seedDemoRows(db, now);
    return;
  }
  await db.transaction(async (tx) => seedDemoRows(tx as unknown as Db, now));
}
