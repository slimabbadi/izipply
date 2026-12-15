# izipply launch video: brief

Produced with the global `product-video` skill. Copy is quoted from `web/app/(site)/[locale]/copy.ts`; colors and Geist come from `DESIGN.md`.

- **Goal**: show the loop in one pass: the form fills, you press send, the board tracks it, a reply is suggested, you accept.
- **Audience**: job seekers applying to German and English postings; the open-source/self-host crowd.
- **Length**: 45 s launch cut, plus a 20 s social cut (scenes 1, 3, 5).
- **Ratios**: 16:9 and 9:16. **Locales**: en, then de (same composition, copy from `copy.ts`).
- **Captures**: real UI only, seeded demo data (made-up companies; label "Example data." as the site does). Base the seed on `e2e/seed.ts` and `e2e/fixtures.ts`; no real Gmail content.
- **Audio**: silent-ready with burned-in captions; music optional.

| # | Seconds | Headline (on screen) | Visual | Shots |
|---|---------|----------------------|--------|-------|
| 1 | 0–6 | "Fills the form. You press send." | Extension popup fills a German application form field by field; cursor stops short of Submit | 2 |
| 2 | 6–14 | "Made for German forms. English ones too." | Field panel on a German form, then an English one | 2 |
| 3 | 14–24 | "Your board. Every application, one status each." | Jobs board columns (To send, Applied, Interviewing, Offer, Rejected) with one card marked applied | 3 |
| 4 | 24–34 | "Nothing changes until you say so." | Today: two replies to check with suggested statuses; cursor accepts one, the job moves | 3 |
| 5 | 34–42 | "Privacy you can check. Your profile stays in your browser." | Settings/sync off state, then the data-flow diagram from the site | 2 |
| 6 | 42–45 | "Free and open source." | End card, wordmark `izipply`, one call to action (GitHub) | 1 |

Durations sum to 45 s. Next: seed demo data, record captures (step 3), scaffold `video/` as its own Remotion package outside the worker image and extension bundle.

Open: the extension is still built by hand and loaded unpacked, so the CTA must not imply a store listing.
