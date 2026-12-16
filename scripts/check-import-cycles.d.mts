export const BASELINE_FILE: string;
export const AREAS: { name: string; dirs: string[]; tsconfig: string }[];
export function findImportCycles(options: { baseDir: string; dirs: string[]; tsconfig?: string }): Promise<string[]>;
export function readBaseline(file: string): string[];
export function checkImportCycles(options?: {
  repoRoot?: string;
  areas?: { name: string; dirs: string[]; tsconfig?: string }[];
  baselineFile?: string;
}): Promise<{ cycles: string[]; problems: string[] }>;
