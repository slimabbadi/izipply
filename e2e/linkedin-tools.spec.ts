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

test('the side panel lists a results page without touching it, and keeps the list when a job is picked', async ({ context, extensionId }) => {
  const search = `${origin}/jobs/search/`;
  await context.route(`${origin}/**`, (route) =>
    route.request().url() === search ? route.fulfill({ path: fixture }) : route.abort());
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 380, height: 860 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await panel.evaluate(async (url) => {
    const at = Date.now();
    await chrome.storage.local.set({
      'tool:linkedin-highlighter': false,
      applications: [{
        id: 'listed', company: 'Example Labs', title: 'Research Engineer', location: '', url, urlKey: url, source: 'LinkedIn',
        status: 'applied', appliedAt: at, createdAt: at, updatedAt: at, notes: '', history: [{ status: 'applied', at }],
      }],
    });
  }, `${origin}/jobs/view/202`);

  const results = await context.newPage();
  await results.goto(search);
  const html = () => results.evaluate(() => document.documentElement.outerHTML);
  const before = await html();
  await results.bringToFront();

  const rows = panel.locator('.side-job');
  await expect(panel.getByRole('heading', { level: 1 })).toHaveText('4 of 5 jobs are new to you');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toContainText('Applied today');
  await expect(rows.nth(2)).toContainText('New to you');
  expect(await html()).toBe(before);
  await panel.screenshot({ path: 'e2e/output/tools/side-panel-jobs.png' });

  // LinkedIn empties cards that scroll away and puts the picked job in the address, where the page reads as that posting.
  await results.evaluate(() => {
    document.querySelector('[data-job-id="303"]')?.replaceChildren();
    history.pushState({}, '', '?currentJobId=202');
  });
  await expect(panel.getByRole('heading', { level: 1 })).not.toHaveText(/new to you/);
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(2)).toContainText('Product Designer');
  await results.evaluate(() => history.pushState({}, '', '/feed/'));
  await expect(rows).toHaveCount(0);
});
