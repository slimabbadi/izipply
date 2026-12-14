// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import stylelint from 'stylelint';
import { expect, test } from 'vitest';

// stylelint.config.mjs decides which file may break which rule. These pin that decision with the real config, so
// loosening an override (or dropping the reason requirement on a disable) fails here rather than going unnoticed.
const root = join(import.meta.dirname, '..');
async function lint(code, file) {
  const { results } = await stylelint.lint({ code, codeFilename: join(root, file), cwd: root });
  return results[0].warnings.map((w) => `${w.rule}: ${w.text}`);
}

test('only the token files may spell a colour', async () => {
  const css = 'a { color: #f9f9fa; }';
  expect(await lint(css, 'src/ui/tokens.css')).toEqual([]);
  expect(await lint(css, 'src/ui/accents.css')).toEqual([]);
  for (const file of ['src/ui/base.css', 'web/app/globals.css', 'src/entrypoints/popup/popup.css', 'web/components/board.module.css', 'web/app/(site)/[locale]/site.css']) {
    expect(await lint(css, file), file).toHaveLength(1);
  }
});

test('the token files still obey the scales', async () => {
  expect(await lint('a { border-radius: 7px; }', 'src/ui/tokens.css')).toHaveLength(1);
});

test('the public pages may use their own larger type, the app may not', async () => {
  const css = 'a { font-size: 13.5px; } b { font-size: clamp(30px, 7vw, 48px); }';
  expect(await lint(css, 'web/app/(site)/[locale]/site.css')).toEqual([]);
  expect(await lint(css, 'web/app/globals.css')).toHaveLength(2);
  expect(await lint('a { font-size: 17.3px; }', 'web/app/(site)/[locale]/site.css')).toHaveLength(1);
});

test('a disable needs a reason, and must still suppress something', async () => {
  const withReason = '/* stylelint-disable-next-line izipply/no-raw-colour -- landing art, not our UI */\na { color: #fff; }';
  expect(await lint(withReason, 'web/app/globals.css')).toEqual([]);
  const withoutReason = '/* stylelint-disable-next-line izipply/no-raw-colour */\na { color: #fff; }';
  expect((await lint(withoutReason, 'web/app/globals.css')).join('\n')).toContain('missing a description');
  const needless = '/* stylelint-disable-next-line izipply/no-raw-colour -- stale */\na { color: var(--text); }';
  expect((await lint(needless, 'web/app/globals.css')).join('\n')).toContain('needless');
});

test('CI runs the CSS guard in the lint job', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const lint = workflow.slice(workflow.indexOf('  lint:'), workflow.indexOf('\n  test-extension:'));
  expect(lint).toMatch(/- name: Lint CSS\n\s+run: pnpm lint:css/);
});
