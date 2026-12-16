import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale } from '../copy';
import { DataDiagram, FillDiagram, RepliesDiagram } from '../diagrams';

// A development-only fixture page for scripts/render-diagrams.mjs, which takes the README PNGs
// from the same components and CSS the landing page uses. It is never indexed and returns 404 in
// a production build.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function DiagramsFixture({ params, searchParams }: PageProps<'/[locale]/diagrams'>) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const theme = query.theme === 'light' ? 'light' : 'dark';
  return (
    <main className="lp-dgm-fixture">
      <FillDiagram locale={locale} theme={theme} />
      <RepliesDiagram locale={locale} theme={theme} />
      <DataDiagram locale={locale} theme={theme} />
    </main>
  );
}
