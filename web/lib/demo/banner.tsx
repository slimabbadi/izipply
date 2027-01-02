import styles from './banner.module.css';

/** The thin band every demo page carries, so nobody mistakes the example data for their own. */
export function DemoBanner() {
  return (
    <aside className={styles.banner} aria-label="Demo notice">
      <span>Demo with example data. Changes reset. Some emails are in German: izipply reads German and English. Visits are counted without cookies.</span>
      <a href="/en/privacy">Privacy notice</a>
      <a href="https://izipply.com" rel="noopener" data-allow-external>Back to izipply.com</a>
    </aside>
  );
}
