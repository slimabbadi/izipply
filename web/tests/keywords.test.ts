import { afterEach, describe, expect, it, vi } from 'vitest';

const { normCalls } = vi.hoisted(() => ({ normCalls: [] as string[] }));
vi.mock('@shared/text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/text')>();
  return {
    ...actual,
    norm: (text: string) => {
      normCalls.push(text);
      return actual.norm(text);
    },
  };
});

import { JOB_WORDS, KEYWORDS, findMeaning, mentionsJob } from '@/lib/keywords';
import { emptyWordRules, type WordRules } from '@/lib/word-rules';

const rules = (patch: Partial<Omit<WordRules, 'watch'>> & { watch?: Partial<WordRules['watch']> } = {}): WordRules => {
  const empty = emptyWordRules();
  return { ...empty, ...patch, watch: { ...empty.watch, ...patch.watch } };
};

/** Counts RegExp construction during a call without changing matching behaviour. */
function trackRegExp() {
  const Native = globalThis.RegExp;
  let count = 0;
  vi.stubGlobal(
    'RegExp',
    new Proxy(Native, {
      construct(target, args) {
        count++;
        return Reflect.construct(target, args, target);
      },
      apply(target, thisArg, args) {
        count++;
        return Reflect.apply(target, thisArg, args);
      },
    }),
  );
  return () => count;
}

afterEach(() => vi.unstubAllGlobals());

describe('keyword matcher precompilation', () => {
  it('still matches every built-in phrase with its meaning', () => {
    for (const [meaning, phrases] of Object.entries(KEYWORDS)) {
      for (const phrase of phrases) {
        const sample = phrase.replaceAll('*', ' bitte ');
        expect(findMeaning(`Wir schreiben Ihnen: ${sample} .`, 'Update')).toEqual({ meaning, phrase });
      }
    }
  });

  it('scans every built-in rule without compiling regexes or normalizing rule phrases', () => {
    const text = 'Our office will be closed next Monday for maintenance.';
    const subject = 'Office notice';
    const constructions = trackRegExp();
    normCalls.length = 0;
    expect(findMeaning(text, subject)).toBeUndefined();
    expect(constructions()).toBe(0);
    expect(normCalls).toEqual([text, subject]);
  });

  it('precompiles built-in matchers when the module loads', async () => {
    vi.resetModules();
    const constructions = trackRegExp();
    const before = constructions();
    const fresh = await import('@/lib/keywords');
    expect(constructions()).toBeGreaterThan(before);
    const loaded = constructions();
    fresh.findMeaning('Our office will be closed next Monday for maintenance.', 'Office notice');
    expect(constructions()).toBe(loaded);
  });

  it('compiles custom rules once per WordRules object and skips empty lists', () => {
    const empty = emptyWordRules();
    const constructions = trackRegExp();
    normCalls.length = 0;
    expect(findMeaning('Our office will be closed next Monday for maintenance.', '', empty)).toBeUndefined();
    expect(constructions()).toBe(0);
    expect(normCalls).toEqual(['Our office will be closed next Monday for maintenance.', '']);

    const own = rules({ watch: { offer: ['welcome aboard', 'C++'] }, excludePhrases: ['welcome to our newsletter'] });
    expect(findMeaning('Welcome aboard!', '', own)).toEqual({ meaning: 'offer', phrase: 'welcome aboard' });
    expect(constructions()).toBeGreaterThan(0);
    const compiled = constructions();
    normCalls.length = 0;
    expect(findMeaning('We picked a C++ expert.', '', own)).toEqual({ meaning: 'offer', phrase: 'C++' });
    expect(constructions()).toBe(compiled);
    expect(normCalls).not.toContain('welcome aboard');
    expect(normCalls).not.toContain('C++');
    expect(normCalls).not.toContain('welcome to our newsletter');
  });

  it('does not build the custom own key for exclusion-only rules', () => {
    const own = rules({ excludePhrases: ['Zusage'] });
    const text = 'Du erhaeltst deine Zusage.';
    expect(findMeaning(text, '', own)).toBeUndefined();
    normCalls.length = 0;
    expect(findMeaning(text, '', own)).toBeUndefined();
    expect(normCalls).toEqual([text, '']);
  });

  it('reads beworben and position as local job wording without widening the Gmail query words', () => {
    expect(mentionsJob({ subject: 'Update', text: 'Wir haben uns für die Stelle beworben.' })).toBe(true);
    expect(mentionsJob({ subject: 'Update', text: 'Diese Position ist offen.' })).toBe(true);
    expect(JOB_WORDS.split(' ')).not.toEqual(expect.arrayContaining(['beworben', 'position']));
  });

  it('normalizes the email body only once in mentionsJob', () => {
    const marker = 'harmless';
    const text = `Invoice ${marker} `.repeat(2000);
    const email = { subject: 'Receipt', text };
    normCalls.length = 0;
    expect(mentionsJob(email)).toBe(false);
    expect(normCalls.filter((value) => value.includes(marker))).toHaveLength(1);
    expect(mentionsJob({ subject: 'Update', text: 'We regret to inform you about the delay.' })).toBe(true);
    expect(mentionsJob({ subject: 'Update', text: 'We are pleased to offer you the role.' })).toBe(true);
  });
});
