export function vitestFailureDetails(report: unknown, root?: string): { name: string; position: number }[];
export function vitestFailures(report: unknown, root?: string): string[];
export function playwrightFailureDetails(report: unknown, root?: string): { name: string; position: number }[];
export function playwrightFailures(report: unknown, root?: string): string[];
export function classifyFailure(occurrences: { pass: number | null; position: number }[]): 'order-dependent' | 'flaky';
export function collectFailures(dir: string, root?: string): string[];
