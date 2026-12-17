import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = (path: string) => readFileSync(resolve(__dirname, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

export const skeletonSource = source('../../../src/ui/skeleton.css');
export const skeletonCss = skeletonSource;

const globals = source('../../app/globals.css');
const start = globals.indexOf('.nav-progress {');
const end = globals.indexOf('/* The signed-in owner', start);
export const navPendingCss = start >= 0 && end > start ? globals.slice(start, end) : '';
