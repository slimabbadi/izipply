import { expect, it } from 'vitest';
import { cleanWorkHistory, MAX_HISTORY_ENTRIES } from '../src/lib/work-history';

it('keeps valid entries, trims text and limits lengths', () => {
  const cleaned = cleanWorkHistory({
    experience: [{
      title: `  Senior Engineer ${'x'.repeat(300)}  `,
      company: ' Acme GmbH ',
      location: ' Hamburg ',
      startMonth: '2021-03',
      endMonth: '2023-11',
      current: false,
      description: `  Built ${'y'.repeat(3000)}  `,
    }],
    education: [{
      school: ' Universität Hamburg ',
      degree: ' Master of Science ',
      field: ' Informatik ',
      startMonth: '2015-10',
      endMonth: '2017-09',
      years: ' 2015 – 2017 ',
      grade: ' 1.3 ',
    }],
  });
  expect(cleaned.experience).toEqual([{
    title: `Senior Engineer ${'x'.repeat(300)}`.slice(0, 120),
    company: 'Acme GmbH',
    location: 'Hamburg',
    startMonth: '2021-03',
    endMonth: '2023-11',
    current: false,
    description: `Built ${'y'.repeat(3000)}`.slice(0, 2000),
  }]);
  expect(cleaned.education).toEqual([{
    school: 'Universität Hamburg',
    degree: 'Master of Science',
    field: 'Informatik',
    startMonth: '2015-10',
    endMonth: '2017-09',
    years: '2015 – 2017',
    grade: '1.3',
  }]);
});

it('drops blank, malformed and extra entries, and caps each list at 20', () => {
  const cleaned = cleanWorkHistory({
    experience: [
      null, 'not an entry', [],
      { title: '   ', company: '', description: '' },
      ...Array.from({ length: 30 }, (_, i) => ({ title: `Job ${i}`, startMonth: i % 2 ? '2020-1' : '2020-12' })),
    ],
    education: [
      { school: 'Uni', startMonth: '2020-13', endMonth: '2020-00', current: true },
      ...Array.from({ length: 25 }, (_, i) => ({ school: `School ${i}` })),
    ],
  });
  expect(cleaned.experience).toHaveLength(MAX_HISTORY_ENTRIES);
  expect(cleaned.experience[0]).toMatchObject({ title: 'Job 0', startMonth: '2020-12' });
  expect(cleaned.experience[1]).toMatchObject({ title: 'Job 1', startMonth: '' });
  expect(cleaned.education).toHaveLength(MAX_HISTORY_ENTRIES);
  expect(cleaned.education[0]).toEqual({
    school: 'Uni', degree: '', field: '', startMonth: '', endMonth: '', years: '', grade: '',
  });
});

it('drops unpaired surrogates left when a long value is cut', () => {
  const smile = '😀';
  const cleaned = cleanWorkHistory({
    experience: [{
      title: `${'a'.repeat(119)}${smile}`,
      description: `Built ${'b'.repeat(1993)}${smile}`,
    }],
    education: [{ school: `Uni\uD83D Zentrum` }],
  });
  expect(cleaned.experience[0]!.title).toBe('a'.repeat(119));
  expect(cleaned.experience[0]!.description).toBe(`Built ${'b'.repeat(1993)}`);
  expect(cleaned.education[0]!.school).toBe('Uni Zentrum');
  expect(JSON.stringify(cleaned)).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
});

it('clears endMonth for a current job and treats non-objects as empty', () => {
  const current = cleanWorkHistory({
    experience: [{ title: 'Engineer', company: 'Acme', startMonth: '2022-05', endMonth: '2024-01', current: true }],
  });
  expect(current.experience[0]).toMatchObject({ startMonth: '2022-05', endMonth: '', current: true });
  expect(cleanWorkHistory(null)).toEqual({ experience: [], education: [] });
  expect(cleanWorkHistory(['x'])).toEqual({ experience: [], education: [] });
  expect(cleanWorkHistory({ experience: 'nope', education: { school: 'x' } })).toEqual({ experience: [], education: [] });
});
