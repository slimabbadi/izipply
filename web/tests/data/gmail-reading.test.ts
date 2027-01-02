import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { guessCompany, guessRole } from '@/lib/guess';
import { GMAIL_STALE_MS, gmailHealth } from '@/lib/gmail-account';
import { gmailMessage, readGmail } from '@/lib/gmail';
import { findMeaning, isNoise } from '@/lib/keywords';

describe('Gmail health', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const account = (patch: Record<string, unknown> = {}) => ({
    email: 'me@example.com',
    lastSuccessAt: new Date(now.getTime() - 60_000),
    needsReauth: false,
    problem: '',
    ...patch,
  });

  it('tells never connected, connected, stale and needs re-auth apart', () => {
    expect(gmailHealth(null, now)).toMatchObject({ state: 'never', email: '', lastSuccessAt: null });
    expect(gmailHealth(account(), now)).toMatchObject({ state: 'ok', email: 'me@example.com' });

    // Connected, but no check has succeeded for longer than the window.
    expect(gmailHealth(account({ lastSuccessAt: new Date(now.getTime() - GMAIL_STALE_MS - 1) }), now))
      .toMatchObject({ state: 'stale' });
    // A mailbox that never finished a read says so instead of pretending it did.
    expect(gmailHealth(account({ lastSuccessAt: null }), now)).toMatchObject({ state: 'stale', lastSuccessAt: null });

    expect(gmailHealth(account({ needsReauth: true, problem: 'Revoked.' }), now))
      .toMatchObject({ state: 'reauth', problem: 'Revoked.' });
    expect(gmailHealth(account({ problem: 'Gmail answered 500' }), now))
      .toMatchObject({ state: 'error', problem: 'Gmail answered 500' });
  });
});

describe('reading what an email means', () => {
  it.each([
    ['Leider müssen wir dir mitteilen, dass wir uns für einen anderen Bewerber entschieden haben.', 'rejected'],
    ['Wir können Ihre Bewerbung leider nicht berücksichtigen.', 'rejected'],
    ['Wir wünschen Dir für Deine weitere Suche alles Gute!', 'rejected'],
    ['Thank you for applying. After the interview, we have decided to move forward with other candidates.', 'rejected'],
    ['Unfortunately, we won’t be moving forward with your application.', 'rejected'],
    ['Thank you for applying! We’d love to invite you to a first interview.', 'interview'],
    ['Wir laden dich herzlich zu einem Gespräch mit unserem Team ein.', 'interview'],
    ['We are thrilled and pleased to offer you the position.', 'offer'],
    ['Anbei erhältst du deinen Arbeitsvertrag.', 'offer'],
    ['We have received your application. Unfortunately we cannot reply to everyone individually.', 'received'],
    ['Deine Bewerbung ist bei uns eingegangen.', 'received'],
    ['Thanks for applying! In the meantime, we invite you to learn more about us on our website.', 'received'],
    ['We would like to invite you for a short call next week.', 'interview'],
    ['Our office moved to a new address.', undefined],
    // Receipts that thank for the documents, for the interest, or for having applied.
    ['Vielen Dank für dein Interesse an unserer Agentur und die Zusendung deiner Bewerbungsunterlagen.', 'received'],
    ['Herzlichen Dank für die Zusendung Ihrer Bewerbungsunterlagen.', 'received'],
    ['Vielen Dank für Ihr Interesse an Initech und Ihre Bewerbung.', 'received'],
    ['Danke, dass du dich bei uns beworben hast!', 'received'],
    ['Wir bestätigen den Eingang Ihrer Bewerbungsunterlagen.', 'received'],
    ['Deine Bewerbung als Developer wurde erfolgreich versendet.', 'received'],
    ['Alex, your application was sent to Initech', 'received'],
    ['Vielen Dank für die Zusendung deiner Bewerbungsunterlagen. Leider müssen wir dir absagen.', 'rejected'],
    ['We appreciate your interest in our company and the time you invested in this application. We are carefully reviewing applications currently.', 'received'],
    ['We appreciate the time you invested in this application. We are carefully reviewing applications, but will not be moving forward with yours.', 'rejected'],
    ['Wir haben deine Bewerbung für die Position bei Schöne Dinge Für Alle GmbH erhalten', 'received'],
    // The same words when nobody has applied yet.
    ['We are carefully reviewing applications for our fellowship. Apply before Friday!', undefined],
    ['We are currently reviewing your application and wanted to ask about your notice period.', undefined],
    ['Wir haben deine Bewerbung für die Position bei Initech noch nicht erhalten.', undefined],
    ['Vielen Dank für Ihr Interesse. Wir bitten um Zusendung Ihrer Bewerbungsunterlagen.', undefined],
    ['Sobald wir Ihre Bewerbungsunterlagen erhalten haben, melden wir uns.', undefined],
    ['Nach Eingang Ihrer Bewerbungsunterlagen rufen wir Sie an.', undefined],
    ['Deine Bewerbung bei Initech wurde noch nicht abgeschickt.', undefined],
    ['Deine Bewerbung wurde an Initech nicht übermittelt.', undefined],
    ['Deine Bewerbung wurde an den Arbeitgeber noch nicht gesendet.', undefined],
    ['Your application to Initech has not been successfully submitted.', undefined],
    ['Wir freuen uns auf den Eingang Ihrer Bewerbungsunterlagen.', undefined],
    ['Du erhältst diesen Newsletter, weil du dich einmal bei uns beworben hast.', undefined],
    ['Vielen Dank für dein Interesse an unserem Newsletter.', undefined],
    ['Wir haben Ihre Unterlagen erhalten und prüfen Ihren Antrag.', undefined],
  ])('%s', (text, meaning) => {
    expect(findMeaning(text)?.meaning).toBe(meaning);
  });

  it.each([
    ['Neue Jobs für dich: Sichere dir deine Zusage. Unbefristeter Arbeitsvertrag.', undefined],
    ['Jobagent: passende Stellen mit unbefristetem Arbeitsvertrag', undefined],
    ['Your profile stands out for this popular role. Arbeitsvertrag unbefristet.', undefined],
    ['Unsere Empfehlung: Stelle mit schneller Zusage', undefined],
    ['Discover roles where teams can invite you to interview.', undefined],
    ['Create a profile and companies on Hired invite you to interview.', undefined],
    ['LeetCode Weekly Digest: try this week’s coding challenge', undefined],
    ['Take the daily coding challenge', undefined],
    // The same words in a real reply.
    ['Wir freuen uns, dir die Zusage für die Stelle zu geben.', 'offer'],
    ['Our teams would like to invite you to interview.', 'interview'],
    ['The hiring team was impressed and we invite you to an interview.', 'interview'],
    ['Our teams reviewed your application and invite you to an interview.', 'interview'],
    ['Please complete the coding challenge by Friday.', 'interview'],
    ['I saw your application and would love to set up a call.', 'interview'],
  ])('%s', (text, meaning) => {
    expect(findMeaning(text)?.meaning).toBe(meaning);
  });

  it.each([
    ['Complete our anonymous survey', 'Thank you for your application.', undefined],
    ['Ihre Meinung zählt – Feedback zu Ihrem Bewerbungsprozess', 'Vielen Dank für Ihre Bewerbung.', undefined],
    ['Fehlende Unterlagen', 'Vielen Dank für deine Bewerbung. Bitte sende uns dein Zeugnis.', undefined],
    ['Weitere Unterlagen zu Ihrer Bewerbung benötigt', 'Danke für Ihre Bewerbung, Dank für Ihre Bewerbung.', undefined],
    ['Rückfragen zu deiner Bewerbung', 'Thanks for applying.', undefined],
    ['Your application as Senior Full-Stack Engineer at Buying Labs', 'Thank you for applying. Complete our anonymous survey.', 'received'],
    ['Eingang deiner Bewerbung', 'Vielen Dank für deine Bewerbung. Fehlende Unterlagen kannst du nachreichen.', 'received'],
  ])('reads "%s" by its subject', (subject, text, meaning) => {
    expect(findMeaning(`${subject}\n${text}`, subject)?.meaning).toBe(meaning);
  });
});

describe('filtering automated mail', () => {
  const mail = (subject: string, from = 'Acme <careers@acme.de>') => ({ from, subject });

  it.each([
    mail('Neue Stellen für dich', 'Stepstone <info@jobagent.stepstone.de>'),
    mail('3 new questions', 'LeetCode <no-reply@leetcode.com>'),
    mail('This week in tech', 'A writer <writer@substack.com>'),
    mail('Level up', 'Brilliant <hello@updates.whybrilliant.com>'),
    mail('Stellen für dich', 'jobagent@example.de'),
    mail('Today', 'Board <digest@example.com>'),
    mail('Developer jobs', 'LinkedIn <jobalerts-noreply@linkedin.com>'),
    mail('Weekly Digest: Acme and more'),
    mail('our recommendation: Developer at Acme'),
    mail('Your profile stands out for this popular role'),
    mail('Your application was viewed by Acme', 'LinkedIn <jobs-noreply@linkedin.com>'),
    mail('Complete your application'),
    mail('Vervollständigen Sie Ihre Bewerbung'),
    mail('Reminder: Submit your application'),
    mail('Erinnerung: Schicken Sie Ihre Bewerbung ab'),
    mail('You’re almost there! Complete your application'),
    mail('Passwort erstellen'),
    mail('Security code for your application to Acme'),
    mail('Request for Consent to Process Your Personal Data'),
    mail('Bitte bestätige kurz deine E-Mail Adresse'),
    mail('Complete our anonymous survey'),
    mail('Ihre Meinung zählt – Feedback zu Ihrem Bewerbungsprozess'),
    mail('Your chat has gone quiet', 'Instaffo <notifications@app.instaffo.com>'),
    mail('Acme: your process is currently stuck', 'notifications@app.instaffo.com'),
    mail('Acme, dein Prozess hängt gerade fest', 'notifications@app.instaffo.com'),
    mail('Acme is still waiting for your reply', 'notifications@app.instaffo.com'),
    mail('One message away from talking to Acme', 'notifications@app.instaffo.com'),
    mail('Still pending: Your reply', 'notifications@app.instaffo.com'),
    mail('Noch offen: Deine Antwort auf die Nachricht von Acme', 'notifications@app.instaffo.com'),
    mail('Anna is waiting for your reply', 'notifications@app.instaffo.com'),
    mail('Acme is waiting for you', 'notifications@app.instaffo.com'),
    mail('How to move forward at Acme', 'notifications@app.instaffo.com'),
    mail('Reminder: Your interview invitation is waiting 💬', 'notifications@app.instaffo.com'),
    mail('Heben Sie sich mit einer kurzen Nachricht ab', 'Indeed <donotreply@indeed.com>'),
  ])('drops "$subject" from $from', (email) => {
    expect(isNoise(email)).toBe(true);
  });

  it.each([
    mail('Anna sent you a message about your application', 'Anna via LinkedIn <inmail-hit-reply@linkedin.com>'),
    mail('Your application to Developer at Acme', 'LinkedIn <jobs-noreply@linkedin.com>'),
    mail('Your application was viewed by Acme', 'Anna <anna@acme.de>'),
    mail('Rückfragen zu deiner Bewerbung'),
    mail('Fehlende Unterlagen'),
    mail('Weitere Unterlagen zu Ihrer Bewerbung benötigt'),
    mail('Complete your application: documents missing'),
    mail('Re: Complete your application'),
    mail('Your application as Senior Full-Stack Engineer at Buying Labs'),
    mail('Ein kurzes Update von uns'),
    mail('Thank you for your time!'),
    mail('Einladung zum Vorstellungsgespräch'),
    mail('Ihre Zusage und Ihr Arbeitsvertrag'),
    mail('Anna is still waiting for your reply'),
    mail('Your interview at Acme', 'Instaffo <notifications@app.instaffo.com>'),
    mail('Anna invited you to an interview', 'Instaffo <notifications@app.instaffo.com>'),
    mail('Acme wants to meet you 🎉', 'Instaffo <notifications@app.instaffo.com>'),
    mail('How to move forward at Acme', 'Anna <anna@acme.de>'),
    mail('Your chat has gone quiet', 'Anna <anna@notinstaffo.com>'),
    mail('Hello', 'Anna <anna@mysubstack.com>'),
    mail('Hello', '"jobagent@example.de" <anna@acme.de>'),
  ])('keeps "$subject" from $from', (email) => {
    expect(isNoise(email)).toBe(false);
  });
});

describe('guessing the company an application email is about', () => {
  const mail = (from: string, subject: string, text = '') => ({ from, subject, text });
  it.each([
    [mail('LinkedIn <jobs-noreply@linkedin.com>', 'Slim, your application was sent to Initech'), 'Initech'],
    [mail('Careers <noreply@ats.example>', 'Thank you for applying to Initech!'), 'Initech'],
    [mail('Hiring <x@greenhouse-mail.io>', 'Initech | Your application'), 'Initech'],
    [mail('Anna Muster <initech-gmbh-jobs@m.personio.de>', 'Deine Bewerbung als Developer'), 'Initech GmbH'],
    [mail('Initech Hiring Team <no-reply@ashbyhq.com>', 'Thanks for your interest'), 'Initech'],
    [mail('jane.doe@initech.de', 'Ihre Bewerbung vom 19.09.2026'), 'Initech'],
    [mail('Careers <noreply@greenhouse-mail.io>', 'Thank you for your application', 'We are glad about your interest in us.'), ''],
    [mail('LinkedIn <jobs-noreply@linkedin.com>', 'Your application to Engineer (TypeScript) | Remote | bis 85.000 € at Initech'), 'Initech'],
    [mail('Ann <ann@initech.example>', 'Thanks', 'Thank you for applying to the UI/UX Engineer role at Initech Labs. Sadly…'), 'Initech Labs'],
    [mail('Indeed <noreply@indeed.com>', 'Die Anzeige für eine Stelle als Developer (m/w/d) bei Initech GmbH wurde geschlossen.'), 'Initech GmbH'],
    [mail('Ann <ann@initech.de>', 'AW: Bewerbung auf die Stellenanzeige "Developer"'), 'Initech'],
    [mail('Instaffo <notifications@app.instaffo.com>', 'Initech GmbH & Co. KG wants to meet you 🎉'), 'Initech GmbH & Co. KG'],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Anna wants to meet you'), ''],
  ])('%o', (email, company) => {
    expect(guessCompany(email)).toBe(company);
  });

  it.each([
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Your application was sent to -> indeed'), ''],
    [mail('-> stepstone <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('-> Initech Team <noreply@greenhouse-mail.io>', 'Thanks'), 'Initech'],
    [mail('Jobs <no-reply@mail.recruitee-mail.com>', 'Thanks'), ''],
    [mail('Jobs <no-reply@recruitee-mailbox.com>', 'Thanks'), ''],
    [mail('Recruitee-mailbox Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Personio Recruiting <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Workday Careers <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Greenhouse Hiring <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Lever Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Ashby Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('SmartRecruiters Jobs <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung: wir werden uns bei Dir melden'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung bei Dir'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung bei Coopers Group AG erhalten'), 'Coopers Group AG'],
    [mail('Deine Bewerbung mgm technology partners gmbh <noreply@greenhouse-mail.io>', 'Thanks'), 'mgm technology partners gmbh'],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Your application to Hawk has been received'), 'Hawk'],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Thank you for applying to Initech Labs!'), 'Initech Labs'],
    // A company whose legal name carries a board's name is still an employer.
    [mail('Personio SE <jobs@ats.example>', 'Thanks'), 'Personio SE'],
  ])('cleans junk out of %o', (email, company) => {
    expect(guessCompany(email)).toBe(company);
  });

  it.each([
    ['Your application for Software Engineer job was submitted successfully', 'Software Engineer'],
    ['Your application for the Founding Full‑Stack Engineer and will get back to you within a few days', 'Founding Full-Stack Engineer'],
    ['Your application for Hawk has been received', ''],
    ['Your application for Product Engineer and your interest in our services', 'Product Engineer'],
    ['Ihre Bewerbung als Product Engineer', 'Product Engineer'],
  ])('keeps confirmation prose out of the role: %s', (subject, role) => {
    expect(guessRole(mail('x@initech.example', subject))).toBe(role);
  });

  it.each([
    ['Software Engineer, Web Development (all genders) - Initech Group', 'Software Engineer, Web Development'],
    ['Product Engineer (Web) – Initech Group', 'Product Engineer (Web)'],
    ['Re: Staff/ Senior Full Stack Engineer (all genders) - initech group', 'Staff/ Senior Full Stack Engineer'],
    ['Data Engineer - Platform - Initech Group', 'Data Engineer - Platform'],
    // Only the company this mail is from ends the role, and only a job title stands before it.
    ['Software Engineer - Hooli', ''],
    ['Complete our anonymous survey - Initech Group', ''],
    ['Your Software Engineer interview - Initech Group', ''],
    ['Update from the hiring manager - Initech Group', ''],
    ['New jobs for a Software Engineer - Initech Group', ''],
    ['Initech Group', ''],
  ])('reads the role in front of the company an applicant system signs with: %s', (subject, role) => {
    expect(guessRole(mail('Initech Group <noreply@candidates.workablemail.com>', subject), 'Initech Group')).toBe(role);
  });

  it.each([
    ['a gap after the German phrase', `für die Stelle${' '.repeat(8000)}!`, ''],
    ['the German phrase over and over', 'für die Stelle '.repeat(3000), ''],
    ['a gap after the applied-for position', `Bewerbung auf die Position${' '.repeat(8000)}!`, ''],
    ['the applied-for position over and over', 'auf die Position '.repeat(3000), ''],
    ['a gap before the company', `x${' '.repeat(40_000)} - Initech Group`, ''],
    ['a gap in the body', 'Hello', `für die Stelle${' '.repeat(1480)}!`],
  ])('reads hostile mail without stalling: %s', (_, subject, text) => {
    const started = performance.now();
    guessRole({ from: 'Initech Group <noreply@candidates.workablemail.com>', subject, text }, 'Initech Group');
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('reads the role a German receipt names', () => {
    const text = 'Ihre Bewerbung für die Stelle Software Engineer, Web Development (all genders) wurde erfolgreich übermittelt.';
    expect(guessRole({ ...mail('Workable <noreply@candidates.workablemail.com>', 'Danke für Ihre Bewerbung bei Initech Group'), text }, 'Initech Group'))
      .toBe('Software Engineer, Web Development');
  });

  it.each([
    ['Deine Bewerbung auf die Position Fullstack Developer (m/w/d) - E-Commerce mit Initech', '', 'Fullstack Developer'],
    ['Deine Bewerbung bei Initech - Wir haben deine Bewerbung erhalten', 'Danke für deine Bewerbung auf die Stelle Senior Frontend Entwickler:in und dein Interesse.', 'Senior Frontend Entwickler:in'],
    ['Deine Bewerbung', 'Vielen Dank für dein Interesse an der Position Product Owner bei Initech.', 'Product Owner'],
    ['Deine Bewerbung', 'Danke für deine Bewerbung als Leiter Vertrieb und Marketing und dein Interesse.', 'Leiter Vertrieb und Marketing'],
    ['Deine Bewerbung als SAP IST Consultant (m/w/d)', '', 'SAP IST Consultant'],
    ['Deine Bewerbung als Leiter Einkauf und die Logistik (m/w/d)', '', 'Leiter Einkauf und die Logistik'],
    // The mail never says which role.
    ['Deine Bewerbung', 'Danke für dein Interesse an der Stelle\nWir melden uns bald.', ''],
    ['Deine Bewerbung bei Initech - Wir haben deine Bewerbung erhalten', 'Wir melden uns, sobald die Stelle besetzt ist.', ''],
    ['Deine Bewerbung', 'Wir haben viele Bewerbungen auf die Stelle erhalten.', ''],
  ])('reads the role of "%s" / "%s" as "%s"', (subject, text, role) => {
    expect(guessRole(mail('Initech <jobs@initech.example>', subject, text), 'Initech')).toBe(role);
  });

  it('reads the role, and not the company, from the subject', () => {
    expect(guessRole(mail('x@initech.de', 'Ihre Bewerbung als Product Engineer (m/w/d)'))).toBe('Product Engineer');
    expect(guessRole(mail('x@lio.example', 'We got your application for Lio!'), 'Lio')).toBe('');
    expect(guessRole(mail('x@linkedin.com', 'Your application to Senior Engineer (TypeScript) | Remote at Initech'))).toBe('Senior Engineer');
  });
});

describe('reading a Gmail message', () => {
  const b64 = (s: string, encoding: BufferEncoding = 'utf8') => Buffer.from(s, encoding).toString('base64url');
  const read = (payload: object) => readGmail(gmailMessage.parse({ id: 'm1', internalDate: '1780000000000', payload }));

  it('prefers the plain text and leaves attachments out', () => {
    const got = read({
      mimeType: 'multipart/mixed',
      headers: [{ name: 'From', value: 'jobs@acme.de' }, { name: 'Subject', value: 'Ihre Bewerbung' }],
      parts: [
        { mimeType: 'multipart/alternative', parts: [
          { mimeType: 'text/plain', body: { data: b64('Für Sie') } },
          { mimeType: 'text/html', body: { data: b64('<p>HTML</p>') } },
        ] },
        { mimeType: 'text/plain', filename: 'cv.txt', body: { data: b64('attachment') } },
      ],
    });
    expect(got).toEqual({ id: 'm1', from: 'jobs@acme.de', subject: 'Ihre Bewerbung', text: 'Für Sie', receivedAt: new Date(1780000000000) });
  });

  it('reads emails that only have HTML', () => {
    const html = '<style>p{color:red}</style><p>F&uuml;r &amp;#8364;</p><p>Gr&#252;&szlig;e</p>';
    expect(read({ mimeType: 'text/html', body: { data: b64(html) } }).text.replace(/\s+/g, ' ').trim()).toBe('Für &#8364; Grüße');
  });

  it('drops characters the database refuses, from the text, an entity and the headers', () => {
    const headers = [{ name: 'From', value: 'Ac\0me <jobs@acme.de>' }, { name: 'Subject', value: 'Ihre\0 Bewerbung' }];
    const got = read({ mimeType: 'text/plain', headers, body: { data: b64('Hallo\0 Welt\nZeile') } });
    expect(got).toMatchObject({ from: 'Acme <jobs@acme.de>', subject: 'Ihre Bewerbung', text: 'Hallo Welt\nZeile' });
    expect(read({ mimeType: 'text/html', body: { data: b64('Hallo&#0;&#x0; Welt') } }).text).toBe('Hallo Welt');
  });

  it('keeps the address of a sender whose name is very long', () => {
    const headers = [{ name: 'From', value: `${'x'.repeat(50_000)} <jobs@acme.de>` }, { name: 'Subject', value: 'y'.repeat(50_000) }];
    const got = read({ mimeType: 'text/plain', headers });
    expect(got.from).toMatch(/^x+ <jobs@acme\.de>$/);
    expect([got.from.length, got.subject.length]).toEqual([1000, 1000]);
  });

  it.each(['<', '<!--', '<style ', '<script>', '<head', '<a', '<>', '&', '&#1', '<!-- --><style>'])('reads a large mail of %j quickly', (piece) => {
    const data = b64(piece.repeat(Math.ceil(2_000_000 / piece.length)));
    const start = performance.now();
    read({ mimeType: 'text/html', body: { data } });
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('turns HTML into the same text as the three replacements it stands for', () => {
    const reference = (html: string) => html
      .replace(/<!--[\s\S]*?--!?>|<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    const piece = fc.constantFrom('<', '>', '<!--', '-->', '--!>', '--', '<style', '<STYLE>', '</style>', '</Style>', '<script>', '</script>', '<head', '</head>', '<header>', '<p>', ' ', 'a', '<>', 'İ');
    fc.assert(fc.property(fc.array(piece, { maxLength: 14 }), (pieces) => {
      const html = pieces.join('');
      expect(read({ mimeType: 'text/html', body: { data: b64(html) } }).text).toBe(reference(html));
    }), { numRuns: 5000 });
  });

  it('reads older encodings', () => {
    const headers = [{ name: 'Content-Type', value: 'text/plain; charset="iso-8859-1"' }];
    expect(read({ mimeType: 'text/plain', headers, body: { data: b64('für', 'latin1') } }).text).toBe('für');
  });
});
