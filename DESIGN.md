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
- **Progress yellow** (`--progress`, #e6c84a): work under way or a partial fit, on the review desk only. It is close to the Yellow accent theme, so it always sits beside its label.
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

### Review desk
The Scout page, only on a server connected to a desk. A strip holds one button per application, tinted at 12% with a dot and its state in words: ready green, waiting gray, processing yellow, done blue. A borderline fit is listed under Done but stays gray, with "Set aside", because the owner can still bring it back. Done opens as a list or a grid (a segmented control, kept per browser) without the strip, which would repeat it. Each entry shows the company's initials, role, place, salary, language, fit and the date sent, with a status chip: blue submitted, gray skipped or set aside, red ineligible. Under it sit the open application's facts on the left and its decision on the right, with one primary button. The two sides below, details and résumé, scroll on their own beside a 9px divider that can be dragged, moved with the arrow keys or reset with a double-click. Under 861px of room only one side shows, chosen with a segmented control, and the page scrolls as one. Marked wording in a posting is neutral (a raised ground or a dotted underline), never accent or orange. Answer choices are pressed buttons, not radios, because arrow keys must not save an answer. Two or more ready applications open as one list: a pick box, the facts, warnings as tags, and a fold with the résumé changes and what will be sent. Its bar sticks to the bottom, above the phone's tab bar, with the count, Approve, submit later and one primary button. Applications approved for later stay gray under Needs you, in their own list above the ready ones, with Submit approved and its count under it. That button is primary only when no ready list is on the page.

### Pick box and selection bar
A 16px checkbox in a 28px hit area (44px on coarse pointers), 4px radius, accent when checked or partly checked. On board cards it appears on hover, on focus, once anything is picked, and always where there is no hover. A picked card gets an accent border. While anything is picked, a floating bar at the bottom of the canvas shows the count, an optional note about rows an action will leave alone, the actions, Select all and Clear. The primary action carries its count ("Move 5"). On Home only Probably no answer has pick boxes, in place under its heading; from four clear items on, one quiet button in a section heading confirms them together. Escape clears; Ctrl or Cmd+A picks the focused list. A toast that arrives while the bar is up sits above it.

### Fold
A group heading in the job table is a button with a chevron that turns 90° when open and `aria-expanded`; whether it is open is remembered per browser. Home sections never fold, except Probably no answer inside Waiting to hear; an empty one is not there. Board columns fold to a narrow strip on wide screens only.

### Toast
Active graphite, strong hairline, 8px radius, Pop shadow, bottom-centred in the canvas; its action is accent text.

### Timeline
A vertical hairline joining 9px status-coloured dots; email entries use a ring. Dates are faint and tabular.

### Inventory

Reuse before you build. If what you need is in these tables, use it. If it is nearly right, extend it and keep its other uses working. Add a new shared component or class here in the same PR.
[tests/design-inventory.test.ts](tests/design-inventory.test.ts) fails when a component exported from `src/ui/` or `web/components/` is missing from the component table, or a class listed here no longer exists in the stylesheet named beside it. [stylelint.config.mjs](stylelint.config.mjs) holds the token rules for CSS, and `jobfill/no-literal-colour-in-style` the one for inline styles. [tests/shared-components.test.ts](tests/shared-components.test.ts) guards the shared component stylesheets: top-level definitions of a shared class (including variants, states and media blocks) live only in that primitive's `src/ui/*.css`; contextual overrides (`.drawer .btn`) are allowed. It also checks `:is()`/`:where()` arguments, `:global()` in CSS modules and native nesting.

#### Classes

Plain classes in the shared stylesheets. The primitives both apps render live in one stylesheet each under `src/ui/` and are imported by both apps; `web/app/globals.css` serves the web app's own classes, and `src/ui/base.css` plus the entrypoints' own stylesheets serve the extension. Where both sides still have a class of one name, they are two implementations of one design (see Not canonized).

| Primitive | Classes | Defined in | Use for |
| --- | --- | --- | --- |
| Accent picker | `.accent-choice` | [src/ui/accent-picker.css](src/ui/accent-picker.css) | The theme radio group. |
| Accent picker | `.accent-swatch` | [src/ui/accent-picker.css](src/ui/accent-picker.css) | The theme radio group. |
| Accent picker | `.accents` | [src/ui/accent-picker.css](src/ui/accent-picker.css) | The theme radio group. |
| Account row | `.account` | [web/app/globals.css](web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-avatar` | [web/app/globals.css](web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-menu` | [web/app/globals.css](web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-menu-head` | [web/app/globals.css](web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-trigger` | [web/app/globals.css](web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Answer list | `.answer` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Answer list | `.answer-foot` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Answer list | `.answers` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Count and badge | `.badge` | [web/app/globals.css](web/app/globals.css), [src/ui/sidebar.css](src/ui/sidebar.css) | A number in a 5px chip; the badge is the orange "needs you" one used by both sidebars, never for inventory counts. |
| Board | `.board` | [web/app/globals.css](web/app/globals.css) | The five-column board and its column heads. |
| Brand lockup | `.brand-lockup` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Brand lockup | `.brand-lockup-mark` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Button | `.btn` | [src/ui/btn.css](src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Selection | `.bulk-actions` | [src/ui/bulk.css](src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-bar` | [src/ui/bulk.css](src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-count` | [src/ui/bulk.css](src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-note` | [src/ui/bulk.css](src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Card | `.card` | [web/app/globals.css](web/app/globals.css) | A board card: company over role, status and date in the foot. |
| Card | `.card-foot` | [web/app/globals.css](web/app/globals.css) | A board card: company over role, status and date in the foot. |
| Job metadata | `.card-meta` | [web/app/globals.css](web/app/globals.css) | Place, work arrangement, salary and tags on board cards, sharing lines. |
| Job metadata | `.card-star` | [web/app/globals.css](web/app/globals.css) | The favourite star on board cards and list rows. |
| Job metadata | `.card-tag` | [web/app/globals.css](web/app/globals.css) | One free-form tag in a board card's facts, marked with #. |
| Fold | `.col-fold` | [web/app/bulk.css](web/app/bulk.css) | A section or board column that folds away. |
| Board | `.column-empty` | [web/app/globals.css](web/app/globals.css) | The five-column board and its column heads. |
| Board | `.column-head` | [web/app/globals.css](web/app/globals.css) | The five-column board and its column heads. |
| Board | `.column-note` | [web/app/globals.css](web/app/globals.css) | The five-column board and its column heads. |
| Count and badge | `.count` | [web/app/globals.css](web/app/globals.css), [src/ui/sidebar.css](src/ui/sidebar.css) | A number in a 5px chip; the badge is the orange "needs you" one used by both sidebars, never for inventory counts. |
| Page header | `.crumb` | [web/app/globals.css](web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Button | `.danger` | [src/ui/btn.css](src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Dot | `.dot` | [src/ui/base.css](src/ui/base.css) | A status dot beside a label where a chip would repeat the layout. |
| Drawer | `.drawer` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-foot` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-head` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-tabs` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Empty state | `.empty` | [src/ui/empty.css](src/ui/empty.css) | A dashed block that says what is missing and the next action. |
| Evidence | `.evidence` | [web/app/globals.css](web/app/globals.css) | The lines of an email that justify a suggestion. |
| Evidence | `.evidence-item` | [web/app/globals.css](web/app/globals.css) | The lines of an email that justify a suggestion. |
| Evidence | `.evidence-mark` | [web/app/globals.css](web/app/globals.css) | The lines of an email that justify a suggestion. |
| Extension connection | `.ext-conn` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-dot` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-label` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-link` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-state` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-link` | [web/app/globals.css](web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Field | `.field` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | A label over an input, with its hint and error. |
| Shared next step | `.fix-form` | [src/ui/next-step.css](src/ui/next-step.css) | The inline Company and Role form shared by Fix details and a flagged Sent today row. |
| Fold | `.fold` | [web/app/bulk.css](web/app/bulk.css) | A section or board column that folds away. |
| Found card | `.found-actions` | [web/app/globals.css](web/app/globals.css) | A job found in mail that is not on the board yet. |
| Found card | `.found-body` | [web/app/globals.css](web/app/globals.css) | A job found in mail that is not on the board yet. |
| Found card | `.found-card` | [web/app/globals.css](web/app/globals.css) | A job found in mail that is not on the board yet. |
| Getting started | `.getting-started` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-count` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-head` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-mark` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-progress` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-step` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-steps` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Field | `.hint` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | A label over an input, with its hint and error. |
| Job basics | `.job-basics` | [web/app/globals.css](web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job basics | `.job-basics-meta` | [web/app/globals.css](web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job basics | `.job-basics-name` | [web/app/globals.css](web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job metadata | `.job-flag` | [web/app/globals.css](web/app/globals.css) | Favourite and job metadata on the job page header. |
| Job metadata | `.job-meta` | [web/app/globals.css](web/app/globals.css) | Optional salary, work arrangement, tags and favourite on the job page. |
| Job metadata | `.job-tag` | [web/app/globals.css](web/app/globals.css) | Free-form tags on the job page header. |
| List | `.list` | [web/app/globals.css](web/app/globals.css) | Rows in one raised container, divided by hairlines. |
| List toolbar | `.list-chips` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-count` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-filter-panel` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List | `.list-more` | [web/app/globals.css](web/app/globals.css) | Rows in one raised container, divided by hairlines. |
| List toolbar | `.list-search` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-toolbar` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-tools` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| Brand lockup | `.mark` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Navigation | `.nav-group` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.nav-label` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.nav-progress` | [web/app/globals.css](web/app/globals.css) | The quiet top bar shown while a web route transition is pending. |
| Reply marker | `.new-reply` | [web/app/globals.css](web/app/globals.css) | The indicator for a reply found since the owner last opened the job, on board cards and list rows. |
| Shared next step | `.next-alert` | [src/ui/next-step.css](src/ui/next-step.css) | The one problem line outside the menu: a sync failure or highlighter mismatch. |
| Shared next step | `.next-back` | [src/ui/next-step.css](src/ui/next-step.css) | The quiet Back to list button beside the status of a job opened from the side panel's list. |
| Shared next step | `.next-bar` | [src/ui/next-step.css](src/ui/next-step.css) | One line in the header in place of the headline, while the side panel is lined up with a page. |
| Shared next step | `.next-icon-btn` | [src/ui/next-step.css](src/ui/next-step.css) | The header's Open in side panel and menu icon buttons. |
| Shared next step | `.next-job` | [src/ui/next-step.css](src/ui/next-step.css) | The company and place of the job on the page, under its title. |
| Shared next step | `.next-menu` | [src/ui/next-step.css](src/ui/next-step.css) | The corner menu holding switches, field actions, links, sync state and the goal line. |
| Shared next step | `.next-primary` | [src/ui/next-step.css](src/ui/next-step.css) | The one main button of the next-step view, filled or quiet. |
| Shared next step | `.next-role` | [src/ui/next-step.css](src/ui/next-step.css) | The job's title above a form's field count. |
| Shared next step | `.next-say` | [src/ui/next-step.css](src/ui/next-step.css) | The next-step headline, one per popup or side panel: a job's title at 24px, a field count or plain sentence otherwise. |
| Shared next step | `.next-status` | [src/ui/next-step.css](src/ui/next-step.css) | The dot and dated status line above a job's title, coloured by `data-tone`. |
| Shared next step | `.next-step` | [src/ui/next-step.css](src/ui/next-step.css) | The next-step view shared by the popup and the side panel. |
| Shared next step | `.next-switch` | [src/ui/next-step.css](src/ui/next-step.css) | The switches inside the corner menu. |
| Shared next step | `.next-top` | [src/ui/next-step.css](src/ui/next-step.css) | The row that holds the status line and Back to list. |
| Notice | `.notice` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | An orange "needs you" bar in the extension dashboard. |
| Page header | `.page-head` | [web/app/globals.css](web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Pairing state | `.pair-progress` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-progress-note` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-progress-title` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success-note` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success-title` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Panel | `.panel` | [web/app/globals.css](web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Panel | `.panel-foot` | [web/app/globals.css](web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Panel | `.panel-title` | [web/app/globals.css](web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Selection | `.pick-hit` | [src/ui/bulk.css](src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Button | `.primary` | [src/ui/btn.css](src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Field | `.problem` | [web/app/globals.css](web/app/globals.css), [src/ui/base.css](src/ui/base.css) | A label over an input, with its hint and error. |
| Button | `.quiet` | [src/ui/btn.css](src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Drawer | `.scrim` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Dashboard section | `.section-grid` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The responsive card layout inside a dashboard section group. |
| Dashboard section | `.section-group` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | A titled group of related extension dashboard panels with a description. |
| List toolbar | `.segmented` | [src/ui/list-tools.css](src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| Side panel | `.sent-flag` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The Check name action on a flagged Sent today row. |
| Side panel | `.sent-today` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The Sent today list of the day's applications. |
| Setting | `.setting` | [src/ui/setting.css](src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Setting | `.setting-body` | [src/ui/setting.css](src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Setting | `.setting-foot` | [src/ui/setting.css](src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Side panel | `.side-about` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The line pinned to the bottom of the side panel: version, sync state and an update notice. |
| Side panel | `.side-filter` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The All, New and Known switch above the side panel's list, with their counts. |
| Side panel | `.side-fit` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The closed Resume fit section under the fields of a posting. |
| Side panel | `.side-fold` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The closed Ready and Already filled field sections. |
| Side panel | `.side-head` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The side panel's section headings and their counts. |
| Side panel | `.side-job` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | One job on a results page, a row between hairlines. `data-tone` names its status and colours the icon and status line. |
| Side panel | `.side-job-board` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | Opens a lined-up job in the web app. |
| Side panel | `.side-job-company` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The company of a listed job, beside its status line. |
| Side panel | `.side-job-label` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | A listed job's status and how long ago, such as Applied 6 days ago. Screen readers get the full history. |
| Side panel | `.side-job-meta` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The line above a listed job's title: icon and status, then company. |
| Side panel | `.side-job-open` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The whole row of a listed job, opening it in its place. |
| Side panel | `.side-job-title` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The title of a job in the On this page list. |
| Side panel | `.side-jobs` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The jobs of a LinkedIn results page: the count, the strip, the filter and the list. |
| Side panel | `.side-jobs-list` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The rows of the On this page section. |
| Side panel | `.side-jobs-top` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The strip and filter, which stay at the top while the list scrolls. |
| Side panel | `.side-line` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | One job lined up with its card in the page; `data-tone` as on `.side-job`, `data-possible` for a match by name. |
| Side panel | `.side-line-open` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The whole band of a lined-up job, opening it in the panel. |
| Side panel | `.side-line-part` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | One line of what the owner knows about a lined-up job. |
| Side panel | `.side-line-up` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The region that draws the jobs level with the page's cards. |
| Side panel | `.side-line-up-hint` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | How to move Chrome's side panel to the left. |
| Side panel | `.side-new` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The New waiting-mail section in the side panel. |
| Side panel | `.side-open` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The opened job inside the list, on the raised ground, holding the next step for it. |
| Side panel | `.side-strip` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | A results page at a glance: one bar per job in page order, tall in the accent when it is new, short in its status colour when not. The open job's bar is underlined. |
| Navigation | `.sidebar` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-bottom` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-head` | [web/app/globals.css](web/app/globals.css) | The brand and the fold button at the top of the web sidebar. |
| Navigation | `.sidebar-toggle` | [web/app/globals.css](web/app/globals.css) | Folds the web sidebar to icons and back. |
| Navigation | `.sidebar-tool` | [web/app/globals.css](web/app/globals.css) | An action in the web sidebar that works from any page; an icon in the rail and the phone brand bar. |
| Navigation | `.sidebar-tool-state` | [web/app/globals.css](web/app/globals.css) | The quiet state at the end of a sidebar tool. |
| Navigation | `.sidebar-trash` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-update` | [web/app/globals.css](web/app/globals.css) | The update check, which phones leave out. |
| Side panel | `.sidepanel` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The Chrome side panel's one-scroll next step, grouped fields and today's jobs. |
| Side panel | `.sidepanel-fields` | [src/entrypoints/sidepanel/sidepanel.css](src/entrypoints/sidepanel/sidepanel.css) | The Chrome side panel's one-scroll next step, grouped fields and today's jobs. |
| Skeleton | `.skeleton` | [src/ui/skeleton.css](src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-card` | [src/ui/skeleton.css](src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-row` | [src/ui/skeleton.css](src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-stack` | [src/ui/skeleton.css](src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skip link | `.skip-link` | [web/app/globals.css](web/app/globals.css) | The first stop for the keyboard in the web app: past the sidebar to the page. |
| Pairing state | `.spinner` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Job metadata | `.stage-span-count` | [web/app/globals.css](web/app/globals.css) | The change count beside a stage average on the job timeline. |
| Navigation | `.stage-tabs` | [src/ui/sidebar.css](src/ui/sidebar.css), [web/app/globals.css](web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Job metadata | `.stage-time` | [web/app/globals.css](web/app/globals.css) | Time spent in a stage on the job timeline. |
| Job metadata | `.stage-times` | [web/app/globals.css](web/app/globals.css) | The time-in-stage block under the job timeline. |
| Web onboarding | `.start-action` | [web/app/globals.css](web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Web onboarding | `.start-actions` | [web/app/globals.css](web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Web onboarding | `.start-guide` | [web/app/globals.css](web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Stat strip | `.stat` | [src/ui/stat.css](src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Stat strip | `.stat-link` | [src/ui/stat.css](src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Stat strip | `.stats` | [src/ui/stat.css](src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Status chip | `.status` | [src/ui/status-chip.css](src/ui/status-chip.css) | A status as dot and label. Set `--s` to `var(--s-<status>)`. |
| Status select | `.status-select` | [src/ui/status-select.css](src/ui/status-select.css) | Changing a status in place, on a card or row. |
| Pairing state | `.success-badge` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Sync pill | `.sync-pill` | [src/ui/sync-pill.css](src/ui/sync-pill.css) | The extension's connection state pill. Set `data-state`; off is hollow. |
| Timeline | `.timeline` | [web/app/globals.css](web/app/globals.css) | A job's history. |
| Toast | `.toast` | [web/app/globals.css](web/app/globals.css), [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | What just happened, with Undo. Raised by `useNotice`. |
| Toast | `.toast-area` | [web/app/globals.css](web/app/globals.css), [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | What just happened, with Undo. Raised by `useNotice`. |
| Page header | `.topbar` | [web/app/globals.css](web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Page header | `.topbar-actions` | [web/app/globals.css](web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Résumé outcomes | `.variant-meter` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Résumé outcomes | `.variant-stats` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Résumé outcomes | `.variant-stats-section` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Welcome | `.welcome-benefits` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run choice cards for local or connected use. |
| Welcome | `.welcome-choices` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | The extension's first-run choice cards for local or connected use. |
| Welcome | `.welcome-reads` | [src/entrypoints/dashboard/dashboard.css](src/entrypoints/dashboard/dashboard.css) | What izipply reads and saves, as terms and sentences above the choice cards. |

Dialogs on third-party pages are not classes: the in-page field panel is `src/content/panel-css.ts` and the upload dialog `src/content/upload-confirm.ts`, both inside a shadow root.

#### Components

React components exported from the shared folders: `src/ui/` (both apps) and `web/components/` (the web app). `use*` hooks, types and a page's own `page.tsx` are not listed.

| Component | File | Use for |
| --- | --- | --- |
| `AccentCache` | [web/components/accent-cache.tsx](web/components/accent-cache.tsx) | Keeps this browser's copy of the owner's accent for the sign-in page. Renders nothing. |
| `AccentPicker` | [src/ui/AccentPicker.tsx](src/ui/AccentPicker.tsx) | The theme choice, in both apps' Settings. |
| `AccountMenu` | [web/components/account-menu.tsx](web/components/account-menu.tsx) | The signed-in owner's picture, name and email at the bottom of the sidebar (avatar only in the phone brand bar), with Settings, Trash on phones and Sign out. |
| `AddedForYou` | [web/components/added-for-you.tsx](web/components/added-for-you.tsx) | Home's list of what an agent added without a click, until the owner has seen it. |
| `AgentTrust` | [web/components/agent-trust.tsx](web/components/agent-trust.tsx) | Settings' choice, per MCP client, of whether sent applications wait for the owner. |
| `AnswerBankDialog` | [web/components/desk/desk-dialogs.tsx](web/components/desk/desk-dialogs.tsx) | The review desk's salary range and reusable answers. |
| `AnswerRow` | [web/components/answer-row.tsx](web/components/answer-row.tsx) | One Home row about an answer: who, the trail, what it says or what comes next, and the action. |
| `AnswerTrail` | [web/components/answer-trail.tsx](web/components/answer-trail.tsx) | Applied, the days it took, and the answer, as dot, line, dot. Hollow until the owner confirms. |
| `AppearanceSettings` | [web/components/appearance-settings.tsx](web/components/appearance-settings.tsx) | The Settings sections. Build a new one from `.setting`. |
| `BatchDialog` | [web/components/desk/desk-dialogs.tsx](web/components/desk/desk-dialogs.tsx) | Confirms approving or submitting several applications of the review desk, each with its salary. |
| `Board` | [web/components/board.tsx](web/components/board.tsx) | The Jobs board. |
| `BrowserConnected` | [web/components/extension-link.tsx](web/components/extension-link.tsx) | A passing mention of the extension: links to connect while none has synced, plain text afterwards. `BrowserConnected` provides that state. |
| `Button` | [web/components/ui/button.tsx](web/components/ui/button.tsx) | The shadcn button on migrated surfaces, with the variants from Buttons below (default, primary, quiet, danger). `size="sm"` is the 26px action repeated on every card or row. Pass `asChild` to render a link. |
| `Calendar` | [web/components/calendar.tsx](web/components/calendar.tsx) | The Calendar page: month, week and list views over derived history, scheduled items and the owner's own entries, with filters and entry dialogs. |
| `CalendarSubscription` | [web/components/calendar-subscription.tsx](web/components/calendar-subscription.tsx) | The Settings sections. Build a new one from `.setting`. |
| `Card` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | A panel on migrated surfaces: 14px radius, raised ground, hairline. Compose it from the parts below. |
| `CardAction` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | The tools at the right of a card header, such as a count or a button. |
| `CardContent` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | The card body. Lists inside run edge to edge. |
| `CardDescription` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | The muted line under a card title, such as a hint. |
| `CardFooter` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | The card's closing row, for a decision or a link. |
| `CardHeader` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | The top row of a card: title and description on the left, `CardAction` on the right. |
| `CardTitle` | [web/components/ui/card.tsx](web/components/ui/card.tsx) | A card's heading, in the Title style. |
| `ChartTypePicker` | [web/components/AnalyticsCharts.tsx](web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `CheckEmail` | [web/components/check-email.tsx](web/components/check-email.tsx) | Asks for a Gmail check from any page and says how it ended; becomes Connect or Reconnect email when that is what is needed. |
| `ConnectBrowser` | [web/components/connect-browser.tsx](web/components/connect-browser.tsx) | Creating a one-time pairing code and showing the server address and code until a browser connects. |
| `ConsentGate` | [src/ui/ConsentGate.tsx](src/ui/ConsentGate.tsx) | Around the popup and the side panel: until the owner agrees on the welcome page it shows one headline and a button that opens it, and mounts nothing else. |
| `CreateDeviceToken` | [web/components/create-device-token.tsx](web/components/create-device-token.tsx) | The Settings sections. Build a new one from `.setting`. |
| `CsvImport` | [web/components/csv-import.tsx](web/components/csv-import.tsx) | Importing a spreadsheet in Settings: column mapping, dry run and confirmed write. |
| `DecisionDialog` | [web/components/desk/desk-dialogs.tsx](web/components/desk/desk-dialogs.tsx) | Confirms one review desk decision for the version on screen, with optional reasons. |
| `DecisionLogDialog` | [web/components/desk/desk-dialogs.tsx](web/components/desk/desk-dialogs.tsx) | Everything the owner decided on the review desk, newest first. |
| `DeleteJob` | [web/components/job-status.tsx](web/components/job-status.tsx) | Changing a job's status and deleting a job, on the job page. |
| `DemoLinkGuard` | [web/components/demo-link-guard.tsx](web/components/demo-link-guard.tsx) | Keeping demo and landing mini-demo visitors in place: prevents external http(s) links and shows a small redirect pill with the domain. |
| `DeskBatch` | [web/components/desk/desk-batch.tsx](web/components/desk/desk-batch.tsx) | The review desk's list of ready applications, to tick and approve together. |
| `DeskDetails` | [web/components/desk/desk-details.tsx](web/components/desk/desk-details.tsx) | One side of the review desk: the vacancy, the fit and evidence with Push back, and the employer's questions. |
| `DeskDocument` | [web/components/desk/desk-document.tsx](web/components/desk/desk-document.tsx) | The other side of the review desk: the résumé with changes or clean, and attachments, page by page. |
| `DeskDone` | [web/components/desk/desk-done.tsx](web/components/desk/desk-done.tsx) | The review desk’s finished applications as a list or a grid, each with the company’s initials, the facts, its state and the date sent. |
| `DesktopNotifications` | [web/components/desktop-notifications.tsx](web/components/desktop-notifications.tsx) | The Settings sections. Build a new one from `.setting`. |
| `Dialog` | [web/components/ui/dialog.tsx](web/components/ui/dialog.tsx) | A modal over the page: title, one hint, content and a foot of buttons that stays in reach while a long list scrolls. |
| `EffortsReport` | [web/components/efforts-report.tsx](web/components/efforts-report.tsx) | Proof of efforts: month or date-range report, own entry add/edit/delete dialogs, A4 print sheet and CSV download. |
| `ExpandEmails` | [web/components/expand-emails.tsx](web/components/expand-emails.tsx) | Opening every email in a job's history at once. |
| `ExtensionConnection` | [web/components/extension-connection.tsx](web/components/extension-connection.tsx) | The web app's row saying when a browser last synced, or how to connect one. |
| `ExtensionLink` | [web/components/extension-link.tsx](web/components/extension-link.tsx) | A passing mention of the extension: links to connect while none has synced, plain text afterwards. `BrowserConnected` provides that state. |
| `FixDetailsForm` | [src/ui/NextStepView.tsx](src/ui/NextStepView.tsx) | The small inline Company and Role editor used by Fix details and a Check name row. |
| `FollowUpMessage` | [web/components/follow-up-message.tsx](web/components/follow-up-message.tsx) | The saved follow-up message filled in for one job, to edit and copy; on a job page and Home's waiting rows. |
| `FollowUpTemplatesForm` | [web/components/follow-up-templates.tsx](web/components/follow-up-templates.tsx) | The Settings sections. Build a new one from `.setting`. |
| `FoundActions` | [web/components/job-list.tsx](web/components/job-list.tsx) | Ignore, Add or Name it for a rejection found in the mail, as small buttons on board cards and list rows. |
| `FoundApplications` | [web/components/found-applications.tsx](web/components/found-applications.tsx) | Home's Found in your email: past applications found in mail, added or ignored by the owner. |
| `FoundEvidence` | [web/components/found-applications.tsx](web/components/found-applications.tsx) | The emails behind a found application or an agent's suggestion, loaded when opened. |
| `FoundList` | [web/components/job-list.tsx](web/components/job-list.tsx) | The dense list view of jobs and of found applications, with selection, search highlight and in-place status. |
| `GmailHealthRow` | [web/components/gmail-health.tsx](web/components/gmail-health.tsx) | Home's Gmail section, shown only while mail is not being read, with the reconnect path. |
| `GmailPrompt` | [web/components/gmail-prompt.tsx](web/components/gmail-prompt.tsx) | The prompt to connect Gmail where replies would otherwise be missing. |
| `Highlight` | [src/ui/ListControls.tsx](src/ui/ListControls.tsx) | Search, filter and sort for a list, and the match highlight inside it. |
| `HomeCustomize` | [web/components/home-customize.tsx](web/components/home-customize.tsx) | Home's Customize button and dialog: the order of the sections and which of them show. |
| `HomeKept` | [web/components/home-kept.tsx](web/components/home-kept.tsx) | Around Home: remembers the rows handled on this visit so they stay in place, and which jobs other lists leave out. |
| `HomeOpener` | [web/components/home-list.tsx](web/components/home-list.tsx) | The quiet button with a chevron that opens a Home row in place. |
| `HomeRow` | [web/components/home-list.tsx](web/components/home-list.tsx) | One Home row: who, what and act in three left-aligned columns, with room for a note and an opened panel. |
| `HomeRows` | [web/components/home-rows.tsx](web/components/home-rows.tsx) | The rows of one Home section. Gives keyboard focus to the next row when the one acted on leaves. |
| `HomeSection` | [web/components/home-list.tsx](web/components/home-list.tsx) | A Home section with its heading, count and one tool; raised when it holds decisions. |
| `HomeWhen` | [web/components/home-list.tsx](web/components/home-list.tsx) | The date on a Home row, marked New when the mail arrived since the last visit. |
| `HydrationMark` | [web/components/hydration-mark.tsx](web/components/hydration-mark.tsx) | Marks the document hydrated for browser tests so actions wait for React. Renders nothing. |
| `Icon` | [src/ui/icons.tsx](src/ui/icons.tsx) | Lucide's shapes as single paths, for the extension and shared components (`currentColor`), including `grip` (six dots) for drag handles. Add an icon with `scripts/lucide-icon-paths.mjs`; never inline an `<svg>`. |
| `ImportBackup` | [web/components/import-backup.tsx](web/components/import-backup.tsx) | The Settings sections. Build a new one from `.setting`. |
| `InConversation` | [web/components/conversations.tsx](web/components/conversations.tsx) | Home's In conversation: interviewing and offer jobs with their trail and next step. |
| `InstallPhone` | [web/components/install-phone.tsx](web/components/install-phone.tsx) | The Settings sections. Build a new one from `.setting`. |
| `InterviewInvite` | [web/components/interview-invite.tsx](web/components/interview-invite.tsx) | One email's interview invitation line: the invited day, time and sender, with Add to calendar / Update the time / Remove from calendar and Dismiss, on Home's reply rows, job timeline entries and Calendar details. |
| `InterviewPrep` | [web/components/interview-prep.tsx](web/components/interview-prep.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobAtsFit` | [web/components/job-ats-fit.tsx](web/components/job-ats-fit.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobBasics` | [web/components/job-basics.tsx](web/components/job-basics.tsx) | One line of company, role, status, applied and reply facts for a job or found application. |
| `JobCompany` | [web/components/job-company.tsx](web/components/job-company.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobForm` | [web/components/job-form.tsx](web/components/job-form.tsx) | Adding and editing a job. |
| `JobList` | [web/components/job-list.tsx](web/components/job-list.tsx) | The dense list view of jobs and of found applications, with selection, search highlight and in-place status. |
| `JobPanel` | [web/components/job-panel.tsx](web/components/job-panel.tsx) | A collapsible job page section: its heading is the toggle, and the open state is remembered per browser. |
| `JobReferencePanel` | [web/components/job-reference.tsx](web/components/job-reference.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobRequirements` | [web/components/job-requirements.tsx](web/components/job-requirements.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobSchedule` | [web/components/job-schedule.tsx](web/components/job-schedule.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobTabs` | [web/components/job-tabs.tsx](web/components/job-tabs.tsx) | Link tabs for the job page's Timeline, Details, Posting & fit and Interview prep panels; old section anchors open their tab. |
| `JobTimeline` | [web/components/job-timeline.tsx](web/components/job-timeline.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `LatestAnswers` | [web/components/home-side.tsx](web/components/home-side.tsx) | The latest rejections on Home, each with how long it took. |
| `LayoutToggle` | [web/components/layout-toggle.tsx](web/components/layout-toggle.tsx) | The Board / List segmented control for the jobs lists. |
| `LazyBoundary` | [src/ui/LazyBoundary.tsx](src/ui/LazyBoundary.tsx) | Error boundary and Suspense for lazy extension views: an update notice with Reload, plus Close in drawer contexts. |
| `LinedUpJobs` | [src/entrypoints/sidepanel/LinedUpJobs.tsx](src/entrypoints/sidepanel/LinedUpJobs.tsx) | What the owner knows about each job, drawn in the side panel level with its card in the page. |
| `ListControls` | [src/ui/ListControls.tsx](src/ui/ListControls.tsx) | Search, filter and sort for a list, and the match highlight inside it. |
| `LiveRefresh` | [web/components/live-refresh.tsx](web/components/live-refresh.tsx) | Refreshes the page when mail is filed. Renders nothing. |
| `Lockup` | [src/ui/brand.tsx](src/ui/brand.tsx) | The Nest mark and the drawn mark-plus-wordmark lockup. Both are `currentColor`, the mark takes the accent on app surfaces. |
| `Mark` | [src/ui/brand.tsx](src/ui/brand.tsx) | The Nest mark and the drawn mark-plus-wordmark lockup. Both are `currentColor`, the mark takes the accent on app surfaces. |
| `MarkViewed` | [web/components/mark-viewed.tsx](web/components/mark-viewed.tsx) | Records the replies on a job page as seen once they are on screen. Renders nothing. |
| `McpProposals` | [web/components/mcp-proposals.tsx](web/components/mcp-proposals.tsx) | The Settings sections. Build a new one from `.setting`. |
| `MessageCard` | [web/components/message-card.tsx](web/components/message-card.tsx) | Sign-in and "not found": a centred Card with the brand lockup, a heading, a line and full-width actions. |
| `Nav` | [web/components/nav.tsx](web/components/nav.tsx) | The sidebar, its bottom Trash link and the phone tab bar. |
| `NewMail` | [web/components/whats-new.tsx](web/components/whats-new.tsx) | Knows which mail arrived since the last visit, so each Home row can mark itself. |
| `NextStepView` | [src/ui/NextStepView.tsx](src/ui/NextStepView.tsx) | The one next-step view shared by the popup and the side panel: header, corner menu, problem line, headline, main action and quiet alternatives. |
| `NotFoundCard` | [web/components/not-found-card.tsx](web/components/not-found-card.tsx) | The "not found" message. |
| `NoticeProvider` | [web/components/notice.tsx](web/components/notice.tsx) | The one toast, with Undo or a failure that stays up. Read it with `useNotice`. |
| `OutcomeBreakdown` | [web/components/AnalyticsCharts.tsx](web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `PageHeadSkeleton` | [web/components/page-head-skeleton.tsx](web/components/page-head-skeleton.tsx) | The page header's loading placeholder, on the header's own classes so nothing moves when the page arrives. |
| `PageHydration` | [web/components/hydration-mark.tsx](web/components/hydration-mark.tsx) | Marks one page's own client tree hydrated so the shell's HydrationMark waits for the streamed page too. Renders nothing visible. |
| `PickBox` | [src/ui/Bulk.tsx](src/ui/Bulk.tsx) | The pick checkbox and the floating selection bar. `web/components/bulk.tsx` re-exports both. |
| `ProlifeImport` | [web/components/prolife-import.tsx](web/components/prolife-import.tsx) | One ProLife batch beside the board: add, link, mark as applied or dismiss each application. |
| `RangePicker` | [web/components/range-picker.tsx](web/components/range-picker.tsx) | Analytics: the four ranges and Custom, which opens the two dates in the same row and names the range when closed. |
| `ReplyList` | [web/components/reply-list.tsx](web/components/reply-list.tsx) | Home's Answers to confirm: one press per answer, handled rows kept in place with Undo. |
| `ReviewDesk` | [web/components/desk/review-desk.tsx](web/components/desk/review-desk.tsx) | The Scout page: the strip of applications, the open one and its decision, and the two sides with a draggable divider. |
| `RouteChange` | [web/components/route-change.tsx](web/components/route-change.tsx) | On a page change inside the web app: drops the last page's toast and gives a lost keyboard focus to the page. |
| `ScheduleForm` | [web/components/job-schedule.tsx](web/components/job-schedule.tsx) | The schedule's add and edit form, shared by a job page and a follow-up on Home. |
| `SectionCard` | [web/components/section-card.tsx](web/components/section-card.tsx) | A page section as a Card: heading and description above a divider, body below, an optional action at the right; never clips menus. |
| `SectionGroup` | [src/entrypoints/dashboard/SectionGroup.tsx](src/entrypoints/dashboard/SectionGroup.tsx) | A titled extension dashboard group with a description and optional responsive card grid. |
| `SelectionBar` | [src/ui/Bulk.tsx](src/ui/Bulk.tsx) | The pick checkbox and the floating selection bar. `web/components/bulk.tsx` re-exports both. |
| `SentChart` | [web/components/home-side.tsx](web/components/home-side.tsx) | Applications sent per day over the last 14 days, as small columns. |
| `SettingsTabs` | [web/components/settings-tabs.tsx](web/components/settings-tabs.tsx) | The link tabs that group the Settings sections; old section anchors open their tab. |
| `ShowMore` | [web/components/list-expansion.tsx](web/components/list-expansion.tsx) | The "show more" button under a list cut at eight rows. |
| `SidePanelJobs` | [src/entrypoints/sidepanel/SidePanelJobs.tsx](src/entrypoints/sidepanel/SidePanelJobs.tsx) | The side panel's list of every job on a LinkedIn results page, with what the owner knows about each. |
| `Skeleton` | [src/ui/Skeleton.tsx](src/ui/Skeleton.tsx) | A decorative loading placeholder block for route loading states and the extension dashboard. |
| `SortingSettings` | [web/components/sorting-settings.tsx](web/components/sorting-settings.tsx) | The Settings sections. Build a new one from `.setting`. |
| `StartGuide` | [web/components/start-guide.tsx](web/components/start-guide.tsx) | The empty Home and board next steps: add a job, connect the extension or import. |
| `StatusPicker` | [web/components/job-status.tsx](web/components/job-status.tsx) | Changing a job's status, on the job page. The likely next statuses carry a border; the others keep their place without one. |
| `SyncPill` | [src/ui/SyncPill.tsx](src/ui/SyncPill.tsx) | The extension's connection pill in the popup and side panel menu, the problem line outside it and the dashboard sidebar: a dot and a word for the sync state. |
| `SystemHealthCard` | [web/components/system-health.tsx](web/components/system-health.tsx) | The Settings sections. Build a new one from `.setting`. |
| `TodaySchedule` | [web/components/today-schedule.tsx](web/components/today-schedule.tsx) | Home's Due soon: interview offers left from confirmed replies, then overdue, today's and the next week's dates. |
| `Trash` | [web/components/trash.tsx](web/components/trash.tsx) | Deleted jobs with restore, delete forever and empty Trash. |
| `UnlessKept` | [web/components/home-kept.tsx](web/components/home-kept.tsx) | Shows its children only while no row was handled on this visit. |
| `UpdateCheck` | [web/components/update-check.tsx](web/components/update-check.tsx) | The running version, and a check for a newer one when the owner asks. |
| `WaitingJobs` | [web/components/waiting-jobs.tsx](web/components/waiting-jobs.tsx) | Home's Waiting to hear: search, sort, wait bars, follow-up in place, and closing jobs that probably got no answer. |
| `WeeklyActivity` | [web/components/AnalyticsCharts.tsx](web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `WeeklyChart` | [web/components/AnalyticsCharts.tsx](web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |

#### Token exceptions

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
