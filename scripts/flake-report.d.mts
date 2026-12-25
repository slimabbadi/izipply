export function vitestFailureDetails(report: unknown, root?: string): { name: string; position: number }[];
export function vitestFailures(report: unknown, root?: string): string[];
export function playwrightFailureDetails(report: unknown, root?: string): { name: string; position: number }[];
export function playwrightFailures(report: unknown, root?: string): string[];
export function classifyFailure(occurrences: { pass: number | null; position: number }[], passCount: number): 'fails every pass' | 'flaky';
export function collectFailures(dir: string, root?: string): string[];
export function parseFailures(markdown: string): Map<string, 'fails every pass' | 'flaky' | null>;
export function changeComment(previous: string, current: string, runUrl: string): string;
