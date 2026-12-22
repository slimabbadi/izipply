import { fileURLToPath } from 'node:url';
import { LINKEDIN_HOST } from '../src/lib/linkedin-match';
import { expect, test, turnOnSync } from './fixtures';
import { seedJob } from './seed';

const origin = `https://www.${LINKEDIN_HOST}`;
const jobsPage = `${origin}/jobs/search/?currentJobId=101`;
const fixture = fileURLToPath(new URL('../tests/fixtures/linkedin-jobs.html', import.meta.url));
const badge = '[data-jobfill-linkedin-badge]';

test('LinkedIn highlighting follows the Tools preference, navigation, and job sync in an open tab', async ({
  context, extensionId, server, token,
}) => {
  // Serve static HTML to the production match pattern and block every other request to this origin.
  await context.route(`${origin}/**`, (route) =>
    route.request().url() === jobsPage ? route.fulfill({ path: fixture }) : route.abort());
  const dashboard = await context.newPage();
  await dashboard.goto(`chrome-extension://${extensionId}/dashboard.html`);

  const addJob = async (id: string, company: string, role: string, status: 'applied' | 'rejected') => {
    await dashboard.getByRole('button', { name: 'Add job' }).click();
    const drawer = dashboard.getByRole('dialog', { name: 'Add a job' });
    await drawer.getByLabel('Link to the posting').fill(`${origin}/jobs/view/${id}`);
    await drawer.getByLabel('Company').fill(company);
    await drawer.getByLabel('Role').fill(role);
    await drawer.getByLabel('Status').selectOption(status);
    await drawer.getByRole('button', { name: 'Add job' }).click();
    await expect(drawer).toBeHidden();
  };
  // Off until the owner turns it on.
  await dashboard.evaluate(() => chrome.storage.local.set({ 'tool:linkedin-highlighter': true }));
  await addJob('101', 'Example Systems', 'Platform Engineer', 'applied');
  await addJob('202', 'Example Labs', 'Research Engineer', 'rejected');
  await addJob('909', 'Example Studio', 'UX Researcher', 'rejected');

  const jobs = await context.newPage();
  await jobs.goto(jobsPage);
  const detail = jobs.locator('article').locator(badge);
  const firstCard = jobs.getByRole('listitem').filter({ hasText: 'Platform Engineer' });
  const rejectedCard = jobs.getByRole('listitem').filter({ hasText: 'Research Engineer' });
  const companyCard = jobs.getByRole('listitem').filter({ hasText: 'Product Designer' });

  await expect(firstCard.locator(badge)).toHaveText(/^Applied/);
  await expect(rejectedCard.locator(badge)).toHaveText(/^Rejected/);
  await expect(companyCard.locator(badge)).toHaveText(/^Other role rejected/);
  await expect(companyCard).not.toHaveCSS('background-image', /linear-gradient/);
  await expect(detail).toHaveText(/^Applied/);
  await expect(firstCard.locator(badge)).toHaveCSS('pointer-events', 'none');
  await expect(firstCard.locator(badge).locator('time')).toHaveCSS('pointer-events', 'auto');
  await expect(firstCard).toHaveCSS('background-image', /linear-gradient/);
  await expect(firstCard).toHaveCSS('box-shadow', 'rgb(92, 157, 250) 4px 0px 0px 0px inset');
  await expect(rejectedCard).toHaveCSS('box-shadow', 'rgb(242, 114, 127) 4px 0px 0px 0px inset');
  await expect(companyCard).toHaveCSS('box-shadow', /3px 0px 0px 0px inset/);
  await expect(firstCard.locator(badge)).not.toHaveCSS('color', await jobs.locator('body').evaluate((body) => getComputedStyle(body).color));

  await dashboard.getByRole('link', { name: 'Tools', exact: true }).click();
  await expect(dashboard.getByRole('heading', { name: 'Tools' })).toBeVisible();
  const toggle = dashboard.getByRole('checkbox', { name: 'LinkedIn job highlighter' });
  await expect(toggle).toBeChecked();

  await dashboard.screenshot({ path: 'e2e/output/tools/tools-page.png' });
  await jobs.emulateMedia({ colorScheme: 'light' });
  await jobs.screenshot({ path: 'e2e/output/tools/linkedin-highlight-light.png' });
  await jobs.emulateMedia({ colorScheme: 'dark' });
  await jobs.screenshot({ path: 'e2e/output/tools/linkedin-highlight-dark.png' });

  await jobs.evaluate(() => history.pushState({}, '', '?currentJobId=202'));
  await expect(detail).toHaveCount(0);
  await jobs.getByRole('heading', { level: 1 }).getByRole('link').evaluate((link) => {
    link.setAttribute('href', '/jobs/view/202');
    link.textContent = 'Research Engineer';
  });
  await expect(detail).toHaveText(/^Rejected/);

  await jobs.evaluate(() => history.pushState({}, '', '/feed/'));
  await expect(jobs.locator(badge)).toHaveCount(0);
  await jobs.evaluate(() => history.pushState({}, '', '/jobs/collections/recommended/?currentJobId=202'));
  await expect(detail).toHaveText(/^Rejected/);

  const newCard = jobs.getByRole('listitem').filter({ hasText: 'Product Designer' });
  await newCard.evaluate((card, posting) => {
    const title = card.querySelector('a');
    const company = card.querySelector('p');
    if (title) title.textContent = posting.title;
    if (company) company.textContent = posting.company;
  }, seedJob);
  const syncedCard = jobs.getByRole('listitem').filter({ hasText: seedJob.title });
  await expect(syncedCard.locator(badge)).toHaveCount(0);

  await turnOnSync(dashboard, server, token);
  await expect(syncedCard.locator(badge)).toHaveText('Possibly applied today · Open in izipply');
  await expect(syncedCard.locator(badge).getByRole('link', { name: 'Open in izipply' }))
    .toHaveAttribute('href', `${new URL(server).origin}/jobs/${seedJob.id}`);
  await jobs.emulateMedia({ colorScheme: 'light' });
  await syncedCard.screenshot({ path: 'e2e/output/tools/linkedin-highlight-link.png' });

  await dashboard.getByRole('link', { name: 'Tools', exact: true }).click();
  await expect(toggle).toBeChecked();
  await toggle.uncheck();
  await expect(jobs.locator(badge)).toHaveCount(0);
  await expect(jobs.locator('[data-jobfill-linkedin-status]')).toHaveCount(0);
  await expect(firstCard.getByRole('link', { name: 'Platform Engineer' })).toHaveAttribute('href', '/jobs/view/101');
});

test('the side panel lists a results page without touching it, and follows the job picked there', async ({ context, extensionId }) => {
  // LinkedIn opens the first result by itself.
  await context.route(`${origin}/**`, (route) =>
    route.request().url() === jobsPage ? route.fulfill({ path: fixture }) : route.abort());
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 380, height: 860 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await panel.evaluate(async (url) => {
    const at = Date.now();
    await chrome.storage.local.set({
      applications: [{
        id: 'listed', company: 'Example Labs', title: 'Research Engineer', location: '', url, urlKey: url, source: 'LinkedIn',
        status: 'applied', appliedAt: at, createdAt: at, updatedAt: at, notes: '', history: [{ status: 'applied', at }],
      }],
    });
  }, `${origin}/jobs/view/202`);

  const results = await context.newPage();
  await results.goto(jobsPage);
  const html = () => results.evaluate(() => document.documentElement.outerHTML);
  const before = await html();
  await results.bringToFront();

  const rows = panel.locator('.side-job');
  const headline = panel.getByRole('heading', { level: 1 });
  await expect(headline).toHaveText('4 new jobs');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toContainText('Applied today');
  await expect(rows.nth(2)).toContainText('New');
  expect(await html()).toBe(before);
  await panel.screenshot({ path: 'e2e/output/tools/side-panel-jobs.png' });

  // The menu opens over the list; it used to push every job down the panel.
  const placeOfFirst = () => rows.first().evaluate((row) => row.getBoundingClientRect().top);
  const place = await placeOfFirst();
  await panel.getByRole('button', { name: 'Menu' }).click();
  await expect(panel.locator('.next-menu')).toBeVisible();
  expect(await placeOfFirst()).toBe(place);
  await panel.keyboard.press('Escape');
  await expect(panel.locator('.next-menu')).toHaveCount(0);

  // Picking a job changes the address at once; LinkedIn draws the posting and names it in the tab later, and empties cards
  // that scroll away. The panel must never be one job behind.
  await results.evaluate(() => {
    document.title = 'Platform Engineer | Example Systems | LinkedIn';
    document.querySelector('ul')?.addEventListener('click', (event) => {
      event.preventDefault();
      const card = (event.target as Element).closest('li');
      const link = card?.querySelector('a');
      const [title, company] = [link?.textContent ?? '', card?.querySelector('p')?.textContent ?? ''];
      history.pushState({}, '', `?currentJobId=${link?.getAttribute('href')?.split('/').pop() ?? ''}`);
      setTimeout(() => {
        const open = document.querySelector('article h1 a');
        open?.setAttribute('href', link?.getAttribute('href') ?? '');
        if (open) open.textContent = title;
        document.title = `${title} | ${company} | LinkedIn`;
      }, 400);
    });
  });
  const detail = panel.locator('.side-open');
  for (const [title, company] of [['Product Designer', 'Example Studio'], ['Software Engineer', 'Example Industries'], ['Platform Engineer', 'Example Systems']] as const) {
    await results.getByRole('list').getByRole('link', { name: title }).click();
    await expect(headline).toHaveText(title);
    await expect(detail).toContainText(company);
  }
  // The job opens in its own place, with the other jobs still around it.
  await expect(rows).toHaveCount(5);
  await expect(rows.first().locator('.side-open')).toBeVisible();
  await panel.screenshot({ path: 'e2e/output/tools/side-panel-picked.png' });

  await results.evaluate(() => document.querySelector('[data-job-id="303"]')?.replaceChildren());
  const back = panel.getByRole('button', { name: 'Back to list' });
  await back.click();
  await expect(headline).toHaveText('4 new jobs');
  await expect(detail).toHaveCount(0);
  await expect(rows.nth(2)).toContainText('Product Designer');

  // A job picked in the panel opens on LinkedIn too, even from a card LinkedIn has emptied until it is scrolled to.
  await expect(results).toHaveTitle('Platform Engineer | Example Systems | LinkedIn');
  await rows.nth(1).getByRole('button', { name: 'Research Engineer' }).click();
  await expect(headline).toHaveText('Research Engineer');
  await expect(detail).toContainText('Applied today');
  await expect(results).toHaveTitle('Research Engineer | Example Labs | LinkedIn');
  await back.click();
  await results.evaluate(() => {
    const card = document.querySelector('[data-job-id="303"]');
    setTimeout(() => { if (card) card.innerHTML = '<h2><a href="/jobs/view/303">Product Designer</a></h2><p>Example Studio</p>'; }, 500);
  });
  await rows.nth(2).getByRole('button', { name: 'Product Designer' }).click();
  await expect(headline).toHaveText('Product Designer');
  await expect(detail).toContainText('Example Studio');
  await expect(back).toBeFocused();
  await expect(results).toHaveTitle('Product Designer | Example Studio | LinkedIn');
  await expect(results).toHaveURL(/currentJobId=303/);
  await expect(headline).toHaveText('Product Designer');
  await expect(detail).toContainText('Example Studio');
  await panel.screenshot({ path: 'e2e/output/tools/side-panel-picked-here.png' });
  await panel.getByRole('button', { name: 'Save this job' }).click();
  await expect(detail).toContainText('Saved today');
  await back.click();
  await expect(rows.nth(2)).toContainText('Saved');

  // Lined up, each job sits at its card's height, scrolls with it, and still leaves the page alone.
  const untouched = await html();
  await panel.evaluate(() => { Object.assign(chrome.sidePanel, { getLayout: async () => ({ side: 'left' }) }); window.dispatchEvent(new Event('resize')); });
  await panel.getByRole('button', { name: 'Menu' }).click();
  await panel.getByRole('button', { name: 'Line up with LinkedIn’s list' }).click();
  const line = panel.locator('.side-line').filter({ hasText: 'Research Engineer' });
  await expect(line).toContainText('Applied today');
  const fromBottom = (element: Element) => innerHeight - element.getBoundingClientRect().top;
  const card = results.getByRole('list').getByRole('listitem').filter({ has: results.locator('a[href*="/jobs/view/202"]') });
  const outOfLine = async () => Math.abs(await line.evaluate(fromBottom) - await card.evaluate(fromBottom));
  await expect.poll(outOfLine).toBeLessThan(1);
  await results.bringToFront();
  await results.setViewportSize({ width: 1000, height: 420 });
  await results.mouse.wheel(0, 60);
  await expect.poll(() => results.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect.poll(outOfLine).toBeLessThan(1);
  expect(await html()).toBe(untouched);
  await panel.screenshot({ path: 'e2e/output/tools/side-panel-lined-up.png' });
  await panel.getByRole('button', { name: 'Show as list' }).click();
  await expect(rows).toHaveCount(5);
  await expect(panel.locator('.side-about')).toContainText(/Version \d+\.\d+\.\d+/);
  await results.evaluate(() => history.pushState({}, '', '/feed/'));
  await expect(rows).toHaveCount(0);
});
