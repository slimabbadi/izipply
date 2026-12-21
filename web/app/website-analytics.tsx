'use client';

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next';

export function sanitizePageView(event: BeforeSendEvent, site: 'landing' | 'demo'): BeforeSendEvent | null {
  const origin = site === 'demo' ? 'https://demo.izipply.com' : 'https://izipply.com';
  const url = new URL(event.url, origin);
  if (event.type !== 'pageview' || url.origin !== origin || (site === 'demo' && url.pathname !== '/')) return null;
  return { ...event, url: `${url.origin}${url.pathname}` };
}

export function WebsiteAnalytics({ site }: { site: 'landing' | 'demo' }) {
  return <Analytics beforeSend={(event) => sanitizePageView(event, site)} />;
}
