---
name: izipply
description: A calm, dark command surface for one job search, shared by the web app, the browser extension and the public pages.
colors:
  ground-sidebar: "#0d0c0f"
  ground-canvas: "#0e0d12"
  ground-raised: "#141318"
  ground-control: "#1c1b20"
  ground-hover: "#212329"
  ground-active: "#26272e"
  ground-input: "#0e0d12"
  text: "#f9f9fa"
  text-muted: "#99989c"
  text-faint: "#8f8e94"
  accent: "#56ceb7"
  accent-text: "#78e1ca"
  accent-fill: "#56ceb7"
  accent-fill-hover: "#72e2ca"
  accent-fill-active: "#3dbca5"
  on-accent: "#0e0d12"
  attention: "#f49d3a"
  danger: "#f0625b"
  success: "#60b46f"
  progress: "#e6c84a"
  status-saved: "#8f8e94"
  status-filled: "#a48bfa"
  status-applied: "#5a9df7"
  status-interviewing: "#4cc0d9"
  status-offer: "#60b46f"
  status-rejected: "#f0625b"
  status-withdrawn: "#5d5c63"
typography:
  page-title:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.011em"
  title:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.011em"
  body:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "'ss01', 'cv11'"
  label:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.4
  stat:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontVariation: "tabular-nums"
  count:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1
    fontVariation: "tabular-nums"
rounded:
  xs: "5px"
  sm: "8px"
  md: "10px"
  lg: "14px"
  pill: "99px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent-fill}"
    textColor: "{colors.on-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.accent-fill-hover}"
  button-primary-active:
    backgroundColor: "{colors.accent-fill-active}"
  button-default:
    backgroundColor: "{colors.ground-control}"
    textColor: "{colors.text}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "36px"
  button-default-hover:
    backgroundColor: "{colors.ground-hover}"
  input:
    backgroundColor: "{colors.ground-input}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "36px"
  nav-item:
    textColor: "{colors.text-muted}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "34px"
  nav-item-active:
    backgroundColor: "{colors.ground-active}"
    textColor: "{colors.text}"
  card:
    backgroundColor: "{colors.ground-raised}"
    rounded: "{rounded.md}"
    padding: "11px 12px"
  panel:
    backgroundColor: "{colors.ground-raised}"
    rounded: "{rounded.lg}"
    padding: "20px"
  status-chip:
    rounded: "{rounded.xs}"
    padding: "2px 8px"
    height: "24px"
  badge-attention:
    textColor: "{colors.attention}"
    typography: "{typography.count}"
    rounded: "{rounded.xs}"
    height: "20px"
    padding: "0 6px"
---

# Design System: izipply

## Overview

**Creative North Star: "The Quiet Command Surface"**

izipply is one person's job-search desk: a dark app used daily, in short sessions, with many repeats. The interface stays calm and dense so that the loud thing on screen is whatever needs the owner now. Everything else recedes into graphite grounds and hairline borders.

The look comes from the kit in [design-kit/](design-kit/README.md). The kit is the reference it was drawn from; no product code reads it, and where the two differ, this file and the code win. In particular the kit's yellow accent is now one theme of five, and teal is the default.

The product is dark only (an owner decision, not a light theme waiting to happen). One surface follows the page beside it instead: the side panel while it is lined up with LinkedIn's list (Token exceptions). The private web app and the extension's dashboard and popup share one token file, `src/ui/tokens.css` (the web app imports it as `@shared-ui/tokens.css`) and one stylesheet per shared component: `btn.css`, `status-chip.css`, `status-select.css`, `setting.css`, `stat.css`, `empty.css`, `skeleton.css` and `sidebar.css` under `src/ui/`. The extension's pages add `src/ui/base.css`; the web app has its own `web/app/globals.css` instead. The public pages under `web/app/(site)/` carry their own `--iz-*` values in `site.css` and take the accent, offer and success colours from the shared tokens.

**Key characteristics**
- Graphite grounds with a faint violet cast, in steps (sidebar, canvas, raised, control, hover, active); hairline white-alpha borders.
- One accent, teal unless the owner picks another, for actions and selection. Orange means "needs you".
- Geist for everything in both apps, with tabular numerals wherever counts, stats and dates line up; Geist Mono only for key hints.
- Status as a tinted chip holding a dot and a label.
- 5px chips, 8px controls, 10px cards, 14px panels; 36px controls in both apps.

## Colors

A restrained graphite palette, one accent the owner picks, and a single warm signal. Colour appears only as accent, attention, status or error.

### Grounds, lines and text

| Token | Value | Used for |
| --- | --- | --- |
| `--bg-sidebar` | #0d0c0f | sidebar, board columns, phone tab bar |
| `--bg` | #0e0d12 | page ground |
| `--bg-raised` | #141318 | cards, panels, lists, stat strip |
| `--bg-control` | #1c1b20 | default button face, count chips |
| `--bg-hover` | #212329 | hover on rows, nav items, buttons |
| `--bg-active` | #26272e | current nav item, pressed state, toast, selection bar |
| `--bg-input` | #0e0d12 | form fields |
| `--text` / `--text-2` / `--text-3` | #f9f9fa / #99989c / #8f8e94 | primary, secondary, tertiary copy; tertiary is the floor for readable text |
| `--line` / `--line-strong` / `--line-focus` | 7% / 12% / 22% white | hairlines, default borders, stronger borders |
| `--line-control` / `--line-control-hover` | 40% / 55% white | input and checkbox borders, with at least 3:1 contrast |

### Accent themes

The accent is a theme, chosen under Appearance in the web app's Settings or the extension's. It is one owner setting: the server keeps it (last pick wins), the web app renders it on the server so the first paint has it, and sync carries it to the extension, so the other app turns the same colour. A browser's own copy (`localStorage` on the web, extension storage) is a fallback for the sign-in page and for the extension with sync off, and it is never exported. The web boot script in `<head>` runs only when the server has no choice to render, and it accepts only the five ids. `data-accent` on `<html>` (or on the shadow host of the in-page UI) selects it, and [src/ui/accents.css](src/ui/accents.css), imported by `tokens.css`, holds the values. **Teal is the default.** The public pages have no picker and always show teal.

| Theme | `--accent` | `--accent-text` | Text, lowest | Focus ring, lowest | On fill / hover / pressed |
| --- | --- | --- | --- | --- | --- |
| **Teal** (default) | #56ceb7 | #78e1ca | 7.15 | 7.72 | 10.05 / 12.39 / 8.24 |
| Yellow | #fee346 | #fee346 | 7.96 | 11.54 | 15.01 / 16.54 / 12.58 |
| Indigo | #8c9cf8 | #a2b2ff | 5.78 | 5.83 | 7.58 / 9.55 / 6.08 |
| Orchid | #d689e3 | #e6a0f1 | 5.89 | 6.05 | 7.88 / 9.80 / 6.28 |
| Rose | #f77aa9 | #ff97bc | 5.83 | 5.89 | 7.66 / 9.59 / 6.10 |

- `--accent`: selection borders, checkboxes, switches, field focus, drag-over states, the Nest mark in the app lockup. `--accent-soft` (14%) backs focus glows and drop targets.
- `--accent-text`: links and the toast action.
- `--accent-fill`, `-hover`, `-active`: filled primary buttons, always with `--on-accent` (the dark ground), never white.
- `--shadow-accent`: the soft halo under a resting primary button.
- `--focus-ring`: the accent. A filled button shares its hue, so a 2px `--on-accent` gap separates ring and fill.
- `--selection` (30%): selected text, which stays `--text`.

There is no orange, red or green theme: each would sit on "needs you", rejected or offer. To add a theme, add its block to `accents.css` and its name to [src/lib/accent.ts](src/lib/accent.ts). Never write a theme's value anywhere else. The one exception is the social share image, which cannot read CSS; a test holds it to the default.

The landing page's raster art (`web/public/site/`) has teal light baked in. It does not follow the tokens, so changing the default theme means recolouring those files too.

### Contrast

These are requirements, and [tests/accent.test.ts](tests/accent.test.ts) computes the accent ones from the CSS and fails a theme that misses:

- Accent text is at least 4.5:1 on every ground and on its own tint.
- `--on-accent` is at least 4.5:1 on each fill state; `--text` is at least 4.5:1 on a selection.
- The focus ring is at least 3:1 against every ground, and against the gap that parts it from a filled button.
- An accent's hue stays at least 15° (OKLCH) from every status, attention and danger colour, so selection never reads as a status.

All other readable text also meets WCAG AA (4.5:1 small, 3:1 large). Check a new text and ground pair before using it; no test covers the fixed colours' pairs.

### Attention, danger and success
- **Attention orange** (#f49d3a, soft 14%): reserved for "needs you": the Home count badge, overdue follow-ups and quiet waits, mail marked New, an email that contradicts itself.
- **Danger coral** (#f0625b, soft 12%): destructive actions, error text, the "rejected" status.
- **Success green** (#60b46f): confirmation and the "offer" status. Its hue (148°) is kept clear of the teal accent (178°).

### Status
Fixed across themes: saved #8f8e94, filled #a48bfa, applied #5a9df7, interviewing #4cc0d9, offer #60b46f, rejected #f0625b, withdrawn #5d5c63.

A status chip is the status colour at 12% behind, a 30% inset edge, a 6px dot, and a label in the status colour mixed 65% into `--text`. The tint never replaces the dot and the label. Where a chip would repeat what the layout already says (board column heads, timeline, the extension's list rows), a dot beside the label is enough, and a board card under such a head keeps only the dot (see Board card). A web-only **No response** closure is not a status: its chip uses the neutral `--text-3` tone with its name.

### Named rules
**The One Accent Rule.** The accent means "you can act on this" or "this is selected". Never use it for status or for emphasis. The Nest mark in the app lockup is its one brand use.

**The Orange Is Attention Rule.** If the owner does not have to do something, it is not orange.

**The Dot And Label Rule.** Status is never colour alone: every status carries its name, with its dot. On a board card the column head is that name.

## Typography

**UI font:** Geist Variable (with ui-sans-serif, system-ui, sans-serif), stylistic sets `ss01` and `cv11` on.
**Mono font:** Geist Mono Variable, only for keyboard-shortcut hints (`kbd`) in the app.

One neutral family does the work; weight and the three text colours carry hierarchy more than size does.

### Hierarchy
- **Page title** (600, 24px, -0.02em): the job title on a job page and the title of a full-page message. One per screen.
- **Page header** (600, 17px on a 24px line): the title of Home, Jobs, Calendar, Analytics and Settings, with a meta line (13px, `--text-2`) beside it.
- **Jobs count** (600, 40px, -0.045em): the side panel's count of new jobs on a results page. One per panel, nowhere else.
- **Stat** (500, 30px, tabular): the values of the extension dashboard's stat strip. The label sits above the value. Analytics uses 22px, so its first chart starts higher.
- **Title** (600, 15px): section, group and setting headings. On Home, section headings and row names share this step.
- **Body** (400, 14px, 1.5): default text. Prose is capped at 70ch, reply excerpts at 76ch.
- **Label** (500, 13px): buttons, status chips, fields' values in chips.
- **Caption** (400, 12.5px): field labels (500, muted), hints, timestamps, sender lines.
- **Count** (500, 12px, tabular): column counts and the sidebar badge.

### Named rules
**The Tabular Rule.** Digits that line up or change in place use `font-variant-numeric: tabular-nums`.

**The Weight Ladder Rule.** 400, 500 and 600 only, in the app. The public pages' display type is heavier and set larger in `site.css`.

## Layout

An app shell: a sticky, full-height sidebar (248px in the web app, 232px in the extension dashboard) beside a fluid canvas.

Index pages (Home, Jobs, Calendar, Analytics, Settings) open with a page header that scrolls with the content: title and meta line on the left, actions on the right, all on one line. Other pages keep a sticky 56px topbar with breadcrumbs. Content sits in a centred column: 1104px max (1280px from 1440px wide, 1480px from 1800px wide; the board uses the full canvas, forms and Settings 720px), 32px padding, 32px between sections, 12px inside a section. Prose keeps its 70ch measure at every width. The extension dashboard's main column is 1280px max; its pages group related panels under titled section groups, with cards in one column on narrow windows and two columns at 1024px and above.

From 761px the main area, in the web app and the extension dashboard, is an inset panel on the sidebar ground: 8px margin (none on the sidebar side), 14px radius, a hairline border. At 760px and below it fills the screen.

**The One Header Rule.** Every index page uses the same `page-head`: 52px on desktop, title and meta sharing a line, page controls in one row under it. The title sits at the same height on every page, so moving between pages moves nothing. On a phone the meta may wrap under the title while the actions stay beside it. The loading placeholder holds the same places (`PageHeadSkeleton`); `e2e/sidebar.spec.ts` checks both.

**The Say It Once Rule.** A fact that the column, the heading or the header already gives is not written again beside it. Make a dense screen by removing the repeat and letting short facts share a line, never by shrinking text or a touch target. Two counts on one page have to add up: name what each one counts, or show only one.

**The Hollow Rule.** What hasn't been answered or confirmed yet is an outline: the open dot on Home's trail, the "No reply yet" part of Analytics' bars. Filled colour is kept for what happened, so the news stands out and the difference never rests on colour alone. A control that only changes how one chart is drawn sits in that chart's heading, not beside the page's range.

**The Same Window Rule.** Judge density by the whole items visible without scrolling, before and after, in the same window with the same data. Put both numbers in the PR.

Spacing follows a 4px rhythm (4, 8, 12, 16, 20, 32). List rows are at least 52px high with a mouse, and every target in them is 44px on touch. A phone shows at least three answers to confirm on its first screen, each with the sentence the owner decides from.

Home puts live jobs first. The default order is answers to confirm, in conversation, found in your email, agent suggestions, then waiting to hear beside a narrow column with due soon, the applications sent in the last 14 days and the latest answers. A job is in one list only. In conversation runs by what comes next: interviews and offer deadlines ahead, soonest first; offers without a date; interviews that have been and wait for an outcome, latest first; then jobs without a date (`nextFirst`). Waiting to hear is grouped by how likely an answer still is: still fresh (under 14 days), worth a follow-up (14 to 30) and probably no answer (over 30, folded to one line until the owner reviews it). An empty section is left out, and when nothing needs the owner the page says so in one sentence. There is no lead card or stat strip; the other numbers live on Analytics. Customize, a quiet button in the header, opens a dialog where the owner drags sections into order (or uses the arrow keys on a handle) and hides them, in two lists: the page, and the column beside Waiting to hear. Answers to confirm and Due soon can't be hidden, because that could cost an answer or a date. A hidden section leaves the badge, and one line at the end of Home names what waits there. A stopped Gmail connection is the first section, a missing one the last.

**The Ahead Rule.** On the calendar, colour follows time, not kind. Only an interview or deadline still ahead is tinted, and it leads its day's cell and the list. Records (applied, status changes, emails, anything past or done) keep a neutral face with their icon. Orange means the owner has to act: a deadline coming, an invitation to answer, a scheduled item not ticked off (`calendarUrgency`). A control that hides things says so while closed ("2 hidden").

The Jobs board is five equal columns (To send, Applied, Interviewing, Offer, Rejected), with No response and Withdrawn in collapsible sections below. A job closed as no response leaves Applied and Home’s Waiting to hear; the job page, its timeline and the analytics outcomes name it in neutral tone.

**Board or List.** A segmented control in the list toolbar switches the Jobs page between the board and a table with one row per job, in the order the owner sorted. The choice is kept per browser and is never synced. Job lists open on Newest applied; mail lists open on Newest first.

**Responsive.** Home is one column up to 1184px wide; from 1100px of viewport Waiting to hear sits beside a 320px column, and below that Due soon comes before it and the numbers after. From 1440px wide Analytics puts its three panels side by side, Job detail groups its panels under four link tabs and pairs them into two columns, Calendar's list view uses two columns, and at 1800px the board gains wider gutters. At 1100px the board becomes two columns. At 760px and below the sidebar becomes a brand bar, navigation moves to a fixed bottom tab bar (52px tabs, icon over label, safe-area aware), the board shows one stage chosen by a tab control and forms one column. The stat strip and Calendar switch to their compact layouts when their own column is narrower than 760px, so the sidebar counts: stats become a 2×2 grid and month/week show dots and stacked days. In standalone phone mode (`viewport-fit=cover`), the brand bar, sticky topbar, dialogs, toasts and bulk bar also respect the top, bottom and side safe-area insets. On coarse pointers, targets are at least 44px (40px for the status select inside a card and the status picker). The extension popup is a fixed 340px column; the page's job, what is ready and the actions sit in one card.

## Elevation and depth

Tonal. Depth comes from stepping the ground and from hairline borders, not from shadows on resting surfaces. The inset main panel is a hairline and a ground step, with no shadow.

- **Pop** (`--shadow-pop`): floating things only: toast, selection bar, dashboard drawer, the side panel's menu.
- **Card lift** (`0 4px 14px -6px rgb(0 0 0 / 0.6)`): board card hover, with a stronger border.
- **Accent halo** (`--shadow-accent`): the primary button at rest. It is removed while pressed and replaced by the dark gap while focused.
- **Focus glow** (`0 0 0 3px var(--accent-soft)`): field focus, with an accent border.

Hover styles sit inside `@media (hover: hover)`, because on touch `:hover` stays on after a tap and reads as selected. `izipply/guarded-hover` checks the extension and the shared styles in `src/`; the web app's own stylesheets still have unguarded ones. A drawer, menu or panel that scrolls takes `overscroll-behavior: contain`, so the page behind it stays still.

## Shape and icons

- 5px (`--radius-xs`): status chips, count chips, the badge.
- 8px (`--radius-s`): buttons, fields, nav items, filter chips, menus, toast.
- 10px (`--radius`): board cards, blocks inside a panel or reply card, the selection bar.
- 14px (`--radius-l`): panels, lists, reply cards, the stat strip, board columns.
- 99px: switches, progress bars and small extension tags only.

Align what the eye sees: an icon's side of a button takes 2px less padding, and a quiet button, which has no face at rest, hangs out by its padding so its text lines up with the text around it.

Borders are 1px in the line tokens; the dashed `--line-strong` border is for empty states and for jobs found in mail that are not on the board yet. Icons are Lucide, shown at 16px: 1.5 stroke, round caps and joins, `currentColor`. The brand is the Nest lockup (`src/ui/brand/`): in the app its mark follows `--accent` and the wordmark uses `--text`; the fixed brand assets (landing lockups, share card, favicons and app icons) keep the teal palette.

## Components

### shadcn/ui and Tailwind

New web UI is built from the shadcn/ui primitives in `web/components/ui/` on Tailwind CSS v4. `web/app/app.css` is the one stylesheet entry and orders the cascade layers `theme, base, legacy, components, utilities`. Tailwind's preflight is off. Every hand-written stylesheet is imported into `legacy`, so utilities win over it until a surface migrates; CSS modules stay unlayered.

- **Tokens only.** `web/app/shadcn-theme.css` maps the shadcn theme variables and every Tailwind colour, radius, shadow and type name onto the izipply tokens. The Tailwind palette is cleared, so there is no raw colour to reach for. Never write a raw value in a class.
- **Type.** Use the utilities `text-count`, `text-caption`, `text-label`, `text-body`, `text-title`, `text-headline`, `text-page-title` and `text-stat`; they match Hierarchy above.
- **Breakpoint.** `desk` starts at 761px, the first width above the phone layout.
- **Helpers.** Build class lists with `cn` from `web/lib/cn.ts`. `web/components.json` holds the shadcn setup.
- **Icons.** The web app uses `lucide-react` at 16px with stroke 1.5: pass `className="icon"`. `Icon` (`src/ui/icons.tsx`) draws the same Lucide shapes without the runtime, for the extension and shared components; `scripts/lucide-icon-paths.mjs` writes its paths.

### Buttons
- 36px high, 8px radius, 13px label at weight 500, in both apps.
- **Default:** control graphite with a strong hairline; hover steps to hover graphite with a focus-strength border; pressed to active graphite.
- **Primary:** accent fill, `--on-accent` text, accent halo. One primary per view; on Home, each clear answer has its own Confirm.
- **Quiet:** transparent, muted text. **Danger:** ghost-style with transparent border and danger text, tinted on hover.
- **Disabled:** 45% opacity. A disabled primary turns into a muted default button, so it cannot be read as live.

### Fields
Input ground, strong hairline, 8px radius, 36px high (34px in the extension). Labels sit above at 12.5px, weight 500, muted. Focus turns the border accent with the soft glow. Errors are danger text at 13px, next to the field or action that failed. Keyboard focus everywhere else is a 2px `--focus-ring` outline with 2px offset, inset where the row is clipped.

### Accent picker
A radio group of chips, each with a swatch of its own theme. The checked chip has an accent border and tint and a tick in the swatch, so the choice does not rest on colour.

### One-time code
Settings → Connect a browser shows the server address and the code in two inset blocks (input ground, strong hairline), the code in Geist 500 at 28px, tracked 0.14em with tabular numerals, because it is the one thing to read and type. A Copy code button confirms copying with a check. A status chip under them holds a dot and a label: quiet while waiting, green once the browser connected, orange when the code ended and the owner has to make a new one. A loading row with a spinner tracks creating the code and waiting for the browser; a success row with a checkmark badge names the connected device and the next step. The extension's welcome page and Settings use the same loading and success rows while pairing. The extension's welcome page is a centred column: What izipply reads and saves as a plain list in one card, the sentence that says choosing means agreeing, then two choice cards, Use locally and Connect your server, each listing what it keeps local. Both buttons start with Agree; the primary one is Agree and use locally until the server form is open, then Connect. Until one is chosen the dashboard shows only this page, and the popup and side panel show one headline and a button that leads here. After the first choice a dismissible Get started checklist above the dashboard pages follows the stored profile, résumé and first job, and stays closed in this browser once dismissed.

### Segmented control
Two to four buttons in one input-ground, strong-hairline, 8px container; each is a toggle button (`aria-pressed`). The pressed one sits on active graphite in full-strength text, the others in muted text. It is not a tab bar: it changes how the same data is shown (Board or List, the calendar's Month / Week / List, Analytics' Bars / Line / Area / Table or Bar / Donut), not what is shown.

### Navigation
Both sidebars group their links under quiet labels. The web app uses Daily, Review and Workspace; the extension dashboard uses Daily (Jobs, Profile, Saved answers) and Tools (Tools, Settings). Items are 34px, muted until current; the current one sits on active graphite in full-strength text. The Home count, and only a count that needs action, is the orange badge; inventory counts such as the extension's Jobs and Saved answers sit in the neutral count chip. The web sidebar ends with Trash, its tools (Check email, Check for updates), the Browser extension row and the owner's account row (a round Google picture or initials, name over email, opening Settings and Sign out); on phones the account row becomes an avatar at the right of the brand bar whose menu also holds Trash. On phones the current tab's icon takes the accent.

**Folding.** From 761px the web sidebar folds to a 64px rail of icons with the button beside the brand or Ctrl/Cmd+B. The choice is a cookie the server reads, so the page never draws wide and then jumps. In the rail names become tooltips and stay readable to screen readers, the Home badge sits on its icon, the extension row keeps its dot, and groups are parted by a hairline.

**Sidebar tools.** A tool is something to do from any page. It is a 34px row like a link, with its state in quiet 12px text at the end (the last check's time, the running version) and its full answer in the toast. It says a thing is done only when the server has recorded it. Check email also answers Alt+M and is an icon in the phone brand bar. Shortcuts carry a modifier, take no key from a field being typed in, and are named in the tooltip.

### Cards, lists and panels
- **Board column:** sidebar ground, hairline, 14px; its head is a status dot, name and count. A drop target takes the accent tint and border.
- **Board card:** a step darker than its column, 10px, company over role, then place, work arrangement, salary and tags (`#frontend`) sharing lines, then a foot with the status and the date. The status select has no tint here: a dot and an arrow where the column names the status, and the dot with its name in To send, which holds two. The name stays in the control for screen readers and in its options. Each fact wraps as a whole and no line starts or ends on a separator dot. Hover lifts the card.
- **List:** one raised container, 14px, rows divided by hairlines.
- **Job table:** a list container holding a table: company (the row's link, stretched over the whole row), role, location, the status select, applied, last activity, source. 52px rows, hairline-divided, a header row in caption weight and faint text. A reply is marked by a small count-style chip beside the company; a wait past the follow-up threshold is orange. Withdrawn rows sit below a fold row. The layout follows the table's own width, so the sidebar counts, and company and role keep room for a long ordinary word at every width. Below 1040px of table width cells take the 8px compact padding. Below 936px source drops out (below 1000px on touch) and location moves beneath role. Below 800px role, location and the applied date move under the company and only the status keeps its own column. Below 400px a row whose status leaves too little room for the name puts it on its own line.
- **Panel and setting:** raised, 14px, 20px padding; settings add a faintly lighter footer for actions.
- **Home section and row:** found mail and agent suggestions put each decision on one line in four shared columns: who (company at 14px/500, then the role or the email's subject in muted 13px), the move, when, and the actions with the main button last on the right edge. Only names and new values are bright. A move is muted unless it is an interview, an offer or a deletion, which take their colour; interviews and offers in found mail come first. A suggestion's old and new values each start on one edge, and a single agent is named once, in the heading. A new application folds to one line: the employer's receipt (envelope icon and "Receipt", or "No receipt yet") is its move, the day it was sent its date, and Details opens the rest with the email; only notes stay in view, and a reason every row shares is said once under the heading. From four suggestions on, Add all adds new applications at once with Undo; when edits or deletions are among them, Accept all opens a dialog that lists every change, the jobs that go to Trash first and in danger red, before one button applies them. What an agent added by itself is one closed section above, Added for you, with Review, Undo all and Got it. Sections the owner decides on (answers, suggestions, found mail) are raised and bleed 20px past the text edge, so their text still aligns with the plain sections. Below 760px of section width a decision stacks in reading order on the left edge.
- **Answer trail:** one answer drawn as a line: a dot and date for applied, the days between, a dot and date for the answer. The second dot takes the status color. It is hollow while the answer is a suggestion, dashed when it is only probable, orange and labelled "Which?" when the email contradicts itself, and filled once the owner confirms. A date nobody knows reads "No date", and then no days are shown.
- **Answer row:** who, the trail, what the email says or what comes next, then one action. On a phone the action sits beside the name, with the trail and the sentence under them. The button names what it does: Confirm rejection, Confirm interview, Add to job. A contradictory email offers its two readings as equal buttons. The sentence opens the whole email in place, which holds the status select, the wrong-job picker, the Gmail link and Ignore. A confirmed row stays where it is with Undo until the owner leaves Home, so nothing moves under the pointer; a save that fails says so on its own row.
- **Waiting row:** company and role, a bar that fills over 30 days, the days in words, and Follow up from 14 days on. The bar is neutral while fresh and orange once a follow-up is worth it. Search and sort work inside the groups and stay in the address.

### Scout page
The owner's own Scout website, shown in a frame that fills the page, only on a server with a Scout address. Scout brings its own navigation and draws itself with the values of this file, so izipply adds nothing around it and hides its footer. Each time a Scout page reports itself, izipply answers with the name of the accent theme, and Scout takes that colour. Until Scout reports itself the page says it is opening; after 10 seconds without an answer it says what to check, with Try again and a link to open Scout in a new tab.

### Pick box and selection bar
A 16px checkbox in a 28px hit area (44px on coarse pointers), 4px radius, accent when checked or partly checked. On board cards it appears on hover, on focus, once anything is picked, and always where there is no hover. A picked card gets an accent border. While anything is picked, a floating bar at the bottom of the canvas shows the count, an optional note about rows an action will leave alone, the actions, Select all and Clear. The primary action carries its count ("Move 5"). On Home only Probably no answer has pick boxes, in place under its heading; from four clear items on, one quiet button in a section heading confirms them together. Escape clears; Ctrl or Cmd+A picks the focused list. A toast that arrives while the bar is up sits above it.

### Fold
A group heading in the job table is a button with a chevron that turns 90° when open and `aria-expanded`; whether it is open is remembered per browser. Home sections never fold, except Probably no answer inside Waiting to hear; an empty one is not there. Board columns fold to a narrow strip on wide screens only.

### Toast
Active graphite, strong hairline, 8px radius, Pop shadow, bottom-centred in the canvas; its action is accent text.

### Timeline
A vertical hairline joining 9px status-coloured dots; email entries use a ring. Dates are faint and tabular.

### Inventory

The shared classes and components are listed in [docs/design-inventory.md](docs/design-inventory.md), one per row. Search it for the element you need instead of reading it whole: `grep -i 'dialog' docs/design-inventory.md`. Reuse what fits; add a new shared class or component there in the same PR.

### Token exceptions

Colours come from `src/ui/tokens.css` and `src/ui/accents.css`; shape, size and depth use the scales in this file. The places that cannot, each also carrying a `stylelint-disable` with the same reason on its line:

- **Third-party pages** — `src/content/linkedin-highlights.css` draws its status colours, its layout-mismatch notice, its focus ring and 4px corner on linkedin.com, which cannot read our tokens. The in-page stylesheets in TypeScript strings (`src/content/panel-css.ts`, `src/content/upload-confirm.ts`, `src/content/filler.ts`, `src/content/reveal-field.ts`, `src/content/fill.ts`) are recorded under Not canonized and outside Stylelint.
- **Public landing page** — `web/app/(site)/[locale]/site.css` keeps the lighter text tints of the status colours (`--iz-attention-text`, `--iz-danger-text`, `--iz-s-*-text`) for 4.5:1 contrast, the 30% white link underline, the 16px hero frame radius and shadow, the alpha-only masks, the 6px bar-fill corner, and the light picture of someone else's application form. `web/app/(site)/[locale]/og/route.tsx` holds the share image's fixed colours because an image cannot read CSS; the share-card check in [tests/accent.test.ts](tests/accent.test.ts) compares them to the default theme.
- **Extension notice** — `src/entrypoints/dashboard/dashboard.css` and `src/entrypoints/popup/popup.css` keep the notice amber (border and text) and the dashboard's 0.018 wash from before tokens, plus the popup hover wash and white text.
- **Side panel lined up with a page** — `src/entrypoints/sidepanel/sidepanel.css` holds one light set of the ground, line and text tokens under `:root[data-beside='light']`, and sets the system font under `:root[data-beside]`, because the panel then reads as the margin of a page it can't restyle. It takes no colour, logo or layout from that page.
- **Arrival flash** — `web/components/whats-new.module.css` starts at the notice amber edge rather than `--attention`.
- **Proof of efforts print sheet** — `web/components/efforts-report.module.css` sets pure black ink, white paper and a grey row rule inside its print block, because the printed A4 sheet cannot read the dark app tokens.
- **Off-scale sizes** — the 18px empty-state headings in `src/ui/empty.css`, the 11.5px evidence mark in `web/app/globals.css`, the 16px field floor that stops iOS zooming, the 19px clear-search glyph in `src/ui/list-tools.css`, the 28px one-time code in `web/components/connect-browser.module.css`, the 10px error bang in `site.css`, the 2px match-highlight corner in `src/ui/list-tools.css`, the 2px swatch and 3px half-track corners in `web/app/(app)/(shell)/analytics/analytics.module.css`, and the 6px bar-fill corner on the landing page. Each is a measured one-off; change it to a token only with a matching visual baseline update.

## Motion

- 120ms background, border and shadow transitions on controls; 160ms on the fold chevron and card lift.
- Entrances only answer an action: the toast rises 8px over 220ms (`cubic-bezier(0.16, 1, 0.3, 1)`), as do the in-page panel and dialog.
- Two things move unasked: a Home row whose mail just arrived washes orange once, and the landing page plays its reply-to-board loop, which has a replay button. Pairing spinners turn while a code is made, waiting or connecting, and the connected checkmark badge pops in.
- `prefers-reduced-motion` turns transitions and animations off.

## Do's and don'ts

**Do**
- Step ground colour and use hairlines to make depth.
- Put shared colour, radius and font values in `src/ui/tokens.css`, accent values in `src/ui/accents.css`.
- Keep a visible focus ring on every control and 44px targets on coarse pointers.
- Name things the way the owner would, in sentence case, and keep an action's name the same from button to toast.

**Don't**
- Add a light theme or a light surface in the app. (The landing page's picture of someone else's application form is light because the thing it shows is.)
- Use gradient cards, hero metrics or coloured card backgrounds in the app. The landing page may use its backdrop and one faint accent wash.
- Fill a status chip with solid colour, or show status by colour alone.
- Use the accent or orange for decoration, or show two accents at once.
- Put shadows on resting surfaces (the primary button's halo is the one exception), or use side-stripe borders as accents. (The side panel's lined-up bands are the exception: their stripe and tint name the job's status, beside the word.)

## Not canonized

Known gaps, recorded so they are not copied as house style:

- The in-page field panel (`src/content/panel-css.ts`) copies the app's colour tokens into its shadow root, checked equal by `tests/accent.test.ts`. The upload dialog (`upload-confirm.ts`) and the toast in `filler.ts` write the same values as literals, with no check.
- Outlines drawn on third-party pages (`reveal-field.ts`, `fill.ts`) have fixed colours.
