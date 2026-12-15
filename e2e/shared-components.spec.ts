import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// The extension dashboard and the web app load the same shared component stylesheets. This probes every moved
// primitive in both documents and compares its computed height, radius, border and font, so a drift fails here.
const PROBE = `
<div id="shared-parity">
  <button class="btn" id="p-btn" type="button">Button</button>
  <button class="btn primary" id="p-btn-primary" type="button">Primary</button>
  <button class="btn quiet" id="p-btn-quiet" type="button">Quiet</button>
  <button class="btn quiet danger" id="p-btn-danger" type="button">Delete</button>
  <button class="btn danger" id="p-btn-danger-plain" type="button">Revoke</button>
  <span class="status s-applied" id="p-status">Applied</span>
  <span class="status-select s-applied" id="p-status-select"><select aria-label="Probe status"><option>Applied</option></select></span>
  <section class="setting" id="p-setting"><div class="setting-body"><h2>Setting</h2><p>Text</p></div><div class="setting-foot"><button class="btn" type="button">Save</button></div></section>
  <dl class="stats" id="p-stats"><div class="stat" id="p-stat"><dt>Sent</dt><dd>3</dd></div></dl>
  <section class="empty" id="p-empty"><p>Nothing yet</p></section>
</div>`;

const PROBES = {
  btn: '#p-btn',
  'btn primary': '#p-btn-primary',
  'btn quiet': '#p-btn-quiet',
  'btn quiet danger': '#p-btn-danger',
  'btn danger': '#p-btn-danger-plain',
  'status chip': '#p-status',
  'status select': '#p-status-select select',
  setting: '#p-setting',
  stat: '#p-stat',
  empty: '#p-empty',
  'empty p': '#p-empty p',
} as const;

type Probe = keyof typeof PROBES;
interface Style {
  height: string;
  radius: string;
  border: string;
  font: string;
  color: string;
  background: string;
  shadow: string;
  maxWidth: string;
}

async function styles(page: Page): Promise<Record<Probe, Style>> {
  await page.evaluate((markup) => {
    document.getElementById('shared-parity')?.remove();
    document.body.insertAdjacentHTML('beforeend', markup);
  }, PROBE);
  return page.evaluate((probes: Record<string, string>) => {
    const read = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing probe ${selector}`);
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        height: `${Math.round(rect.height * 100) / 100}px`,
        radius: style.borderTopLeftRadius,
        border: [style.borderTopWidth, style.borderTopStyle, style.borderTopColor, style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor].join(' '),
        font: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight].join(' | '),
        color: style.color,
        background: style.backgroundColor,
        shadow: style.boxShadow,
        maxWidth: style.maxWidth,
      };
    };
    return Object.fromEntries(Object.entries(probes).map(([name, selector]) => [name, read(selector)]));
  }, PROBES) as Promise<Record<Probe, Style>>;
}

test('shared components have the same height, radius, border and font on the web and in the extension dashboard', async ({ context, extensionId, server }) => {
  const web = await context.newPage();
  await web.goto(`${server}/`);
  await expect(web.getByRole('heading', { name: 'Today' })).toBeVisible();
  const extension = await context.newPage();
  await extension.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await expect(extension.locator('.sidebar')).toBeVisible();

  const webStyles = await styles(web);
  const extensionStyles = await styles(extension);
  for (const name of Object.keys(PROBES) as Probe[]) {
    expect(extensionStyles[name], name).toEqual(webStyles[name]);
  }

  // The web app is the canonical look: 36px buttons with the ghost danger variant, and web-shaped primitives.
  expect(webStyles.btn).toMatchObject({ height: '36px', radius: '8px' });
  expect(webStyles.btn.border).toContain('1px solid');
  expect(webStyles.btn.font).toContain('13px');
  // The canonical web danger button is ghost-style: no fill and a transparent border.
  for (const danger of ['btn quiet danger', 'btn danger'] as const) {
    expect(webStyles[danger].border).toContain('1px solid');
    expect(webStyles[danger].border).toContain('rgba(0, 0, 0, 0)');
    expect(webStyles[danger].background).toBe('rgba(0, 0, 0, 0)');
    expect(webStyles[danger].color).toBe('rgb(240, 98, 91)');
    expect(webStyles[danger].font).toContain('13px');
  }
  expect(webStyles['status chip']).toMatchObject({ height: '24px', radius: '5px' });
  expect(webStyles['status select']).toMatchObject({ height: '24px', radius: '5px' });
  expect(webStyles.setting).toMatchObject({ radius: '14px' });
  expect(webStyles.setting.border).toContain('1px solid');
  expect(webStyles.empty).toMatchObject({ radius: '14px' });
  expect(webStyles.empty.border).toContain('1px dashed');
  expect(webStyles['empty p'].maxWidth).not.toBe('none');
});

test('the extension dashboard sidebar has the web sidebar’s item height and badge style', async ({ context, extensionId, server }) => {
  const web = await context.newPage();
  await web.goto(`${server}/`);
  await expect(web.getByRole('heading', { name: 'Today' })).toBeVisible();
  const extension = await context.newPage();
  await extension.goto(`chrome-extension://${extensionId}/dashboard.html`);
  await expect(extension.locator('.sidebar')).toBeVisible();

  const sidebar = (page: Page) => page.evaluate(() => {
    document.querySelectorAll('.p-sidebar-probe').forEach((node) => node.remove());
    const link = document.querySelector('.sidebar nav a');
    if (!link) throw new Error('Missing sidebar link');
    const badge = document.createElement('span');
    badge.className = 'badge p-sidebar-probe';
    badge.textContent = '3';
    link.appendChild(badge);
    const count = document.createElement('span');
    count.className = 'count p-sidebar-probe';
    count.textContent = '4';
    link.appendChild(count);
    const read = (element: Element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        height: `${Math.round(rect.height * 100) / 100}px`,
        radius: style.borderTopLeftRadius,
        padding: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
        font: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight].join(' | '),
        color: style.color,
        background: style.backgroundColor,
        shadow: style.boxShadow,
      };
    };
    return { link: read(link), badge: read(badge), count: read(count) };
  });

  const webSidebar = await sidebar(web);
  const extensionSidebar = await sidebar(extension);
  expect(extensionSidebar).toEqual(webSidebar);
  expect(webSidebar.link.height).toBe('34px');
  expect(webSidebar.badge.height).toBe('20px');
  expect(webSidebar.badge.radius).toBe('5px');
  expect(webSidebar.count.height).toBe('20px');
  expect(webSidebar.count.radius).toBe('5px');
});
