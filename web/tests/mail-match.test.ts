import { describe, expect, it } from 'vitest';
import { guessCompany, guessRole, statedEmployer } from '@/lib/guess';
import { isAutomatedSender } from '@/lib/keywords';
import {
  companyFromDisplay, isNewApplication, matchMail, namesAgree, ORDINARY_COMPANY_WORDS, parseSender,
  registrableLabel, rolesAgree, searchableCompany, type MatchableJob,
} from '@/lib/mail-match';

const job = (company: string, id = company, title = 'Developer', appliedAt: Date | null = null): MatchableJob =>
  ({ id, company, title, status: 'applied', appliedAt });
const companies = (...names: string[]) => names.map((name) => {
  const entry = job(name);
  return { job: entry, key: searchableCompany(entry.company, entry.title) };
});
const matched = (names: string[], mail: { from: string; subject: string; text: string }, stated = '') =>
  matchMail(companies(...names), mail, stated).found.map((entry) => entry.company);

describe('sender parsing and domain labels', () => {
  it('separates display name, local part and domain, and finds the registrable label', () => {
    expect(parseSender('"Example Person" <Example.Person@Acme.co.uk>')).toEqual({
      address: 'example.person@acme.co.uk', local: 'example.person', domain: 'acme.co.uk', display: 'Example Person',
    });
    expect(registrableLabel('acme.co.uk')).toBe('acme');
    expect(registrableLabel('reply.de')).toBe('reply');
    expect(registrableLabel('adesso-group.com')).toBe('adesso-group');
    expect(registrableLabel('mail.x.com')).toBe('x');
    expect(registrableLabel('reply.experteer.de')).toBe('experteer');
    expect(registrableLabel('iqm.teamtailor-mail.com')).toBe('teamtailor-mail');
  });

  it.each([
    ['Procure Ai', 'ProcureAI', true],
    ['Titanom', 'Titanom Solutions', true],
    ['Müller GmbH', 'Mueller', true],
    ['Concept Reply GmbH', 'Concept Reply', true],
    ['Acme', 'Acme GmbH', true],
    ['Reply', 'Concept Reply', false],
    ['Reply', 'Reply Group', true],
  ])('names %s and %s agree: %s', (one, other, agree) => {
    expect(namesAgree(one, other)).toBe(agree);
  });

  it('matches a registrable domain label with a trailing group suffix or public suffix, never a local part or subdomain', () => {
    expect(matched(['Reply'], { from: 'Jobs <job@reply.de>', subject: 'Hi', text: '' })).toEqual(['Reply']);
    expect(matched(['Adesso'], { from: 'Jobs <jobs@adesso-group.com>', subject: 'Hi', text: '' })).toEqual(['Adesso']);
    expect(matched(['Acme'], { from: 'Jobs <jobs@acme.co.uk>', subject: 'Hi', text: '' })).toEqual(['Acme']);
    expect(matched(['Reply'], { from: 'no-reply@mail.x.com', subject: 'Hi', text: '' })).toEqual([]);
    expect(matched(['Reply'], { from: 'do_not_reply@mail.x.com', subject: 'Hi', text: '' })).toEqual([]);
    expect(matched(['Reply'], { from: 'no-reply@reply.experteer.de', subject: 'Hi', text: '' })).toEqual([]);
    expect(matched(['Reply'], { from: 'inmail-hit-reply@linkedin.com', subject: 'Hi', text: '' })).toEqual([]);
  });

  it('reads the company a person signs for after a dash, only when that part has a legal form', () => {
    expect(companyFromDisplay('Rowan Example - brightmoor GmbH')).toBe('brightmoor GmbH');
    expect(companyFromDisplay('Rowan Example | Northwind AG')).toBe('Northwind AG');
  });

  it('reads a display name with team words removed and rejects person names and platforms', () => {
    expect(companyFromDisplay('Concept Reply GmbH Recruiting Team')).toBe('Concept Reply GmbH');
    expect(matched(['Reply', 'Concept Reply'], { from: 'Concept Reply GmbH Recruiting Team <no-reply@news.example>', subject: 'Hi', text: '' }))
      .toEqual(['Concept Reply']);
    expect(matched(['Reply'], { from: 'Emma Jacobs from Stepstone <emma@stepstone.de>', subject: 'Hi', text: '' })).toEqual([]);
    expect(companyFromDisplay('Titanom Group')).toBe('Titanom Group');
    expect(companyFromDisplay('Skalar')).toBe('Skalar');
    expect(companyFromDisplay('Procure Ai')).toBe('Procure Ai');
    expect(companyFromDisplay('Anna Muster')).toBe('');
    expect(companyFromDisplay('Jobs')).toBe('');
  });

  it('uses a Personio local slug and a system subdomain slug as the company, never the platform domain', () => {
    expect(matched(['Personio', 'Acme'], { from: 'Example <acme-jobs@m.personio.de>', subject: 'Hi', text: '' })).toEqual(['Acme']);
    expect(matched(['Personio'], { from: 'Jobs <jobs@personio.de>', subject: 'Hi', text: '' })).toEqual([]);
    expect(matched(['IQM', 'Teamtailor'], { from: 'Example <no-reply@iqm.teamtailor-mail.com>', subject: 'Hi', text: '' })).toEqual(['IQM']);
  });
});

describe('a sender or text written to be slow', () => {
  // The sender form took 0.7 s at 16,000 spaces, and the text took 0.4 s.
  it.each([
    ['spaces inside the display name', { from: `"a${' '.repeat(16_000)}x" <a@acme.com>`, subject: '', text: '' }],
    ['spaces after an application phrase', { from: 'a@acme.com', subject: '', text: `applying to ${' '.repeat(16_000)}` }],
  ])('reads %s in linear time', (_, mail) => {
    const start = performance.now();
    guessCompany(mail);
    guessRole(mail);
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('cuts a display name at 300 characters and refuses an address longer than mail allows', () => {
    const long = parseSender(`"${'Acme '.repeat(100)}" <jobs@acme.com>`);
    expect(long.display).toHaveLength(300);
    expect(long.domain).toBe('acme.com');
    expect(parseSender(`${'a'.repeat(311)}@acme.com`).domain).toBe('acme.com');
    expect(parseSender(`${'a'.repeat(312)}@acme.com`)).toMatchObject({ address: '', local: '', domain: '' });
  });

  it('reads a company padded with spaces as the same name', () => {
    const sender = parseSender('"Nord   Labs  via  Example" <x@example.com>');
    expect(companyFromDisplay(sender.display, sender)).toBe('Nord Labs');
  });
});

describe('stated employer and name agreement', () => {
  it('lets only the stated employer claim the email, never another employer in the body', () => {
    const mail = {
      from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Alex, your application was sent to Doctario GmbH',
      text: 'Annapurna also has roles. Thank you for applying to Doctario GmbH!',
    };
    expect(matched(['Annapurna', 'Doctario GmbH'], mail, 'Doctario GmbH')).toEqual(['Doctario GmbH']);
    const none = matchMail(companies('Annapurna'), mail, 'Vinlivt');
    expect(none.found).toEqual([]);
    expect(none.statedNotOnBoard).toBe(true);
  });

  it('agrees names after legal forms, umlauts and spaces, and leading whole words only', () => {
    expect(matched(['ProcureAI'], { from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Hi', text: '' }, 'Procure Ai'))
      .toEqual(['ProcureAI']);
    expect(matched(['Titanom Solutions'], { from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Hi', text: '' }, 'Titanom'))
      .toEqual(['Titanom Solutions']);
    expect(matched(['Concept Reply'], { from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Hi', text: '' }, 'Reply'))
      .toEqual([]);
  });
});

describe('running text and ordinary words', () => {
  it('keeps two-word companies in the body, but never one-word names from running text', () => {
    expect(matched(['Titanom Solutions', 'Reply', 'Acme'], {
      from: 'News <news@other.example>', subject: 'Update', text: 'We spoke about Titanom Solutions and Acme; please reply.',
    })).toEqual(['Titanom Solutions']);
  });

  it('matches a one-word company in the subject only in the exact spelling with a capital, unless ordinary', () => {
    expect(matched(['Skalar'], { from: 'News <news@other.example>', subject: 'Skalar update', text: '' })).toEqual(['Skalar']);
    expect(matched(['Skalar'], { from: 'News <news@other.example>', subject: 'skalar update', text: '' })).toEqual([]);
    expect(matched(['Acme'], { from: 'News <news@other.example>', subject: 'ACME update', text: '' })).toEqual([]);
    expect(matched(['Reply'], { from: 'News <news@other.example>', subject: 'Reply update', text: '' })).toEqual([]);
    for (const word of ['reply', 'hero', 'staff', 'range', 'monday', 'develop', 'google', 'apple', 'join', 'indeed', 'personio', 'linkedin', 'xing', 'cal', 'hawk', 'kake', 'notion', 'linear', 'stripe']) {
      expect(ORDINARY_COMPANY_WORDS.has(word)).toBe(true);
    }
    expect(matched(['MONDAY'], { from: 'News <news@other.example>', subject: 'MONDAY update', text: '' })).toEqual([]);
  });
});

describe('applicant systems and automated senders', () => {
  it.each([
    ['Titanom Group <no-reply@workablemail.com>', 'Titanom Group'],
    ['Skalar <no-reply@teamtailor-mail.com>', 'Skalar'],
    ['Procure Ai <no-reply@revolut.com>', 'Procure Ai'],
    ['Initech Hiring Team <no-reply@ashbyhq.com>', 'Initech'],
    ['Concept Reply <no-reply@workablemail.com>', 'Concept Reply'],
    ['Concept Reply via LinkedIn <jobs-noreply@linkedin.com>', 'Concept Reply'],
    ['Anna Muster <no-reply@iqm.teamtailor-mail.com>', 'Iqm'],
    ['Jobs <no-reply@workablemail.com>', ''],
    ['Jobs <no-reply@teamtailor-mail.com>', ''],
    ['Jobs <no-reply@ashbyhq.com>', ''],
    ['Jobs <no-reply@revolut.com>', ''],
    ['Anna Muster <no-reply@ashbyhq.com>', ''],
    ['Emma Jacobs from Stepstone <emma@stepstone.de>', ''],
  ])('guesses the company for %s as %j', (from, company) => {
    expect(guessCompany({ from, subject: 'Thanks', text: '' })).toBe(company);
  });

  it.each([
    ['no-reply@acme.de', true],
    ['noreply@acme.de', true],
    ['do_not_reply@acme.de', true],
    ['do-not-reply@acme.de', true],
    ['notifications@acme.de', true],
    ['notification@acme.de', true],
    ['mailer-daemon@acme.de', true],
    ['updates@acme.de', true],
    ['digest@acme.de', true],
    ['jobs@acme.de', false],
    ['hr@acme.de', false],
    ['anna@acme.de', false],
    ['inmail-hit-reply@linkedin.com', false],
  ])('reads %s as automated: %s', (from, automated) => {
    expect(isAutomatedSender(from)).toBe(automated);
  });
});

describe('the company in a confirmation', () => {
  const guess = (from: string, subject: string, text = '') => guessCompany({ from, subject, text });

  it.each([
    ['Nordlicht <noreply@candidates.workablemail.com>', 'Product Engineer (Web) - Nordlicht', 'Nordlicht'],
    ['Workable <noreply@candidates.workablemail.com>', 'Thanks for applying to nordlicht', 'nordlicht'],
    ['noreply@mail.nordlicht.jobs', 'Bewerbung bei Nordlicht: Status-Update', 'Nordlicht'],
    ['Nordlicht Group <recruiting@nordlicht-group.example>', 'Deine Bewerbung bei \u200bnordlicht SE\u200b', 'nordlicht SE'],
    ['"Nordlicht Handel/Senior Frontend Developer" <nordlicht.handel@recruitee-mailbox.com>', 'Confirmation of receipt', 'Nordlicht Handel'],
    ['Vermittler <hello@talent.vermittler.example>', 'Vermittler | Gespräch bestätigt: Web Developer bei NORDLICHT', 'NORDLICHT'],
    ['Nordlicht Hiring Team <hiring@nordlicht.example>', 'Application Received - Thank You!', 'Nordlicht'],
  ])('reads %s, "%s" as %s', (from, subject, company) => {
    expect(guess(from, subject)).toBe(company);
  });

  it.each([
    // Not a first name the list knows: the domain tells the recruiter from the employer.
    ['Robin Beispiel <candidate-7f3k2q@karriere.nordwerft.example>', 'Nordwerft'],
    ['"Robin van Beispiel" <bewerbung@nordwerft.example>', 'Nordwerft'],
    // Initials that only begin the domain's name are a coincidence, and a name in another script has none.
    ['Noel Ortiz <candidate-1@nordwerft.example>', 'Nordwerft'],
    ['Иван Пример <candidate-1@nordwerft.example>', 'Nordwerft'],
    // The display names the company: its domain is close, or a word says so.
    ['Concept Reply <jobs@reply.example>', 'Concept Reply'],
    ['Nordlicht Handel <jobs@nordlicht-handel.example>', 'Nordlicht Handel'],
    ['Blaue Laterne GmbH <jobs@bl-gruppe.example>', 'Blaue Laterne GmbH'],
    ['Blaue Laterne Studios <jobs@bl-gruppe.example>', 'Blaue Laterne Studios'],
    ['Laterne <jobs@bl-gruppe.example>', 'Laterne'],
    ['Blaue Laterne <jobs@bl-gruppe.example>', 'Blaue Laterne'],
    ['Nord Licht <karriere@nl.example>', 'Nord Licht'],
    // An applicant system's domain says nothing about the employer.
    ['Blaue Laterne <noreply@candidates.workablemail.com>', 'Blaue Laterne'],
  ])('tells the employer from a recruiter in %s: %s', (from, company) => {
    expect(guess(from, 'Deine Bewerbung')).toBe(company);
  });

  it.each([
    ['Schön, dass du dich auf die Stelle bei der Nordlicht GmbH beworben hast.', 'Nordlicht GmbH'],
    ['Danke für deine Bewerbung bei der Nordlicht Gruppe und deine Mühen.', 'Nordlicht Gruppe'],
    ['Danke für dein Interesse an der Nordlicht Gruppe und deine Mühen.', 'Nordlicht Gruppe'],
    ['Danke für deine Bewerbung bei Die Laterne.', 'Die Laterne'],
  ])('drops the sentence around the name in "%s"', (text, company) => {
    expect(guess('jobs@mail.example', 'Hallo', text)).toBe(company);
  });

  it.each([
    'Schön, dass du deine Bewerbung bei uns entdecken konntest.',
    'Deine Bewerbung ist bei uns eingegangen.',
    'Wir wollen dich mit der Bewerbung bei der Stellensuche unterstützen.',
    'Thank you for applying to Fullstack Developers.',
  ])('names no employer from "%s"', (text) => {
    expect(statedEmployer({ from: 'YER <noreply@yer.example>', subject: 'Danke', text })).toBe('');
  });

  it('never takes a role or the writer of a LinkedIn InMail as the company', () => {
    expect(guess('Robin Beispiel <inmail-hit-reply@linkedin.com>', 'Job Application | Senior Full Stack | Germany | Remote')).toBe('');
  });

  it('does not read a phrase about the role or team as a company in "applying to our …"', () => {
    expect(guess('Workable <noreply@candidates.workablemail.com>', 'Thank you for applying to our team')).toBe('');
  });

  it.each(['Data Scientist', 'Product Owner', 'Tech Lead', 'Solutions Architect'])('reads the employer after the role in "applying to %s at …"', (role) => {
    expect(guess('Workable <noreply@candidates.workablemail.com>', `Thank you for applying to ${role} at Nordlicht`)).toBe('Nordlicht');
  });

  it.each([
    '"Max Beispiel / Engineering Manager" <max.beispiel@mail.linkedin.com>',
    '"Robin Beispiel / Hiring Manager" <robin.beispiel@greenhouse.io>',
    '"Anna Beispiel / Hiring Manager" <noreply@greenhouse.io>',
  ])('never takes the person in %s as the company', (from) => {
    expect(guess(from, 'Hello')).not.toMatch(/^(?:Max|Robin|Anna) Beispiel$/);
  });

  it('keeps two employers on one Workable address apart', () => {
    const mail = { from: 'Südwind <noreply@candidates.workablemail.com>', subject: 'Software Engineer - Südwind', text: 'We decided not to move forward.' };
    expect(matched(['Workablemail', 'Candidates', 'Nordlicht', 'Südwind'], mail, statedEmployer(mail))).toEqual(['Südwind']);
  });
});

describe('re-application threshold', () => {
  const received = new Date('2026-11-01T09:00:00Z');
  const day = 86_400_000;
  it('treats a receipt as new only after every matching application is more than 14 days older', () => {
    expect(isNewApplication('received', received, [{ appliedAt: new Date(received.getTime() - 15 * day) }])).toBe(true);
    expect(isNewApplication('received', received, [{ appliedAt: new Date(received.getTime() - 14 * day) }])).toBe(false);
    expect(isNewApplication('received', received, [{ appliedAt: null }])).toBe(false);
    expect(isNewApplication('interview', received, [{ appliedAt: new Date(received.getTime() - 60 * day) }])).toBe(false);
    expect(isNewApplication('received', received, [
      { appliedAt: new Date(received.getTime() - 60 * day) },
      { appliedAt: new Date(received.getTime() - 2 * day) },
    ])).toBe(false);
    expect(isNewApplication('received', received, [
      { appliedAt: new Date(received.getTime() - 60 * day) },
      { appliedAt: new Date(received.getTime() - 30 * day) },
    ])).toBe(true);
  });
});

describe('one role in two wordings', () => {
  it.each([
    ['React Senior Developer', 'React Senior Developer (Full-Stack, Inhouse)', true],
    ['Softwareentwickler (m/w/d)', 'Softwareentwickler', true],
    ['', 'Software Engineer', true],
    ['Software Engineer', 'Software Architect', false],
    ['Fullstack-Entwickler', 'Senior Fullstack Developer', false],
  ])('%s and %s: %s', (one, other, same) => {
    expect(rolesAgree(one, other)).toBe(same);
    expect(rolesAgree(other, one)).toBe(same);
  });
});
