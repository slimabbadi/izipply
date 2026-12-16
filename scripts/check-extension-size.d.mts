export const LAZY_VIEWS: string[];
export function entryScripts(html: string): string[];
export function staticImports(source: string): string[];
export function initialChunkPaths(dist?: string | URL): string[];
export function lazyViewProblems(dist: string | URL, initial?: string[]): string[];
export function checkExtensionSize(options?: { dist?: string | URL }): { lines: string[]; problems: string[] };
