import { describe, expect, it } from 'vitest';
import { detectAts, extractJob, looksLikeConfirmation, parsePostingSections, urlKey } from '../src/lib/job';
import { DETAIL_LIMITS } from '../src/lib/job-details';
import { POSTING_TEXT_LIMIT, sanitizePostingText } from '../src/lib/posting-text';
import { syncApplication } from '../src/lib/sync-protocol';
import { WORKDAY_MATCHES } from '../src/lib/workday-hosts';
import { createLinkedInMatcher, isLinkedInJobsPage, linkedInJobId, LINKEDIN_HOST } from '../src/lib/linkedin-match';

function doc(html: string, title = ''): Document {
  const d = document.implementation.createHTMLDocument(title);
  d.body.innerHTML = html;
  return d;
}

describe('urlKey', () => {
  it('treats the description, form and confirmation of one posting as the same job', () => {
    const base = urlKey('https://jobs.lever.co/spotify/1234-abcd');
    expect(urlKey('https://jobs.lever.co/spotify/1234-abcd/apply')).toBe(base);
    expect(urlKey('https://jobs.lever.co/spotify/1234-abcd/thanks')).toBe(base);
    expect(urlKey('https://jobs.lever.co/spotify/1234-abcd/?utm_source=linkedin')).toBe(base);
    expect(urlKey('https://jobs.lever.co/spotify/9999')).not.toBe(base);
  });

  it('keeps the query parameters that identify a posting', () => {
    expect(urlKey('https://boards.greenhouse.io/embed/job_app?for=stripe&token=123')).toBe(
      'boards.greenhouse.io/embed/job_app?token=123&for=stripe',
    );
    expect(urlKey('https://stripe.com/jobs?gh_jid=1')).not.toBe(urlKey('https://stripe.com/jobs?gh_jid=2'));
  });

  it('loads the Workday content script on exactly the hosts detected as Workday', () => {
    for (const pattern of WORKDAY_MATCHES) {
      const host = /^\*:\/\/\*\.([^/]+)\/\*$/.exec(pattern)?.[1];
      expect(host).toBeDefined();
      expect(detectAts(new URL(`https://disney.wd5.${host}/en-US/careers`))?.ats.name).toBe('Workday');
    }
    expect(WORKDAY_MATCHES).toHaveLength(2);
    expect(detectAts(new URL('https://jobs.lever.co/spotify/1234'))?.ats.name).not.toBe('Workday');
  });

  it('strips Workday apply steps', () => {
    expect(urlKey('https://disney.wd5.myworkdayjobs.com/en-US/disneycareer/job/Burbank/Engineer_10001/apply/applyManually')).toBe(
      'disney.wd5.myworkdayjobs.com/en-us/disneycareer/job/burbank/engineer_10001',
    );
  });
});

describe('extractJob', () => {
  it('prefers JSON-LD JobPosting data', () => {
    const d = doc(
      `<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'JobPosting',
            title: 'Backend Engineer',
            hiringOrganization: { '@type': 'Organization', name: 'Stripe' },
            jobLocation: { address: { addressLocality: 'Dublin', addressCountry: 'IE' } },
          },
        ],
      })}</script><h1>Something else</h1>`,
    );
    const job = extractJob(d, 'https://job-boards.greenhouse.io/stripe/jobs/123');
    expect(job).toMatchObject({ title: 'Backend Engineer', company: 'Stripe', location: 'Dublin, IE', source: 'Greenhouse' });
  });

  it('reads Greenhouse page titles', () => {
    const job = extractJob(doc('', 'Job Application for Product Designer at Notion'), 'https://boards.greenhouse.io/notion/jobs/1');
    expect(job).toMatchObject({ title: 'Product Designer', company: 'Notion' });
  });

  it('falls back to the URL slug for the company', () => {
    const job = extractJob(doc('<h1>Senior ML Engineer</h1>'), 'https://jobs.ashbyhq.com/linear-app/abc');
    expect(job).toMatchObject({ title: 'Senior ML Engineer', company: 'Linear App', source: 'Ashby' });
  });
});

describe('looksLikeConfirmation', () => {
  it('spots thank-you pages', () => {
    expect(looksLikeConfirmation(doc('<h2>Thank you for applying!</h2>'))).toBe(true);
    expect(looksLikeConfirmation(doc('<h2>Apply for this job</h2>'))).toBe(false);
  });
});

describe('matching a LinkedIn posting', () => {
  const origin = `https://www.${LINKEDIN_HOST}`;
  const job = {
    id: 'job-1',
    company: 'Müller & Söhne',
    title: 'Platform Engineer',
    status: 'applied' as const,
    url: 'https://jobs.example.com/platform',
    urlKey: 'jobs.example.com/platform',
    history: [],
    updatedAt: 0,
  };
  const posting = { id: '101', company: 'Mueller & Soehne', title: 'PLATFORM ENGINEER!' };

  it('prefers the posting ID from the full URL or a scheme-less URL key to the name', () => {
    const direct = { ...job, url: `${origin}/jobs/view/platform-engineer-101/`, company: 'Different name' };
    const keyOnly = { ...job, url: '', urlKey: `${LINKEDIN_HOST}/jobs/search?currentJobId=101` };
    expect(createLinkedInMatcher([job, direct])(posting)).toEqual({ confidence: 'id', job: direct });
    expect(createLinkedInMatcher([job, keyOnly])(posting)).toEqual({ confidence: 'id', job: keyOnly });
    expect(linkedInJobId(`${origin}/jobs/view/101?currentJobId=202`)).toBe('101');
    expect(linkedInJobId('https://example.com/jobs/search?currentJobId=101')).toBeUndefined();
  });

  it('recognizes the search-results page LinkedIn introduced in 2026', () => {
    expect(isLinkedInJobsPage(new URL(`${origin}/jobs/search-results/?keywords=x`))).toBe(true);
    expect(linkedInJobId(`${origin}/jobs/search-results/?currentJobId=101&keywords=x`)).toBe('101');
  });

  it('treats a unique, normalized company and title match as possible', () => {
    expect(createLinkedInMatcher([job])(posting)).toEqual({ confidence: 'name', job });
  });

  it('matches a job imported from mail that keeps no posting link, past a gender marker', () => {
    const imported = { ...job, url: '', urlKey: '', status: 'applied' as const };
    expect(createLinkedInMatcher([imported])({ ...posting, title: 'Platform Engineer (m/w/d)' })).toEqual({
      confidence: 'name',
      job: imported,
    });
    expect(createLinkedInMatcher([imported])({ ...posting, title: 'Platform Engineer (all genders)' })).toEqual({
      confidence: 'name',
      job: imported,
    });
    // A different role is still a different job: at most the weaker company hint, never this posting.
    expect(createLinkedInMatcher([imported])({ ...posting, title: 'Senior Platform Engineer' })?.confidence).toBe('company');
  });

  it('ignores the company’s legal form, which LinkedIn and employer pages write differently', () => {
    const imported = { ...job, company: 'Knots GmbH', url: '', urlKey: '' };
    expect(createLinkedInMatcher([imported])({ company: 'Knots', title: 'Platform Engineer' })).toEqual({
      confidence: 'name',
      job: imported,
    });
    const group = { ...job, company: 'Bahn AG & Co. KG' };
    expect(createLinkedInMatcher([group])({ company: 'Bahn', title: 'Platform Engineer' })).toEqual({
      confidence: 'name',
      job: group,
    });
    // A company whose whole name is a legal form is left alone.
    const sas = { ...job, company: 'SAS GmbH' };
    expect(createLinkedInMatcher([sas])({ company: 'SAS', title: 'Platform Engineer' })).toEqual({
      confidence: 'name',
      job: sas,
    });
    expect(createLinkedInMatcher([{ ...job, company: 'SAS' }])({ company: 'SAS', title: 'Platform Engineer' })).toEqual({
      confidence: 'name',
      job: { ...job, company: 'SAS' },
    });
  });

  it('reads posting IDs from LinkedIn’s notification links', () => {
    expect(linkedInJobId(`${origin}/comm/jobs/view/101/?trk=eml-email`)).toBe('101');
    expect(linkedInJobId(`www.${LINKEDIN_HOST}/comm/jobs/view/platform-engineer-101`)).toBe('101');
    expect(linkedInJobId('https://example.com/comm/jobs/view/101')).toBeUndefined();
  });

  it('skips unrelated companies and falls back to the company for fuzzy titles', () => {
    const match = createLinkedInMatcher([job]);
    expect(match({ ...posting, company: 'Example.com' })).toBeUndefined();
    expect(match({ ...posting, title: 'Senior Platform Engineer' })).toEqual({ confidence: 'company', job });
    expect(match({ ...posting, title: 'Platform Engineering' })).toEqual({ confidence: 'company', job });
  });

  it('falls back to the company for ambiguous names and two different LinkedIn posting IDs', () => {
    const other = { ...job, url: 'https://jobs.example.com/another' };
    expect(createLinkedInMatcher([job, other])(posting)).toEqual({ confidence: 'company', job });
    const elsewhere = { ...job, url: `${origin}/jobs/view/202` };
    expect(createLinkedInMatcher([elsewhere])(posting)).toEqual({ confidence: 'company', job: elsewhere });
  });

  it('tags the company with its latest applied or rejected job and ignores other statuses', () => {
    const rejected = { ...job, title: 'Data Engineer', status: 'rejected' as const, updatedAt: 2 };
    const saved = { ...job, title: 'SRE', status: 'saved' as const, updatedAt: 3 };
    const role = { ...posting, title: 'Designer' };
    expect(createLinkedInMatcher([job, rejected, saved])(role)).toEqual({ confidence: 'company', job: rejected });
    expect(createLinkedInMatcher([saved])(role)).toBeUndefined();
  });

  it('keeps the applied row when the same posting is also tracked without an applied status', () => {
    const saved = { ...job, url: `${origin}/jobs/view/101`, status: 'saved' as const, updatedAt: 2 };
    expect(createLinkedInMatcher([job, saved])(posting)).toEqual({ confidence: 'name', job });
    // A newer save next to an older application is still one posting: the application is what counts.
    const applied = { ...job, url: `${origin}/jobs/view/101`, updatedAt: 1 };
    const later = { ...applied, status: 'saved' as const, updatedAt: 3 };
    expect(createLinkedInMatcher([applied, later])(posting)).toEqual({ confidence: 'id', job: applied });
  });

  it('leaves a posting tracked only as saved or filled unmarked', () => {
    const saved = { ...job, status: 'saved' as const };
    const filled = { ...job, status: 'filled' as const, updatedAt: 1 };
    expect(createLinkedInMatcher([saved, filled])(posting)).toBeUndefined();
  });
});

const ldScript = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const posting = (extra: object) => ldScript({ '@type': 'JobPosting', title: 'Backend Engineer', hiringOrganization: { name: 'Acme' }, ...extra });
const ACME = 'https://careers.acme.example/jobs/1';

describe('parsePostingSections', () => {
  it('splits an English posting and stops at the benefits', () => {
    const found = parsePostingSections([
      'About the role', 'We build payments.',
      'What you’ll do:', '• Design APIs', '• Review code', '• design apis.',
      'What you bring', '- 5 years of TypeScript', '- SQL experience', 'Nice to have', '- Kafka',
      'Benefits', '- Free lunch',
      'Equal opportunity employer', 'Everyone is welcome.',
    ].join('\n'));
    expect(found).toEqual({
      tasks: ['Design APIs', 'Review code'],
      requirements: ['5 years of TypeScript', 'SQL experience', 'Kafka'],
    });
  });

  it('reads German headings, unbulleted lists, inline bullets and wrapped lines', () => {
    const found = parsePostingSections([
      'Deine Aufgaben (m/w/d):', 'Schnittstellen entwickeln', 'Code Reviews',
      'Dein Profil', '• Java • SQL',
      '• Sehr gute', 'deutsche Sprachkenntnisse',
      'Wir bieten dir', '• Obstkorb',
    ].join('\r\n'));
    expect(found).toEqual({
      tasks: ['Schnittstellen entwickeln', 'Code Reviews'],
      requirements: ['Java', 'SQL', 'Sehr gute deutsche Sprachkenntnisse'],
    });
  });

  it.each(['Requirements / Qualifications', 'Skills & Experience', 'Anforderungen', 'Das bringst du mit', 'Who you are'])(
    'knows "%s" as requirements', (heading) => {
      expect(parsePostingSections(`${heading}\n- Kotlin`).requirements).toEqual(['Kotlin']);
    });

  it('takes an inline heading, and ends a list at prose or an unknown heading', () => {
    expect(parsePostingSections('Requirements: a driving licence\nResponsibilities\n- Deliver\nApply before Friday.\n- Not a task')).toMatchObject({
      requirements: ['a driving licence'], tasks: ['Deliver'],
    });
    expect(parsePostingSections('Tasks\n- Deliver\nFun facts:\n- We have a dog').tasks).toEqual(['Deliver']);
  });

  it('finds nothing in text without known headings', () => {
    expect(parsePostingSections('We are hiring.\n- Come join us')).toEqual({ requirements: [], tasks: [] });
  });

  it('caps the count and length of items', () => {
    const many = Array.from({ length: 100 }, (_, i) => `- Item ${i} ${'x'.repeat(900)}`).join('\n');
    const { requirements } = parsePostingSections(`Requirements\n${many}`);
    expect(requirements).toHaveLength(DETAIL_LIMITS.items);
    expect(requirements[0]).toHaveLength(DETAIL_LIMITS.item);
  });

  it('reads terms only from explicit wording', () => {
    expect(parsePostingSections('Full-time, hybrid working. Salary: €60,000 - €75,000.').companyMeta).toEqual({
      workMode: 'Hybrid', employmentType: 'Full-time', salary: '€60,000 - €75,000',
    });
    expect(parsePostingSections('We run a hybrid cloud. This is not a remote position. Salary: 3 reviews a year.').companyMeta).toBeUndefined();
  });
});

describe('extractJob posting details', () => {
  it('reads company details, requirements and tasks from JSON-LD', () => {
    const d = doc(posting({
      hiringOrganization: {
        name: 'Acme', sameAs: ['https://www.linkedin.com/company/acme', 'https://acme.example'], industry: 'Logistics',
        numberOfEmployees: { '@type': 'QuantitativeValue', minValue: 51, maxValue: 200 }, description: '<p>We move <b>boxes</b>.</p>',
      },
      employmentType: ['FULL_TIME', 'CONTRACTOR'],
      baseSalary: { currency: 'EUR', value: { minValue: 60000, maxValue: 75000, unitText: 'YEAR' } },
      jobLocationType: 'TELECOMMUTE',
      qualifications: '<ul><li>TypeScript</li><li><p>SQL</p></li></ul>',
      skills: 'Kafka, Docker',
      responsibilities: ['Ship features', 'Mentor others'],
      description: '&lt;h3&gt;Your tasks&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Run on-call&lt;/li&gt;&lt;/ul&gt;',
    }));
    expect(extractJob(d, ACME)).toMatchObject({
      companyMeta: {
        website: 'https://acme.example/', industry: 'Logistics', size: '51–200', description: 'We move boxes.',
        employmentType: 'Full-time, Contract', salary: 'EUR 60,000–75,000 per year', workMode: 'Remote',
      },
      requirements: ['TypeScript', 'SQL', 'Kafka', 'Docker'],
      tasks: ['Ship features', 'Mentor others', 'Run on-call'],
    });
  });

  it.each([
    ['Greenhouse', 'job__description'],
    ['Workday', 'x" data-automation-id="jobPostingDescription'],
    ['LinkedIn', 'jobs-description__content'],
    ['Ashby', '_descriptionText_abc'],
  ])('reads the %s description from the page', (_, name) => {
    const d = doc(`<meta name="description" content="Acme ships parcels.">
      <div class="${name}"><h2>Responsibilities</h2><ul><li>Deliver</li></ul>
      <p><strong>Requirements</strong></p><ul><li>Licence</li></ul></div>
      <a href="https://acme.example">Company website</a>`);
    expect(extractJob(d, 'https://boards.greenhouse.io/acme/jobs/1')).toMatchObject({
      tasks: ['Deliver'], requirements: ['Licence'],
      companyMeta: { description: 'Acme ships parcels.', website: 'https://acme.example/' },
    });
  });

  it('still reads requirements and tasks when the description shares a form and uses header section titles', () => {
    const d = doc(`<div class="job-post"><form>
      <header><h2>Requirements</h2></header><ul><li>SQL</li><li>TypeScript</li></ul>
      <header><h2>Responsibilities</h2></header><ul><li>Ship features</li></ul>
    </form></div>`);
    expect(extractJob(d, ACME)).toMatchObject({
      requirements: ['SQL', 'TypeScript'],
      tasks: ['Ship features'],
    });
  });

  it('never reads form labels or controls as requirements', () => {
    const d = doc(`<main><h2>Your profile</h2><form><label>First name</label><select><option>Germany</option></select>
      <button>Submit</button></form></main>`);
    expect(extractJob(d, ACME)).not.toHaveProperty('requirements');
  });

  it('leaves every detail out when the page says nothing, so nothing already saved is cleared', () => {
    const job = extractJob(doc('<h1>Developer</h1>'), ACME);
    for (const key of ['companyMeta', 'requirements', 'tasks']) expect(job).not.toHaveProperty(key);
  });

  it.each([
    ['broken JSON', '<script type="application/ld+json">{"@type": "JobPosting",</script>'],
    ['wrong types everywhere', posting({
      hiringOrganization: null, employmentType: 7, baseSalary: { value: { minValue: 'lots' } }, qualifications: 12,
      responsibilities: { nested: { deep: true } }, skills: [null, [], {}], description: 42, jobLocationType: {},
    })],
  ])('survives %s', (_, html) => {
    const job = extractJob(doc(`${html}<h1>Developer</h1>`), ACME);
    expect(job.title).toBeTruthy();
    for (const key of ['companyMeta', 'requirements', 'tasks']) expect(job).not.toHaveProperty(key);
  });

  it('keeps hostile markup inert and drops scripts, script addresses and characters Postgres refuses', () => {
    const d = doc(posting({
      hiringOrganization: { name: 'Acme', sameAs: 'javascript:alert(1)', url: 'data:text/html,x', industry: 'A\u0000B\ud800C' },
      description: '<h3>Requirements</h3><ul><li><img src=x onerror="globalThis.pwned=1">Java<script>globalThis.pwned=2</script></li></ul>',
      responsibilities: ['x'.repeat(5000)],
    }));
    const job = extractJob(d, ACME);
    expect(job.requirements).toEqual(['Java']);
    expect(job.tasks).toEqual(['x'.repeat(DETAIL_LIMITS.item)]);
    expect(job.companyMeta).toEqual({ industry: 'ABC' });
    expect(globalThis).not.toHaveProperty('pwned');
    expect(syncApplication.safeParse({ ...job, id: 'a', status: 'saved', notes: '', createdAt: 1, updatedAt: 1, history: [] }).success).toBe(true);
  });

  it('does not take a work mode from a title that only contains the word', () => {
    expect(extractJob(doc('<h1>Remote Sensing Engineer</h1>'), ACME)).not.toHaveProperty('companyMeta');
    expect(extractJob(doc('<h1>Engineer (Hybrid)</h1>'), ACME).companyMeta).toEqual({ workMode: 'Hybrid' });
  });
});

describe('extractJob posting text', () => {
  it('saves JSON-LD descriptions as plain text with paragraph and list breaks', () => {
    const d = doc(posting({
      description: '<p>Build <strong>reliable</strong> APIs.</p><ul><li>Own the queue</li><li>Review code</li></ul>',
    }));
    const text = extractJob(d, ACME).postingText;
    expect(text).toContain('Build reliable APIs.');
    expect(text).toMatch(/Build reliable APIs\.\n+.*- Own the queue/s);
    expect(text).toMatch(/Own the queue\n+.*- Review code/s);
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it('reads a known ATS description container when there is no JSON-LD description', () => {
    const greenhouse = extractJob(doc(`<div class="job__description"><h2>About the role</h2>
      <p>Acme ships parcels.</p><ul><li>Own the queue</li></ul></div>`), 'https://boards.greenhouse.io/acme/jobs/1');
    expect(greenhouse.postingText).toContain('Acme ships parcels.');
    expect(greenhouse.postingText).toContain('- Own the queue');

    const workday = extractJob(doc(`<div data-automation-id="jobPostingDescription">
      <p>Disney builds parks.</p></div>`), 'https://disney.wd5.myworkdayjobs.com/job/1');
    expect(workday.postingText).toBe('Disney builds parks.');
  });

  it('falls back to a single main-content block only when the page clearly is a posting', () => {
    const d = doc(`<main><h1>Backend Engineer</h1>
      <p>We are looking for a backend engineer to build payment APIs in TypeScript. You will work with
      PostgreSQL and our platform team in Berlin.</p></main>`);
    const job = extractJob(d, ACME);
    expect(job.postingText).toContain('build payment APIs in TypeScript');
    expect(job.companyMeta).toBeUndefined();
  });

  it('prefers the fuller match when a generic description class matches several blocks', () => {
    const d = doc(`<div class="company-description">Acme builds things.</div>
      <div class="job-description"><p>We are hiring a backend engineer to build payment APIs in TypeScript and PostgreSQL.</p></div>`);
    const text = extractJob(d, ACME).postingText;
    expect(text).toContain('We are hiring a backend engineer');
    expect(text).not.toContain('Acme builds things.');
  });

  it.each([
    ['a login form', '<main><h1>Sign in</h1><p>Enter your email and password to continue.</p><form><input type="email" name="email"><input type="password" name="password"></form></main>'],
    ['a blank page', '<main></main>'],
    ['an application form page', '<main><h1>Apply now</h1><form><input name="email"><input name="phone"><textarea name="q"></textarea></form></main>'],
    ['a thank-you page', '<main><h1>Thank you for applying</h1><p>We have received your application and will get back to you soon.</p></main>'],
  ])('saves nothing from %s', (_, html) => {
    expect(extractJob(doc(html), ACME)).not.toHaveProperty('postingText');
  });

  it('never reads form values or typed text, and keeps hostile HTML inert', () => {
    const d = doc(posting({
      description: '<p>Hello</p><script>globalThis.pwned = 2</script><img src=x onerror="globalThis.pwned = 1"><a href="javascript:globalThis.pwned = 3">Apply</a>',
    }));
    const job = extractJob(d, ACME);
    expect(job.postingText).toContain('Hello');
    expect(job.postingText).toContain('Apply');
    expect(job.postingText).not.toMatch(/<script|onerror|pwned/i);
    expect(globalThis).not.toHaveProperty('pwned');

    const page = extractJob(doc(`<div class="job__description"><p>Role text.</p><script>globalThis.pwned = 4</script>
      <textarea>typed secret</textarea><input value="field value"><div contenteditable="true">edited text</div></div>`), ACME);
    expect(page.postingText).toBe('Role text.');
    expect(globalThis).not.toHaveProperty('pwned');
  });

  it('cleans the text and caps it without splitting a surrogate pair', () => {
    expect(sanitizePostingText('one\r\ntwo\u0000three\tfour')).toBe('one\ntwothree\tfour');

    const exact = 'a'.repeat(POSTING_TEXT_LIMIT - 2) + '😀' + 'tail';
    expect(extractJob(doc(posting({ description: exact })), ACME).postingText).toBe('a'.repeat(POSTING_TEXT_LIMIT - 2) + '😀');

    const boundary = 'a'.repeat(POSTING_TEXT_LIMIT - 1) + '😀' + 'tail';
    const capped = extractJob(doc(posting({ description: boundary })), ACME).postingText!;
    expect(capped).toBe('a'.repeat(POSTING_TEXT_LIMIT - 1));
    expect(capped).toHaveLength(POSTING_TEXT_LIMIT - 1);
    expect(capped).not.toMatch(/[\uD800-\uDFFF]/);
  });

  it('leaves the earlier text alone when an application form page has no description', () => {
    const formPage = doc(`<main><h1>Apply now</h1><form><input name="first"><input name="last"><input name="email"></form></main>`);
    const job = extractJob(formPage, 'https://boards.greenhouse.io/acme/jobs/1/apply');
    expect(job).not.toHaveProperty('postingText');
  });
});
