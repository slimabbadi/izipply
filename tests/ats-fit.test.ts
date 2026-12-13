import { describe, expect, it } from 'vitest';
import { scoreAtsFit } from '../src/lib/ats-fit';

const RESUME = `Jane Doe, Senior Software Engineer
Built web applications with TypeScript, React and NextJS on Node.js and Postgres.
Designed REST APIs, ran Docker and Kubernetes on AWS, set up CI/CD pipelines.
Languages: English, German.`;

const POSTING = {
  title: 'Senior Software Engineer',
  requirements: ['Strong experience with TypeScript and React', 'Knowledge of Next.js', 'PostgreSQL or MySQL', 'Docker, K8s and AWS'],
  tasks: ['Design RESTful services', 'Maintain our continuous integration pipelines'],
  postingText: 'We are looking for an engineer to build web applications in TypeScript.',
};

const requirement = (resumeText: string, text: string) =>
  scoreAtsFit({ resumeText, requirements: [text] }).requirementMatches[0]!;

describe('scoreAtsFit', () => {
  it('rates a matching resume as a strong fit', () => {
    const result = scoreAtsFit({ resumeText: RESUME, ...POSTING });
    expect(result.band).toBe('strong');
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.requirementMatches.map((m) => m.matched)).toEqual([true, true, true, true]);
    expect(result.taskMatches.every((m) => m.matched)).toBe(true);
    expect(result.matchedKeywords).toEqual(expect.arrayContaining(['TypeScript', 'React', 'Next.js', 'Kubernetes', 'AWS']));
    expect(result.summary).toContain('covers 4 of 4 requirements');
  });

  it('rates an unrelated resume as a low fit and names what is missing', () => {
    const result = scoreAtsFit({ resumeText: 'Pastry chef. Baking, menu planning, kitchen hygiene.', ...POSTING });
    expect(result.band).toBe('low');
    expect(result.score).toBeLessThan(15);
    expect(result.requirementMatches.every((m) => !m.matched)).toBe(true);
    expect(result.missingKeywords).toEqual(expect.arrayContaining(['TypeScript', 'Next.js', 'Docker']));
    expect(result.summary).toContain('If you have this experience, mention:');
  });

  it('breaks each requirement into matched and missing terms', () => {
    expect(requirement(RESUME, '5+ years with TypeScript, Terraform and Kafka')).toEqual({
      text: '5+ years with TypeScript, Terraform and Kafka',
      matched: false,
      matchedTerms: ['TypeScript'],
      missingTerms: ['Terraform', 'Kafka'],
    });
  });

  it('weighs requirements above tasks and posting text', () => {
    const resumeText = 'Python';
    const inRequirements = scoreAtsFit({ resumeText, requirements: ['Python'], tasks: ['Kafka'], postingText: 'Terraform' });
    const inPosting = scoreAtsFit({ resumeText, requirements: ['Kafka'], tasks: ['Terraform'], postingText: 'Python' });
    expect(inRequirements.score).toBe(65);
    expect(inPosting.score).toBe(20);
  });

  it.each([
    ['C++', 'Wrote C++17 services', 'cpp developer', true],
    ['HTML', 'HTML5 and Python3', 'HTML, Python', true],
    ['C++', 'Modern C++, embedded', 'cpp developer', true],
    ['C#', 'C# and .NET Core', 'csharp', true],
    ['.NET', 'ASP.NET MVC', 'dotnet', true],
    ['Next.js', 'NextJS', 'next.js', true],
    ['Node.js', 'nodejs', 'Node JS', true],
    ['TypeScript', 'Type Script', 'typescript', true],
    ['CI/CD', 'CI / CD', 'continuous delivery', true],
    ['React Native', 'React Native apps', 'react-native', true],
    ['machine learning', 'ML models', 'Machine-Learning', true],
    ['Go', 'Golang services', 'Experience with Go', true],
    ['Go', 'Python, Go', 'golang', true],
    ['Go', 'Ready to go beyond; go-to-market lead', 'Go', false],
  ])('%s: a resume saying "%s" against "%s"', (_, resumeText, wanted, matched) => {
    expect(requirement(resumeText, wanted).matched).toBe(matched);
  });

  it.each([
    ['C', 'C++'],
    ['C++', 'C#'],
    ['Java', 'JavaScript'],
    ['internet, example.net', '.NET'],
    ['React', 'React Native'],
    ['HTML', 'machine learning'],
  ])('does not confuse "%s" with "%s"', (resumeText, wanted) => {
    expect(requirement(`${resumeText} developer`, wanted).matched).toBe(false);
  });

  it('matches a German posting, across umlaut spellings, compounds and languages', () => {
    const result = scoreAtsFit({
      resumeText: 'Softwareentwicklerin. Python, Datenbanken, Projektmanagement, Qualitaetssicherung. Fluent English and German.',
      title: 'Softwareentwickler:in (m/w/d)',
      requirements: ['Sehr gute Pythonkenntnisse', 'Erfahrung mit Datenbanken', 'Kenntnisse in Qualitätssicherung', 'Verhandlungssicheres Deutsch und Englisch'],
      tasks: ['Du übernimmst die Projektleitung'],
      postingText: 'Wir suchen dich für unser Team und bieten dir flexible Arbeitszeiten.',
    });
    expect(result.requirementMatches.map((m) => m.matched)).toEqual([true, true, true, true]);
    expect(result.taskMatches[0]!.matchedTerms).toContain('Project Management');
    expect(['strong', 'good']).toContain(result.band);
    expect([...result.matchedKeywords, ...result.missingKeywords]).not.toEqual(expect.arrayContaining(['dich']));
    expect(result.missingKeywords).not.toContain('für');
  });

  it('shows missing German words as the posting spells them', () => {
    expect(requirement('Koch', 'Führerschein').missingTerms).toEqual(['Führerschein']);
  });

  it('scores running text alone by its skills and repeated words', () => {
    const result = scoreAtsFit({ resumeText: 'Kafka', postingText: 'Kafka streaming. Our lovely office has streaming too.' });
    expect(result.matchedKeywords).toEqual(['Kafka']);
    expect(result.missingKeywords).toEqual(['streaming']);
    expect(result.requirementMatches).toEqual([]);
    expect(result.summary).toContain('covers 1 of 2 keywords');
  });

  it('asks for a resume when there is none, and still lists the requirements', () => {
    const result = scoreAtsFit({ resumeText: '   ', ...POSTING });
    expect(result).toMatchObject({ score: 0, band: 'low', matchedKeywords: [] });
    expect(result.requirementMatches).toHaveLength(4);
    expect(result.summary).toContain('Add your resume');
  });

  it('asks for a posting when there is nothing to compare', () => {
    for (const input of [{}, { postingText: '', requirements: ['', ' - '], tasks: [] }, { requirements: ['5+ years of experience'] }]) {
      expect(scoreAtsFit({ resumeText: RESUME, ...input })).toMatchObject({
        score: 0,
        band: 'low',
        requirementMatches: [],
        missingKeywords: [],
        summary: 'Add the posting text or requirements to score the fit.',
      });
    }
  });

  it('splits pasted bullet lists and survives regex characters', () => {
    const result = scoreAtsFit({ resumeText: '(a+)+$ [C++] \\b .*', requirements: ['- C++\n• (.*)+ [Python]'] });
    expect(result.requirementMatches.map((m) => [m.text, m.matched])).toEqual([
      ['C++', true],
      ['(.*)+ [Python]', false],
    ]);
  });

  it('is deterministic and stays within 0 to 100', () => {
    const input = { resumeText: RESUME, ...POSTING };
    expect(scoreAtsFit(input)).toEqual(scoreAtsFit(input));
    expect(scoreAtsFit({ resumeText: 'Python', requirements: ['Python'] }).score).toBe(100);
  });
});
