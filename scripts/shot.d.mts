export interface ShotRequest {
  page: string;
  kind: 'app' | 'extension' | 'url';
  extension: boolean;
  theme?: string;
  full: boolean;
  out: string;
  shots: { width: number; path: string }[];
  /** Where e2e/shot.ts writes its `Shot[]`. */
  result: string;
}
export interface Shot {
  width: number;
  path: string;
  status: number;
  overflow: { pixels: number; elements: string[] };
  errors: string[];
}
export const USAGE: string;
export function readRequest(argv: string[]): Omit<ShotRequest, 'result'>;
export function report(shots: Shot[]): string;
