import { describe, expect, it } from 'vitest';
import { needsNameCheck } from '../src/lib/name-check';

const job = (patch: Partial<{ company: string; title: string; url: string }> = {}) => ({
  company: 'Südvolt GmbH',
  title: 'Software Developer',
  url: 'https://suedvolt.example/jobs/1',
  ...patch,
});

describe('needsNameCheck', () => {
  it('accepts an ordinary company and role', () => {
    expect(needsNameCheck(job())).toBe(false);
  });

  it('flags an empty company or role', () => {
    expect(needsNameCheck(job({ company: '' }))).toBe(true);
    expect(needsNameCheck(job({ company: '   ' }))).toBe(true);
    expect(needsNameCheck(job({ title: '' }))).toBe(true);
    expect(needsNameCheck(job({ title: ' \t ' }))).toBe(true);
  });

  it('flags a gender marker in the company field', () => {
    for (const company of [
      'Südvolt GmbH (m/w/d)',
      'Südvolt (w/m/d)',
      'Südvolt (m/f/d)',
      'Südvolt (m/w/x)',
      'Südvolt GmbH m/w/d',
    ]) {
      expect(needsNameCheck(job({ company })), company).toBe(true);
    }
    expect(needsNameCheck(job({ company: 'M/W/D Logistik GmbH' }))).toBe(true);
  });

  it('flags a role ending in a legal form when the company has none', () => {
    expect(needsNameCheck(job({ title: 'Software Engineer GmbH', company: 'Südvolt' }))).toBe(true);
    expect(needsNameCheck(job({ title: 'Senior Developer AG', company: 'Nordwind Systeme' }))).toBe(true);
    expect(needsNameCheck(job({ title: 'Engineer, Inc.', company: 'Acme' }))).toBe(true);
    expect(needsNameCheck(job({ title: 'Engineer Ltd', company: 'Acme' }))).toBe(true);
    expect(needsNameCheck(job({ title: 'Engineer GmbH', company: 'Südvolt GmbH' }))).toBe(false);
  });

  it('flags a company equal to the posting URL host name', () => {
    expect(needsNameCheck(job({ company: 'jobs.acme.test', url: 'https://jobs.acme.test/posting/1' }))).toBe(true);
    expect(needsNameCheck(job({ company: 'www.acme.com', url: 'https://acme.com/job' }))).toBe(true);
    expect(needsNameCheck(job({ company: 'Acme', url: 'https://acme.com/job' }))).toBe(false);
    expect(needsNameCheck(job({ company: 'not a url', url: '' }))).toBe(false);
  });
});
