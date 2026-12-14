import accentsCss from './accents.css?inline';
import { getAccent, onAccentChange } from '../lib/store';
import { launch } from '../lib/tasks';

/** The accent themes for a shadow root's <style>: teal on the host until applyAccent says otherwise. */
export const ACCENT_CSS: string = accentsCss;

/** Puts the stored accent on an element: <html> on the extension's pages, a shadow host on a job page. */
export async function applyAccent(element: HTMLElement): Promise<void> {
  element.dataset.accent = await getAccent();
}

/** For the extension's own pages: applies the accent before the first render, then follows later choices. */
export function startAccent(render: () => void): void {
  onAccentChange((accent) => { document.documentElement.dataset.accent = accent; });
  launch('applying the accent colour', () => applyAccent(document.documentElement).finally(render));
}
