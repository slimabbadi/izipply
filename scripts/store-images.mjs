// Renders the Chrome Web Store screenshots and promotional tiles to docs/images/store/ from the built
// extension and invented data. Run it after a UI change, before uploading a new listing:
//   pnpm build && node scripts/store-images.mjs
// Browser: Playwright's own Chromium, or the one in E2E_CHROMIUM.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const root = new URL('..', import.meta.url).pathname;
const extension = join(root, 'dist/chrome-mv3');
const output = join(root, 'docs/images/store');
const SCREEN = { width: 1280, height: 800 };
// The width Chrome gives a side panel next to a 1280 px window; the page gets the rest.
const PANEL = 400;
const origin = 'https://jobs.fieldwork-labs.example';

const DAY = 86_400_000;
const now = Date.now();
const job = (id, company, title, location, status, days, extra = {}) => {
  const at = now - days * DAY;
  const url = `https://jobs.${id}.example/${id}`;
  return {
    id, company, title, location, url, urlKey: `${id}.example/${id}`, source: 'Company site', status,
    createdAt: at, updatedAt: at, notes: '', history: [{ status, at }],
    ...(status !== 'saved' && status !== 'filled' && { appliedAt: at }), ...extra,
  };
};

const data = {
  settings: { lastBackupAt: now },
  profile: {
    firstName: 'Mira', lastName: 'Lindqvist', email: 'mira@example.com', phone: '+49 30 5550142', city: 'Berlin',
    country: 'Germany', location: 'Berlin, Germany', portfolio: 'https://mira.example', currentTitle: 'Frontend Engineer',
    currentCompany: 'Tidewater Maps', yearsExperience: '6', noticePeriod: '3 months', startDate: '1 April',
    englishLevel: 'C1', germanLevel: 'C2',
    address1: 'Beispielweg 12', postalCode: '10115', state: 'Berlin', workAuthorized: 'yes', needsSponsorship: 'no',
    willingToRelocate: 'no', salary: '78.000 € a year', school: 'Example University', degree: 'Master of Science',
    major: 'Computer Science', gradYear: '2020',
  },
  resume: { name: 'mira-lindqvist-cv.pdf', type: 'application/pdf', size: 8, dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' },
  answers: [
    { id: 'a1', question: 'How did you hear about us?', answer: 'A friend who works on your maps team', updatedAt: now - 2 * DAY },
    { id: 'a2', question: 'Do you prefer remote or office work?', answer: 'Hybrid, with two or three days in the office', updatedAt: now - 4 * DAY },
    { id: 'a3', question: 'Which project are you most proud of?', answer: 'An offline map editor that field teams use without a connection for days at a time. I built the sync and the drawing tools.', updatedAt: now - 9 * DAY },
  ],
  applications: [
    job('brightwater', 'Brightwater Energy', 'Product Engineer', 'Hamburg', 'saved', 0),
    job('cobalt-atlas', 'Cobalt Atlas', 'Frontend Developer', 'Remote', 'saved', 1),
    job('harbor-analytics', 'Harbor Analytics', 'Senior Frontend Engineer', 'Remote', 'applied', 0),
    job('northwind-systems', 'Northwind Systems', 'Full-stack Developer', 'Hamburg', 'applied', 2),
    job('pinecrest', 'Pinecrest Robotics', 'UI Engineer', 'Munich', 'applied', 5),
    job('kestrel-health', 'Kestrel Health', 'Product Engineer', 'Remote', 'interviewing', 8),
    job('silverline', 'Silverline Transit', 'Web Platform Engineer', 'Berlin', 'interviewing', 11),
    job('lumen-freight', 'Lumen Freight', 'Engineering Lead', 'Munich', 'offer', 21),
    job('orbit-retail', 'Orbit Retail', 'Backend Engineer', 'Remote', 'rejected', 16),
  ],
};

const field = (id, label, attrs = '') => `<div><label for="${id}">${label}</label><input id="${id}" ${attrs}></div>`;
const form = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Staff Engineer, Maps at Fieldwork Labs</title>
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Staff Engineer, Maps',
    hiringOrganization: { '@type': 'Organization', name: 'Fieldwork Labs' },
    jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', addressLocality: 'Berlin' } },
  })}</script>
<style>
body{margin:0;background:#fff;color:#1d2433;font:15px/1.5 "Liberation Sans",Arial,sans-serif}
header{padding:16px 48px;border-bottom:1px solid #e3e6ec;font-weight:700;font-size:17px}
main{padding:24px 48px;max-width:720px}
h1{font-size:26px;line-height:1.2;margin:0}
main>p{margin:4px 0 20px;color:#5a6375}
form{display:grid;grid-template-columns:1fr 1fr;gap:16px 20px}
form>.wide{grid-column:1/-1}
label{display:block;font-weight:700;font-size:14px;margin-bottom:5px}
input,textarea{box-sizing:border-box;width:100%;font:inherit;padding:9px 11px;border:1px solid #a9b1c0;border-radius:4px;background:#fff;color:inherit}
textarea{height:76px;resize:none}
button{justify-self:start;font:inherit;font-weight:700;padding:10px 20px;border:0;border-radius:4px;background:#24418f;color:#fff}
</style></head><body><header>Fieldwork Labs</header><main><h1>Staff Engineer, Maps</h1><p>Berlin, hybrid</p>
<form id="application" onsubmit="event.preventDefault()">
${field('first_name', 'First name', 'autocomplete="given-name" required')}
${field('last_name', 'Last name', 'autocomplete="family-name" required')}
${field('email', 'Email address', 'type="email" autocomplete="email" required')}
${field('phone', 'Phone', 'type="tel" autocomplete="tel"')}
${field('notice', 'Notice period')}
${field('website', 'Website or portfolio', 'type="url"')}
<div class="wide"><label for="resume">Resume/CV</label><input id="resume" type="file" accept=".pdf"></div>
<div class="wide"><label for="heard">How did you hear about us?</label><input id="heard"></div>
<div class="wide"><label for="why">Why do you want to work at Fieldwork Labs?</label><textarea id="why" required></textarea></div>
<button type="submit">Submit application</button></form></main></body></html>`;

const mark = readFileSync(join(root, 'src/ui/brand.tsx'), 'utf8').match(/MARK = '([^']+)'/)[1];
const [body, corner] = mark.split(/(?<=Z)/);

/** A form being filled, drawn with the brand's own shapes. Google asks for saturated colour and no text. */
function tile(width, height) {
  const unit = height / 280;
  const row = (y, w, filled) => `<rect x="0" y="${y}" width="${w}" height="34" rx="10" fill="${filled ? '#b6f9ea' : 'none'}" stroke="${filled ? '#b6f9ea' : '#0e0d12'}" stroke-width="3"/>
    ${filled ? `<path d="M${w - 27} ${y + 17}l6 6 11-12" fill="none" stroke="#0e0d12" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}`;
  const rows = 150;
  const scene = 152 + 34 + rows;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#56ceb7"/>
    <g transform="translate(${(width - scene * unit) / 2} 0) scale(${unit})">
      <g transform="translate(0 64) scale(${152 / 48}) translate(-8 -8)"><path d="${body}" fill="#0e0d12"/><path d="${corner}" fill="#f9f9fa"/></g>
      <g transform="translate(186 72)">${row(0, rows, true)}${row(51, rows, true)}${row(102, rows, false)}</g>
    </g></svg>`;
}

mkdirSync(output, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'izipply-store-'));
const context = await chromium.launchPersistentContext(profile, {
  ...(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : { channel: 'chromium' }),
  headless: true, viewport: SCREEN, deviceScaleFactor: 1, colorScheme: 'dark', reducedMotion: 'reduce', locale: 'en-US',
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  // The owner agreed on the welcome page; without this every page shows it.
  await worker.evaluate((value) => chrome.storage.local.set(value), { ...data, consent: true });
  const settled = (page) => page.waitForFunction(() => document.fonts.status === 'loaded' && !document.querySelector('[aria-busy="true"]'));
  const save = async (page, name) => {
    await settled(page);
    await page.screenshot({ path: join(output, name), animations: 'disabled' });
  };
  const activate = (url) => worker.evaluate(async (target) => {
    const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === target);
    await chrome.tabs.update(tab.id, { active: true });
  }, url);

  // The form next to the side panel, as Chrome shows them after a click on the toolbar icon. The panel
  // is a separate browser surface, so the two are captured apart and joined at their real widths.
  const page = await context.newPage();
  await page.setViewportSize({ width: SCREEN.width - PANEL, height: SCREEN.height });
  await page.route(`${origin}/**`, (route) => route.fulfill({ contentType: 'text/html', body: form }));
  await page.goto(`${origin}/maps`);
  await page.locator('[data-jobfill-ui]').first().waitFor({ state: 'attached' });
  const panel = await context.newPage();
  await panel.setViewportSize({ width: PANEL, height: SCREEN.height });
  await panel.goto(`chrome-extension://${id}/sidepanel.html`);
  await activate(page.url());
  await panel.reload();
  const fill = panel.locator('.next-primary');
  await fill.filter({ hasText: /^Fill \d+ fields?$/ }).waitFor();
  await settled(panel);
  const [left, right] = [await page.screenshot(), await panel.screenshot({ animations: 'disabled' })];
  const sheet = await context.newPage();
  await sheet.setContent(`<body style="margin:0;display:flex">${[left, right].map((shot) => `<img src="data:image/png;base64,${shot.toString('base64')}">`).join('')}`);
  await save(sheet, '1-ready-to-fill.png');
  await sheet.close();

  await activate(page.url());
  await fill.click();
  await page.waitForFunction(() => document.querySelector('#email').value !== '');
  await page.setViewportSize(SCREEN);
  await save(page, '2-filled.png');
  await page.close();
  await panel.close();

  const dashboard = await context.newPage();
  for (const [name, hash, heading] of [
    ['3-jobs.png', 'applications', 'Jobs'], ['4-profile.png', 'profile', 'Profile'], ['5-saved-answers.png', 'answers', 'Saved answers'],
  ]) {
    await dashboard.goto(`chrome-extension://${id}/dashboard.html#${hash}`);
    await dashboard.getByRole('heading', { level: 1, name: heading }).waitFor();
    await save(dashboard, name);
  }

  for (const [name, width, height] of [['promo-small-440x280.png', 440, 280], ['promo-marquee-1400x560.png', 1400, 560]]) {
    await dashboard.goto('about:blank');
    await dashboard.setViewportSize({ width, height });
    await dashboard.setContent(`<body style="margin:0">${tile(width, height)}`);
    await save(dashboard, name);
  }
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
