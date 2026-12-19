export const LAZY_VIEWS: string[];
export interface SizeMeasurement {
  name: string;
  bytes: number;
  limit: number;
}
export interface SizeDelta extends SizeMeasurement {
  baselineBytes: number;
  delta: number;
}
export function entryScripts(html: string): string[];
export function staticImports(source: string): string[];
export function initialChunkPaths(dist?: string | URL): string[];
export function lazyViewProblems(dist: string | URL, initial?: string[]): string[];
export function measureExtensionSize(options?: { dist?: string | URL }): {
  measurements: SizeMeasurement[];
  lines: string[];
  problems: string[];
};
export function checkExtensionSize(options?: { dist?: string | URL }): { lines: string[]; problems: string[] };
export function parseSizeReport(text: string): SizeMeasurement[];
export function baselineMeasurements(path: string): SizeMeasurement[];
export function compareExtensionSize(current: SizeMeasurement[], baseline: SizeMeasurement[]): {
  deltas: SizeDelta[];
  firstPaint: SizeDelta;
  total: SizeDelta;
};
export function formatDeltaLines(deltas: { firstPaint: SizeDelta; total: SizeDelta }): string[];
