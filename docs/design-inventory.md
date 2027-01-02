# Design inventory

The shared classes and components of izipply. [DESIGN.md](../DESIGN.md) holds the rules they follow.

Reuse before you build. Search this file for the element you need (`grep -i 'dialog' docs/design-inventory.md`) instead of reading it whole. If what you need is in these tables, use it. If it is nearly right, extend it and keep its other uses working. Add a new shared component or class here in the same PR.
[tests/design-inventory.test.ts](../tests/design-inventory.test.ts) fails when a component exported from `src/ui/` or `web/components/` is missing from the component table, or a class listed here no longer exists in the stylesheet named beside it. [stylelint.config.mjs](../stylelint.config.mjs) holds the token rules for CSS, and `jobfill/no-literal-colour-in-style` the one for inline styles. [tests/shared-components.test.ts](../tests/shared-components.test.ts) guards the shared component stylesheets: top-level definitions of a shared class (including variants, states and media blocks) live only in that primitive's `src/ui/*.css`; contextual overrides (`.drawer .btn`) are allowed. It also checks `:is()`/`:where()` arguments, `:global()` in CSS modules and native nesting.

## Classes

Plain classes in the shared stylesheets. The primitives both apps render live in one stylesheet each under `src/ui/` and are imported by both apps; `web/app/globals.css` serves the web app's own classes, and `src/ui/base.css` plus the entrypoints' own stylesheets serve the extension. Where both sides still have a class of one name, they are two implementations of one design (see Not canonized in [DESIGN.md](../DESIGN.md#not-canonized)).

| Primitive | Classes | Defined in | Use for |
| --- | --- | --- | --- |
| Accent picker | `.accent-choice` | [src/ui/accent-picker.css](../src/ui/accent-picker.css) | The theme radio group. |
| Accent picker | `.accent-swatch` | [src/ui/accent-picker.css](../src/ui/accent-picker.css) | The theme radio group. |
| Accent picker | `.accents` | [src/ui/accent-picker.css](../src/ui/accent-picker.css) | The theme radio group. |
| Account row | `.account` | [web/app/globals.css](../web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-avatar` | [web/app/globals.css](../web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-menu` | [web/app/globals.css](../web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-menu-head` | [web/app/globals.css](../web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Account row | `.account-trigger` | [web/app/globals.css](../web/app/globals.css) | The web sidebar's signed-in owner row and its menu. |
| Answer list | `.answer` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Answer list | `.answer-foot` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Answer list | `.answers` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | Saved answers and the Profile page’s work history cards. |
| Count and badge | `.badge` | [web/app/globals.css](../web/app/globals.css), [src/ui/sidebar.css](../src/ui/sidebar.css) | A number in a 5px chip; the badge is the orange "needs you" one used by both sidebars, never for inventory counts. |
| Board | `.board` | [web/app/globals.css](../web/app/globals.css) | The five-column board and its column heads. |
| Brand lockup | `.brand-lockup` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Brand lockup | `.brand-lockup-mark` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Button | `.btn` | [src/ui/btn.css](../src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Selection | `.bulk-actions` | [src/ui/bulk.css](../src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-bar` | [src/ui/bulk.css](../src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-count` | [src/ui/bulk.css](../src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Selection | `.bulk-note` | [src/ui/bulk.css](../src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Card | `.card` | [web/app/globals.css](../web/app/globals.css) | A board card: company over role, status and date in the foot. |
| Card | `.card-foot` | [web/app/globals.css](../web/app/globals.css) | A board card: company over role, status and date in the foot. |
| Job metadata | `.card-meta` | [web/app/globals.css](../web/app/globals.css) | Place, work arrangement, salary and tags on board cards, sharing lines. |
| Job metadata | `.card-star` | [web/app/globals.css](../web/app/globals.css) | The favourite star on board cards and list rows. |
| Job metadata | `.card-tag` | [web/app/globals.css](../web/app/globals.css) | One free-form tag in a board card's facts, marked with #. |
| Fold | `.col-fold` | [web/app/bulk.css](../web/app/bulk.css) | A section or board column that folds away. |
| Board | `.column-empty` | [web/app/globals.css](../web/app/globals.css) | The five-column board and its column heads. |
| Board | `.column-head` | [web/app/globals.css](../web/app/globals.css) | The five-column board and its column heads. |
| Board | `.column-note` | [web/app/globals.css](../web/app/globals.css) | The five-column board and its column heads. |
| Count and badge | `.count` | [web/app/globals.css](../web/app/globals.css), [src/ui/sidebar.css](../src/ui/sidebar.css) | A number in a 5px chip; the badge is the orange "needs you" one used by both sidebars, never for inventory counts. |
| Page header | `.crumb` | [web/app/globals.css](../web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Button | `.danger` | [src/ui/btn.css](../src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Dot | `.dot` | [src/ui/base.css](../src/ui/base.css) | A status dot beside a label where a chip would repeat the layout. |
| Drawer | `.drawer` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-foot` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-head` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Drawer | `.drawer-tabs` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Empty state | `.empty` | [src/ui/empty.css](../src/ui/empty.css) | A dashed block that says what is missing and the next action. |
| Evidence | `.evidence` | [web/app/globals.css](../web/app/globals.css) | The lines of an email that justify a suggestion. |
| Evidence | `.evidence-item` | [web/app/globals.css](../web/app/globals.css) | The lines of an email that justify a suggestion. |
| Evidence | `.evidence-mark` | [web/app/globals.css](../web/app/globals.css) | The lines of an email that justify a suggestion. |
| Extension connection | `.ext-conn` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-dot` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-label` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-link` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-conn-state` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Extension connection | `.ext-link` | [web/app/globals.css](../web/app/globals.css) | The web app's "Browser extension" row and its inline connect links. |
| Field | `.field` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | A label over an input, with its hint and error. |
| Shared next step | `.fix-form` | [src/ui/next-step.css](../src/ui/next-step.css) | The inline Company and Role form shared by Fix details and a flagged Sent today row. |
| Fold | `.fold` | [web/app/bulk.css](../web/app/bulk.css) | A section or board column that folds away. |
| Found card | `.found-actions` | [web/app/globals.css](../web/app/globals.css) | A job found in mail that is not on the board yet. |
| Found card | `.found-body` | [web/app/globals.css](../web/app/globals.css) | A job found in mail that is not on the board yet. |
| Found card | `.found-card` | [web/app/globals.css](../web/app/globals.css) | A job found in mail that is not on the board yet. |
| Getting started | `.getting-started` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-count` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-head` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-mark` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-progress` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-step` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Getting started | `.getting-started-steps` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run checklist and its progress. |
| Field | `.hint` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | A label over an input, with its hint and error. |
| Job basics | `.job-basics` | [web/app/globals.css](../web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job basics | `.job-basics-meta` | [web/app/globals.css](../web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job basics | `.job-basics-name` | [web/app/globals.css](../web/app/globals.css) | The one-line job summary (`JobBasics`), shared by list rows and Trash. |
| Job metadata | `.job-flag` | [web/app/globals.css](../web/app/globals.css) | Favourite and job metadata on the job page header. |
| Job metadata | `.job-meta` | [web/app/globals.css](../web/app/globals.css) | Optional salary, work arrangement, tags and favourite on the job page. |
| Job metadata | `.job-tag` | [web/app/globals.css](../web/app/globals.css) | Free-form tags on the job page header. |
| List | `.list` | [web/app/globals.css](../web/app/globals.css) | Rows in one raised container, divided by hairlines. |
| List toolbar | `.list-chips` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-count` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-filter-panel` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List | `.list-more` | [web/app/globals.css](../web/app/globals.css) | Rows in one raised container, divided by hairlines. |
| List toolbar | `.list-search` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-toolbar` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| List toolbar | `.list-tools` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| Brand lockup | `.mark` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | The Nest mark and wordmark sizing and accent tint. |
| Navigation | `.nav-group` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.nav-label` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.nav-progress` | [web/app/globals.css](../web/app/globals.css) | The quiet top bar shown while a web route transition is pending. |
| Reply marker | `.new-reply` | [web/app/globals.css](../web/app/globals.css) | The indicator for a reply found since the owner last opened the job, on board cards and list rows. |
| Shared next step | `.next-alert` | [src/ui/next-step.css](../src/ui/next-step.css) | The one problem line outside the menu: a sync failure or highlighter mismatch. |
| Shared next step | `.next-back` | [src/ui/next-step.css](../src/ui/next-step.css) | The quiet Back to list button beside the status of a job opened from the side panel's list. |
| Shared next step | `.next-bar` | [src/ui/next-step.css](../src/ui/next-step.css) | One line in the header in place of the headline, while the side panel is lined up with a page. |
| Shared next step | `.next-icon-btn` | [src/ui/next-step.css](../src/ui/next-step.css) | The header's Open in side panel and menu icon buttons. |
| Shared next step | `.next-job` | [src/ui/next-step.css](../src/ui/next-step.css) | The company and place of the job on the page, under its title. |
| Shared next step | `.next-menu` | [src/ui/next-step.css](../src/ui/next-step.css) | The corner menu holding switches, field actions, links, sync state and the goal line. |
| Shared next step | `.next-primary` | [src/ui/next-step.css](../src/ui/next-step.css) | The one main button of the next-step view, filled or quiet. |
| Shared next step | `.next-role` | [src/ui/next-step.css](../src/ui/next-step.css) | The job's title above a form's field count. |
| Shared next step | `.next-say` | [src/ui/next-step.css](../src/ui/next-step.css) | The next-step headline, one per popup or side panel: a job's title at 24px, a field count or plain sentence otherwise. |
| Shared next step | `.next-status` | [src/ui/next-step.css](../src/ui/next-step.css) | The dot and dated status line above a job's title, coloured by `data-tone`. |
| Shared next step | `.next-step` | [src/ui/next-step.css](../src/ui/next-step.css) | The next-step view shared by the popup and the side panel. |
| Shared next step | `.next-switch` | [src/ui/next-step.css](../src/ui/next-step.css) | The switches inside the corner menu. |
| Shared next step | `.next-top` | [src/ui/next-step.css](../src/ui/next-step.css) | The row that holds the status line and Back to list. |
| Notice | `.notice` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | An orange "needs you" bar in the extension dashboard. |
| Page header | `.page-head` | [web/app/globals.css](../web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Pairing state | `.pair-progress` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-progress-note` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-progress-title` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success-note` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Pairing state | `.pair-success-title` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Panel | `.panel` | [web/app/globals.css](../web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Panel | `.panel-foot` | [web/app/globals.css](../web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Panel | `.panel-title` | [web/app/globals.css](../web/app/globals.css) | A raised 14px block, with a footer for actions. |
| Selection | `.pick-hit` | [src/ui/bulk.css](../src/ui/bulk.css) | The pick box's hit area and the floating selection bar. |
| Button | `.primary` | [src/ui/btn.css](../src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Field | `.problem` | [web/app/globals.css](../web/app/globals.css), [src/ui/base.css](../src/ui/base.css) | A label over an input, with its hint and error. |
| Button | `.quiet` | [src/ui/btn.css](../src/ui/btn.css) | Every action, 36px high with the ghost-style danger variant. One `.primary` per view. |
| Drawer | `.scrim` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's side dialog over a scrim. |
| Dashboard section | `.section-grid` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The responsive card layout inside a dashboard section group. |
| Dashboard section | `.section-group` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | A titled group of related extension dashboard panels with a description. |
| List toolbar | `.segmented` | [src/ui/list-tools.css](../src/ui/list-tools.css) | Search, filter and sort over a list, and the Board / List toggle, in both apps. |
| Side panel | `.sent-flag` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The Check name action on a flagged Sent today row. |
| Side panel | `.sent-today` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The Sent today list of the day's applications. |
| Setting | `.setting` | [src/ui/setting.css](../src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Setting | `.setting-body` | [src/ui/setting.css](../src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Setting | `.setting-foot` | [src/ui/setting.css](../src/ui/setting.css) | One setting: body over a faintly lighter footer. |
| Side panel | `.side-about` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The line pinned to the bottom of the side panel: version, sync state and an update notice. |
| Side panel | `.side-filter` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The All, New and Known switch above the side panel's list, with their counts. |
| Side panel | `.side-fit` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The closed Resume fit section under the fields of a posting. |
| Side panel | `.side-fold` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The closed Ready and Already filled field sections. |
| Side panel | `.side-head` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The side panel's section headings and their counts. |
| Side panel | `.side-job` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | One job on a results page, a row between hairlines. `data-tone` names its status and colours the icon and status line. |
| Side panel | `.side-job-board` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | Opens a lined-up job in the web app. |
| Side panel | `.side-job-company` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The company of a listed job, beside its status line. |
| Side panel | `.side-job-label` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | A listed job's status and how long ago, such as Applied 6 days ago. Screen readers get the full history. |
| Side panel | `.side-job-meta` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The line above a listed job's title: icon and status, then company. |
| Side panel | `.side-job-open` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The whole row of a listed job, opening it in its place. |
| Side panel | `.side-job-title` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The title of a job in the On this page list. |
| Side panel | `.side-jobs` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The jobs of a LinkedIn results page: the count, the strip, the filter and the list. |
| Side panel | `.side-jobs-list` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The rows of the On this page section. |
| Side panel | `.side-jobs-top` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The strip and filter, which stay at the top while the list scrolls. |
| Side panel | `.side-line` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | One job lined up with its card in the page; `data-tone` as on `.side-job`, `data-possible` for a match by name. |
| Side panel | `.side-line-open` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The whole band of a lined-up job, opening it in the panel. |
| Side panel | `.side-line-part` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | One line of what the owner knows about a lined-up job. |
| Side panel | `.side-line-up` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The region that draws the jobs level with the page's cards. |
| Side panel | `.side-line-up-hint` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | How to move Chrome's side panel to the left. |
| Side panel | `.side-new` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The New waiting-mail section in the side panel. |
| Side panel | `.side-open` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The opened job inside the list, on the raised ground, holding the next step for it. |
| Side panel | `.side-strip` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | A results page at a glance: one bar per job in page order, tall in the accent when it is new, short in its status colour when not. The open job's bar is underlined. |
| Navigation | `.sidebar` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-bottom` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-head` | [web/app/globals.css](../web/app/globals.css) | The brand and the fold button at the top of the web sidebar. |
| Navigation | `.sidebar-toggle` | [web/app/globals.css](../web/app/globals.css) | Folds the web sidebar to icons and back. |
| Navigation | `.sidebar-tool` | [web/app/globals.css](../web/app/globals.css) | An action in the web sidebar that works from any page; an icon in the rail and the phone brand bar. |
| Navigation | `.sidebar-tool-state` | [web/app/globals.css](../web/app/globals.css) | The quiet state at the end of a sidebar tool. |
| Navigation | `.sidebar-trash` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Navigation | `.sidebar-update` | [web/app/globals.css](../web/app/globals.css) | The update check, which phones leave out. |
| Side panel | `.sidepanel` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The Chrome side panel's one-scroll next step, grouped fields and today's jobs. |
| Side panel | `.sidepanel-fields` | [src/entrypoints/sidepanel/sidepanel.css](../src/entrypoints/sidepanel/sidepanel.css) | The Chrome side panel's one-scroll next step, grouped fields and today's jobs. |
| Skeleton | `.skeleton` | [src/ui/skeleton.css](../src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-card` | [src/ui/skeleton.css](../src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-row` | [src/ui/skeleton.css](../src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skeleton | `.skeleton-stack` | [src/ui/skeleton.css](../src/ui/skeleton.css) | Loading placeholders in route `loading.tsx` files and the extension dashboard. |
| Skip link | `.skip-link` | [web/app/globals.css](../web/app/globals.css) | The first stop for the keyboard in the web app: past the sidebar to the page. |
| Pairing state | `.spinner` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Job metadata | `.stage-span-count` | [web/app/globals.css](../web/app/globals.css) | The change count beside a stage average on the job timeline. |
| Navigation | `.stage-tabs` | [src/ui/sidebar.css](../src/ui/sidebar.css), [web/app/globals.css](../web/app/globals.css) | The sidebar, its groups, the phone stage tabs, and the web sidebar's bottom Trash link. |
| Job metadata | `.stage-time` | [web/app/globals.css](../web/app/globals.css) | Time spent in a stage on the job timeline. |
| Job metadata | `.stage-times` | [web/app/globals.css](../web/app/globals.css) | The time-in-stage block under the job timeline. |
| Web onboarding | `.start-action` | [web/app/globals.css](../web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Web onboarding | `.start-actions` | [web/app/globals.css](../web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Web onboarding | `.start-guide` | [web/app/globals.css](../web/app/globals.css) | The empty Home and board guide with add, connect and import actions. |
| Stat strip | `.stat` | [src/ui/stat.css](../src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Stat strip | `.stat-link` | [src/ui/stat.css](../src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Stat strip | `.stats` | [src/ui/stat.css](../src/ui/stat.css) | The Analytics values and the extension dashboard's summary. |
| Status chip | `.status` | [src/ui/status-chip.css](../src/ui/status-chip.css) | A status as dot and label. Set `--s` to `var(--s-<status>)`. |
| Status select | `.status-select` | [src/ui/status-select.css](../src/ui/status-select.css) | Changing a status in place, on a card or row. |
| Pairing state | `.success-badge` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's connecting-in-progress row and connected confirmation. |
| Sync pill | `.sync-pill` | [src/ui/sync-pill.css](../src/ui/sync-pill.css) | The extension's connection state pill. Set `data-state`; off is hollow. |
| Timeline | `.timeline` | [web/app/globals.css](../web/app/globals.css) | A job's history. |
| Toast | `.toast` | [web/app/globals.css](../web/app/globals.css), [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | What just happened, with Undo. Raised by `useNotice`. |
| Toast | `.toast-area` | [web/app/globals.css](../web/app/globals.css), [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | What just happened, with Undo. Raised by `useNotice`. |
| Page header | `.topbar` | [web/app/globals.css](../web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Page header | `.topbar-actions` | [web/app/globals.css](../web/app/globals.css) | The title and its meta on one line, or the sticky breadcrumb bar. |
| Résumé outcomes | `.variant-meter` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Résumé outcomes | `.variant-stats` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Résumé outcomes | `.variant-stats-section` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's résumé outcome bars on Jobs. |
| Welcome | `.welcome-benefits` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run choice cards for local or connected use. |
| Welcome | `.welcome-choices` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | The extension's first-run choice cards for local or connected use. |
| Welcome | `.welcome-reads` | [src/entrypoints/dashboard/dashboard.css](../src/entrypoints/dashboard/dashboard.css) | What izipply reads and saves, as terms and sentences above the choice cards. |

Dialogs on third-party pages are not classes: the in-page field panel is `src/content/panel-css.ts` and the upload dialog `src/content/upload-confirm.ts`, both inside a shadow root.

## Components

React components exported from the shared folders: `src/ui/` (both apps) and `web/components/` (the web app). `use*` hooks, types and a page's own `page.tsx` are not listed.

| Component | File | Use for |
| --- | --- | --- |
| `AccentCache` | [web/components/accent-cache.tsx](../web/components/accent-cache.tsx) | Keeps this browser's copy of the owner's accent for the sign-in page. Renders nothing. |
| `AccentPicker` | [src/ui/AccentPicker.tsx](../src/ui/AccentPicker.tsx) | The theme choice, in both apps' Settings. |
| `AccountMenu` | [web/components/account-menu.tsx](../web/components/account-menu.tsx) | The signed-in owner's picture, name and email at the bottom of the sidebar (avatar only in the phone brand bar), with Settings, Trash on phones and Sign out. |
| `AddedForYou` | [web/components/added-for-you.tsx](../web/components/added-for-you.tsx) | Home's list of what an agent added without a click, until the owner has seen it. |
| `AgentTrust` | [web/components/agent-trust.tsx](../web/components/agent-trust.tsx) | Settings' choice, per MCP client, of whether sent applications wait for the owner. |
| `AnswerRow` | [web/components/answer-row.tsx](../web/components/answer-row.tsx) | One Home row about an answer: who, the trail, what it says or what comes next, and the action. |
| `AnswerTrail` | [web/components/answer-trail.tsx](../web/components/answer-trail.tsx) | Applied, the days it took, and the answer, as dot, line, dot. Hollow until the owner confirms. |
| `AppearanceSettings` | [web/components/appearance-settings.tsx](../web/components/appearance-settings.tsx) | The Settings sections. Build a new one from `.setting`. |
| `Board` | [web/components/board.tsx](../web/components/board.tsx) | The Jobs board. |
| `BrowserConnected` | [web/components/extension-link.tsx](../web/components/extension-link.tsx) | A passing mention of the extension: links to connect while none has synced, plain text afterwards. `BrowserConnected` provides that state. |
| `Button` | [web/components/ui/button.tsx](../web/components/ui/button.tsx) | The shadcn button on migrated surfaces, with the variants from Buttons below (default, primary, quiet, danger). `size="sm"` is the 26px action repeated on every card or row. Pass `asChild` to render a link. |
| `Calendar` | [web/components/calendar.tsx](../web/components/calendar.tsx) | The Calendar page: month, week and list views over derived history, scheduled items and the owner's own entries, with filters and entry dialogs. |
| `CalendarSubscription` | [web/components/calendar-subscription.tsx](../web/components/calendar-subscription.tsx) | The Settings sections. Build a new one from `.setting`. |
| `Card` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | A panel on migrated surfaces: 14px radius, raised ground, hairline. Compose it from the parts below. |
| `CardAction` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | The tools at the right of a card header, such as a count or a button. |
| `CardContent` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | The card body. Lists inside run edge to edge. |
| `CardDescription` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | The muted line under a card title, such as a hint. |
| `CardFooter` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | The card's closing row, for a decision or a link. |
| `CardHeader` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | The top row of a card: title and description on the left, `CardAction` on the right. |
| `CardTitle` | [web/components/ui/card.tsx](../web/components/ui/card.tsx) | A card's heading, in the Title style. |
| `ChartTypePicker` | [web/components/AnalyticsCharts.tsx](../web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `CheckEmail` | [web/components/check-email.tsx](../web/components/check-email.tsx) | Asks for a Gmail check from any page and says how it ended; becomes Connect or Reconnect email when that is what is needed. |
| `ConnectBrowser` | [web/components/connect-browser.tsx](../web/components/connect-browser.tsx) | Creating a one-time pairing code and showing the server address and code until a browser connects. |
| `ConsentGate` | [src/ui/ConsentGate.tsx](../src/ui/ConsentGate.tsx) | Around the popup and the side panel: until the owner agrees on the welcome page it shows one headline and a button that opens it, and mounts nothing else. |
| `CreateDeviceToken` | [web/components/create-device-token.tsx](../web/components/create-device-token.tsx) | The Settings sections. Build a new one from `.setting`. |
| `CsvImport` | [web/components/csv-import.tsx](../web/components/csv-import.tsx) | Importing a spreadsheet in Settings: column mapping, dry run and confirmed write. |
| `DeleteJob` | [web/components/job-status.tsx](../web/components/job-status.tsx) | Changing a job's status and deleting a job, on the job page. |
| `DemoLinkGuard` | [web/components/demo-link-guard.tsx](../web/components/demo-link-guard.tsx) | Keeping demo and landing mini-demo visitors in place: prevents external http(s) links and shows a small redirect pill with the domain. |
| `DesktopNotifications` | [web/components/desktop-notifications.tsx](../web/components/desktop-notifications.tsx) | The Settings sections. Build a new one from `.setting`. |
| `Dialog` | [web/components/ui/dialog.tsx](../web/components/ui/dialog.tsx) | A modal over the page: title, one hint, content and a foot of buttons that stays in reach while a long list scrolls. |
| `EffortsReport` | [web/components/efforts-report.tsx](../web/components/efforts-report.tsx) | Proof of efforts: month or date-range report, own entry add/edit/delete dialogs, A4 print sheet and CSV download. |
| `ExpandEmails` | [web/components/expand-emails.tsx](../web/components/expand-emails.tsx) | Opening every email in a job's history at once. |
| `ExtensionConnection` | [web/components/extension-connection.tsx](../web/components/extension-connection.tsx) | The web app's row saying when a browser last synced, or how to connect one. |
| `ExtensionLink` | [web/components/extension-link.tsx](../web/components/extension-link.tsx) | A passing mention of the extension: links to connect while none has synced, plain text afterwards. `BrowserConnected` provides that state. |
| `FixDetailsForm` | [src/ui/NextStepView.tsx](../src/ui/NextStepView.tsx) | The small inline Company and Role editor used by Fix details and a Check name row. |
| `FollowUpMessage` | [web/components/follow-up-message.tsx](../web/components/follow-up-message.tsx) | The saved follow-up message filled in for one job, to edit and copy; on a job page and Home's waiting rows. |
| `FollowUpTemplatesForm` | [web/components/follow-up-templates.tsx](../web/components/follow-up-templates.tsx) | The Settings sections. Build a new one from `.setting`. |
| `FoundActions` | [web/components/job-list.tsx](../web/components/job-list.tsx) | Ignore, Add or Name it for a rejection found in the mail, as small buttons on board cards and list rows. |
| `FoundApplications` | [web/components/found-applications.tsx](../web/components/found-applications.tsx) | Home's Found in your email: past applications found in mail, added or ignored by the owner. |
| `FoundEvidence` | [web/components/found-applications.tsx](../web/components/found-applications.tsx) | The emails behind a found application or an agent's suggestion, loaded when opened. |
| `FoundList` | [web/components/job-list.tsx](../web/components/job-list.tsx) | The dense list view of jobs and of found applications, with selection, search highlight and in-place status. |
| `GmailHealthRow` | [web/components/gmail-health.tsx](../web/components/gmail-health.tsx) | Home's Gmail section, shown only while mail is not being read, with the reconnect path. |
| `GmailPrompt` | [web/components/gmail-prompt.tsx](../web/components/gmail-prompt.tsx) | The prompt to connect Gmail where replies would otherwise be missing. |
| `Highlight` | [src/ui/ListControls.tsx](../src/ui/ListControls.tsx) | Search, filter and sort for a list, and the match highlight inside it. |
| `HomeCustomize` | [web/components/home-customize.tsx](../web/components/home-customize.tsx) | Home's Customize button and dialog: the order of the sections and which of them show. |
| `HomeKept` | [web/components/home-kept.tsx](../web/components/home-kept.tsx) | Around Home: remembers the rows handled on this visit so they stay in place, and which jobs other lists leave out. |
| `HomeOpener` | [web/components/home-list.tsx](../web/components/home-list.tsx) | The quiet button with a chevron that opens a Home row in place. |
| `HomeRow` | [web/components/home-list.tsx](../web/components/home-list.tsx) | One Home row: who, what and act in three left-aligned columns, with room for a note and an opened panel. |
| `HomeRows` | [web/components/home-rows.tsx](../web/components/home-rows.tsx) | The rows of one Home section. Gives keyboard focus to the next row when the one acted on leaves. |
| `HomeSection` | [web/components/home-list.tsx](../web/components/home-list.tsx) | A Home section with its heading, count and one tool; raised when it holds decisions. |
| `HomeWhen` | [web/components/home-list.tsx](../web/components/home-list.tsx) | The date on a Home row, marked New when the mail arrived since the last visit. |
| `HydrationMark` | [web/components/hydration-mark.tsx](../web/components/hydration-mark.tsx) | Marks the document hydrated for browser tests so actions wait for React. Renders nothing. |
| `Icon` | [src/ui/icons.tsx](../src/ui/icons.tsx) | Lucide's shapes as single paths, for the extension and shared components (`currentColor`), including `grip` (six dots) for drag handles. Add an icon with `scripts/lucide-icon-paths.mjs`; never inline an `<svg>`. |
| `ImportBackup` | [web/components/import-backup.tsx](../web/components/import-backup.tsx) | The Settings sections. Build a new one from `.setting`. |
| `InConversation` | [web/components/conversations.tsx](../web/components/conversations.tsx) | Home's In conversation: interviewing and offer jobs with their trail and next step. |
| `InstallPhone` | [web/components/install-phone.tsx](../web/components/install-phone.tsx) | The Settings sections. Build a new one from `.setting`. |
| `InterviewInvite` | [web/components/interview-invite.tsx](../web/components/interview-invite.tsx) | One email's interview invitation line: the invited day, time and sender, with Add to calendar / Update the time / Remove from calendar and Dismiss, on Home's reply rows, job timeline entries and Calendar details. |
| `InterviewPrep` | [web/components/interview-prep.tsx](../web/components/interview-prep.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobAtsFit` | [web/components/job-ats-fit.tsx](../web/components/job-ats-fit.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobBasics` | [web/components/job-basics.tsx](../web/components/job-basics.tsx) | One line of company, role, status, applied and reply facts for a job or found application. |
| `JobCompany` | [web/components/job-company.tsx](../web/components/job-company.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobForm` | [web/components/job-form.tsx](../web/components/job-form.tsx) | Adding and editing a job. |
| `JobList` | [web/components/job-list.tsx](../web/components/job-list.tsx) | The dense list view of jobs and of found applications, with selection, search highlight and in-place status. |
| `JobPanel` | [web/components/job-panel.tsx](../web/components/job-panel.tsx) | A collapsible job page section: its heading is the toggle, and the open state is remembered per browser. |
| `JobReferencePanel` | [web/components/job-reference.tsx](../web/components/job-reference.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobRequirements` | [web/components/job-requirements.tsx](../web/components/job-requirements.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobSchedule` | [web/components/job-schedule.tsx](../web/components/job-schedule.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `JobTabs` | [web/components/job-tabs.tsx](../web/components/job-tabs.tsx) | Link tabs for the job page's Timeline, Details, Posting & fit and Interview prep panels; old section anchors open their tab. |
| `JobTimeline` | [web/components/job-timeline.tsx](../web/components/job-timeline.tsx) | The job page's panels. Each has one place; reuse their parts rather than copying them. |
| `LatestAnswers` | [web/components/home-side.tsx](../web/components/home-side.tsx) | The latest rejections on Home, each with how long it took. |
| `LayoutToggle` | [web/components/layout-toggle.tsx](../web/components/layout-toggle.tsx) | The Board / List segmented control for the jobs lists. |
| `LazyBoundary` | [src/ui/LazyBoundary.tsx](../src/ui/LazyBoundary.tsx) | Error boundary and Suspense for lazy extension views: an update notice with Reload, plus Close in drawer contexts. |
| `LinedUpJobs` | [src/entrypoints/sidepanel/LinedUpJobs.tsx](../src/entrypoints/sidepanel/LinedUpJobs.tsx) | What the owner knows about each job, drawn in the side panel level with its card in the page. |
| `ListControls` | [src/ui/ListControls.tsx](../src/ui/ListControls.tsx) | Search, filter and sort for a list, and the match highlight inside it. |
| `LiveRefresh` | [web/components/live-refresh.tsx](../web/components/live-refresh.tsx) | Refreshes the page when mail is filed. Renders nothing. |
| `Lockup` | [src/ui/brand.tsx](../src/ui/brand.tsx) | The Nest mark and the drawn mark-plus-wordmark lockup. Both are `currentColor`, the mark takes the accent on app surfaces. |
| `Mark` | [src/ui/brand.tsx](../src/ui/brand.tsx) | The Nest mark and the drawn mark-plus-wordmark lockup. Both are `currentColor`, the mark takes the accent on app surfaces. |
| `MarkViewed` | [web/components/mark-viewed.tsx](../web/components/mark-viewed.tsx) | Records the replies on a job page as seen once they are on screen. Renders nothing. |
| `McpProposals` | [web/components/mcp-proposals.tsx](../web/components/mcp-proposals.tsx) | The Settings sections. Build a new one from `.setting`. |
| `MessageCard` | [web/components/message-card.tsx](../web/components/message-card.tsx) | Sign-in and "not found": a centred Card with the brand lockup, a heading, a line and full-width actions. |
| `Nav` | [web/components/nav.tsx](../web/components/nav.tsx) | The sidebar, its bottom Trash link and the phone tab bar. |
| `NewMail` | [web/components/whats-new.tsx](../web/components/whats-new.tsx) | Knows which mail arrived since the last visit, so each Home row can mark itself. |
| `NextStepView` | [src/ui/NextStepView.tsx](../src/ui/NextStepView.tsx) | The one next-step view shared by the popup and the side panel: header, corner menu, problem line, headline, main action and quiet alternatives. |
| `NotFoundCard` | [web/components/not-found-card.tsx](../web/components/not-found-card.tsx) | The "not found" message. |
| `NoticeProvider` | [web/components/notice.tsx](../web/components/notice.tsx) | The one toast, with Undo or a failure that stays up. Read it with `useNotice`. |
| `OutcomeBreakdown` | [web/components/AnalyticsCharts.tsx](../web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `PageHeadSkeleton` | [web/components/page-head-skeleton.tsx](../web/components/page-head-skeleton.tsx) | The page header's loading placeholder, on the header's own classes so nothing moves when the page arrives. |
| `PageHydration` | [web/components/hydration-mark.tsx](../web/components/hydration-mark.tsx) | Marks one page's own client tree hydrated so the shell's HydrationMark waits for the streamed page too. Renders nothing visible. |
| `PickBox` | [src/ui/Bulk.tsx](../src/ui/Bulk.tsx) | The pick checkbox and the floating selection bar. `web/components/bulk.tsx` re-exports both. |
| `ProlifeImport` | [web/components/prolife-import.tsx](../web/components/prolife-import.tsx) | One ProLife batch beside the board: add, link, mark as applied or dismiss each application. |
| `RangePicker` | [web/components/range-picker.tsx](../web/components/range-picker.tsx) | Analytics: the four ranges and Custom, which opens the two dates in the same row and names the range when closed. |
| `ReplyList` | [web/components/reply-list.tsx](../web/components/reply-list.tsx) | Home's Answers to confirm: one press per answer, handled rows kept in place with Undo. |
| `RouteChange` | [web/components/route-change.tsx](../web/components/route-change.tsx) | On a page change inside the web app: drops the last page's toast and gives a lost keyboard focus to the page. |
| `ScheduleForm` | [web/components/job-schedule.tsx](../web/components/job-schedule.tsx) | The schedule's add and edit form, shared by a job page and a follow-up on Home. |
| `ScoutFrame` | [web/components/scout-frame.tsx](../web/components/scout-frame.tsx) | The Scout page: the owner’s Scout website in a frame, or what to check when it doesn’t answer. |
| `SectionCard` | [web/components/section-card.tsx](../web/components/section-card.tsx) | A page section as a Card: heading and description above a divider, body below, an optional action at the right; never clips menus. |
| `SectionGroup` | [src/entrypoints/dashboard/SectionGroup.tsx](../src/entrypoints/dashboard/SectionGroup.tsx) | A titled extension dashboard group with a description and optional responsive card grid. |
| `SelectionBar` | [src/ui/Bulk.tsx](../src/ui/Bulk.tsx) | The pick checkbox and the floating selection bar. `web/components/bulk.tsx` re-exports both. |
| `SentChart` | [web/components/home-side.tsx](../web/components/home-side.tsx) | Applications sent per day over the last 14 days, as small columns. |
| `ServerUpdate` | [web/components/server-update.tsx](../web/components/server-update.tsx) | Settings → System update card that triggers and tracks host-side self-updates. |
| `SettingsTabs` | [web/components/settings-tabs.tsx](../web/components/settings-tabs.tsx) | The link tabs that group the Settings sections; old section anchors open their tab. |
| `ShowMore` | [web/components/list-expansion.tsx](../web/components/list-expansion.tsx) | The "show more" button under a list cut at eight rows. |
| `SidePanelJobs` | [src/entrypoints/sidepanel/SidePanelJobs.tsx](../src/entrypoints/sidepanel/SidePanelJobs.tsx) | The side panel's list of every job on a LinkedIn results page, with what the owner knows about each. |
| `Skeleton` | [src/ui/Skeleton.tsx](../src/ui/Skeleton.tsx) | A decorative loading placeholder block for route loading states and the extension dashboard. |
| `SortingSettings` | [web/components/sorting-settings.tsx](../web/components/sorting-settings.tsx) | The Settings sections. Build a new one from `.setting`. |
| `StartGuide` | [web/components/start-guide.tsx](../web/components/start-guide.tsx) | The empty Home and board next steps: add a job, connect the extension or import. |
| `StatusPicker` | [web/components/job-status.tsx](../web/components/job-status.tsx) | Changing a job's status, on the job page. The likely next statuses carry a border; the others keep their place without one. |
| `SyncPill` | [src/ui/SyncPill.tsx](../src/ui/SyncPill.tsx) | The extension's connection pill in the popup and side panel menu, the problem line outside it and the dashboard sidebar: a dot and a word for the sync state. |
| `SystemHealthCard` | [web/components/system-health.tsx](../web/components/system-health.tsx) | The Settings sections. Build a new one from `.setting`. |
| `TodaySchedule` | [web/components/today-schedule.tsx](../web/components/today-schedule.tsx) | Home's Due soon: interview offers left from confirmed replies, then overdue, today's and the next week's dates. |
| `Trash` | [web/components/trash.tsx](../web/components/trash.tsx) | Deleted jobs with restore, delete forever and empty Trash. |
| `UnlessKept` | [web/components/home-kept.tsx](../web/components/home-kept.tsx) | Shows its children only while no row was handled on this visit. |
| `UpdateCheck` | [web/components/update-check.tsx](../web/components/update-check.tsx) | The running version, and a check for a newer one when the owner asks. |
| `WaitingJobs` | [web/components/waiting-jobs.tsx](../web/components/waiting-jobs.tsx) | Home's Waiting to hear: search, sort, wait bars, follow-up in place, and closing jobs that probably got no answer. |
| `WeeklyActivity` | [web/components/AnalyticsCharts.tsx](../web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
| `WeeklyChart` | [web/components/AnalyticsCharts.tsx](../web/components/AnalyticsCharts.tsx) | Analytics: the weekly chart type picker, weekly activity with its key or table, the bars/lines/areas chart, and Where they stand now as a bar or donut. |
