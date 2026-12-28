import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { captureAnswers, describePage, fillPageWithUndo, looksLikeApplication, restoreUndo } from '@/lib/fill';
import type { FillUndo, Flow, UploadPrompt } from '@/lib/fill';
import { createPanelLoader } from '@/content/panel-loader';
import { hasLastFillOpener, openLastFill, setLastFill } from '@/content/last-fill';
import { confirmUpload, dismissUploadConfirmation } from '@/content/upload-confirm';
import { launch } from '@/lib/tasks';
import { ACCENT_CSS, applyAccent } from '@/ui/apply-accent';
import { onRequest, sendToExtension } from '@/lib/messaging';
import { confirmsApplication, extractJob, isApplicationPage, isConfirmationText, isLoopbackPage, isSurveyPage, looksLikeConfirmation, postingPathname } from '@/lib/job';
import { linkedInJobId } from '@/lib/linkedin-match';
import { queryAll, textAll } from '@/lib/shadow-dom';
import {
  findApplication,
  getAll,
  getApplications,
  getDocumentFile,
  getSettings,
  getVariantFile,
  learnAnswers,
  onChange,
  recordJob,
  updateApplication,
} from '@/lib/store';
import { isTombstone } from '@/lib/variants';
import type { FillReport, FormInfo, JobInfo, Message, PageInfo, Resume, ResumeVariant, Settings } from '@/lib/types';
import { relativeDay } from '@/lib/dates';
import { norm } from '@/lib/text';

/** Final submit buttons, in English and German (matched after norm(), so "Bewerbung absenden"). */
const SUBMIT_TEXT =
  /^(submit|send|apply|apply now|finish|complete)( (my |your )?application)?$|^submit\b|^(jetzt )?(bewerbung )?(jetzt )?(absenden|abschicken|senden|versenden|einreichen|uebermitteln)( bewerbung)?$|^(jetzt )?bewerben$/;
const STEP_SUFFIX = /\/(apply|application|applymanually|form|review|step|steps|questions|details|confirmation|thank-?you|thanks|submitted|success)(\/.*)?$/i;
const EASY_APPLY = /^(easy apply|einfach bewerben)( |$)/;
const EASY_SUBMIT = /^(submit application|bewerbung (senden|absenden))$/;
const EASY_HINT = /easy apply|einfach bewerben|submit application|bewerbung (senden|absenden)/;

/**
 * The form filler for one page. `flow` is the site's own application flow (Workday), when this
 * script runs on a host that has one; everywhere else it is null and none of that code is loaded.
 */
export function startFiller(ctx: ContentScriptContext, flow: Flow | null = null) {
  const isTop = window === window.top;
  let hasForm = false;
  let filledHere = false;
  /** The variant the last fill attached, `null` for the single saved résumé, `undefined` before any fill. */
  let usedVariantId: string | null | undefined;
  let lastSubmit: { key: string; at: number } | null = null;
  /** The job read while an application form was open in this tab, remembered in page memory only. */
  let remembered: { info: JobInfo; href: string; unsure?: boolean } | null = null;
  /** A LinkedIn Easy Apply dialog the owner opened, with the posting remembered from that moment. */
  let easyApply: {
    info: JobInfo;
    identity: string;
    submitted?: { at: number; text: string; alerts: number; invalid: number };
    blocked?: boolean;
    dialogSeen?: boolean;
  } | null = null;
  let sawConfirmation = looksLikeConfirmation(document);
  const ui = createUi();
  /** Rejects when the background couldn't open the tab, so the control that asked can say so. */
  const openDashboard = (tab?: string) => sendToExtension({ type: 'open-dashboard', tab });
  // The panel lives in the top page only; one per tab, not one per embedded frame. Its
  // script is injected the first time something opens it.
  const describe = (data: Awaited<ReturnType<typeof getAll>>) =>
    describePage(document, {
      profile: data.profile,
      answers: data.answers,
      experience: data.experience,
      education: data.education,
      resume: data.resume ?? undefined,
      coverLetter: data.coverLetter ?? undefined,
      overwrite: false,
    });
  const panel = isTop
    ? createPanelLoader({
        describe,
        // The panel names the job being filled.
        job: () => job(),
        fill: (variantId) => fill(variantId),
        // The panel shows a failure in its own status line, next to the button.
        openDashboard: () => openDashboard(),
      })
    : null;

  const job = (settings?: { savePostingText?: boolean }) => extractJob(document, location.href, settings?.savePostingText);

  /** Pages that are never recorded as a job. One on this computer can still be filled. */
  const neverAJob = () => isLoopbackPage(location.href) || isSurveyPage(document, location.href);

  const isLinkedIn = () => /(^|\.)linkedin\.com$/i.test(location.hostname);
  const eventElement = (e: Event): Element | null => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const first = path.find((node) => node instanceof Element);
    return first ?? (e.target instanceof Element ? e.target : null);
  };
  const controlText = (el: Element) => ({
    label: norm(el.getAttribute('aria-label') ?? ''),
    text: norm((el as HTMLInputElement).value || el.textContent || ''),
  });
  const isEasyApplyButton = (el: Element) => {
    const { label, text } = controlText(el);
    return EASY_APPLY.test(label) || EASY_APPLY.test(text);
  };
  const isEasySubmitButton = (el: Element) => {
    const { label, text } = controlText(el);
    return EASY_SUBMIT.test(label) || EASY_SUBMIT.test(text);
  };
  const hasEasyApplyButton = () => queryAll(document, 'button, [role="button"], input[type="submit"], a').some((el) =>
    !el.closest('[data-jobfill-ui]') && isEasyApplyButton(el));
  function findEasyApplyDialog(): Element | undefined {
    return queryAll(document, '[role="dialog"], dialog[open]').find((dialog) => {
      const label = norm(dialog.getAttribute('aria-label') ?? '');
      const text = norm(textAll(dialog));
      if (EASY_HINT.test(label) || EASY_HINT.test(text)) return true;
      return queryAll(dialog, 'input, select, textarea').length > 0 && /application|bewerbung|apply|bewerben/.test(`${label} ${text}`);
    });
  }
  const findEasySubmit = (dialog: Element) =>
    queryAll(dialog, 'button, [role="button"], input[type="submit"]').find(isEasySubmitButton);
  const submitSnapshot = (dialog: Element) => ({
    at: Date.now(),
    text: norm(textAll(dialog)),
    alerts: queryAll(dialog, '[role="alert"], [aria-live="assertive"]').length,
    invalid: queryAll(dialog, '[aria-invalid="true"]').length,
  });
  const hasValidationError = (dialog: Element, snapshot: { text: string; alerts: number; invalid: number }) => {
    if (queryAll(dialog, '[role="alert"], [aria-live="assertive"]').length > snapshot.alerts) return true;
    if (queryAll(dialog, '[aria-invalid="true"]').length > snapshot.invalid) return true;
    const text = norm(textAll(dialog));
    return text !== snapshot.text
      && /(?:^| )(?:required|is required|please enter|please select|please choose|invalid|error|fehler|erforderlich|pflichtfeld|ungueltig|nicht gueltig|bitte (?:geben|waehlen|ausfuellen|fuellen))(?: |$)/.test(text);
  };
  const postingPath = (href: string) => {
    try {
      const url = new URL(href);
      return `${url.hostname}${postingPathname(url.pathname, STEP_SUFFIX).replace(/\/+$/, '').toLowerCase()}`;
    } catch {
      return href;
    }
  };
  const postingName = (info: JobInfo) => `${norm(info.company)}\0${norm(info.title)}`;
  const samePosting = (a: JobInfo, b: JobInfo) => {
    const aId = linkedInJobId(a.url);
    const bId = linkedInJobId(b.url);
    if (aId || bId) return aId === bId;
    if (postingPath(a.url) === postingPath(b.url)) return true;
    return !!norm(a.company) && !!norm(a.title) && postingName(a) === postingName(b);
  };
  const postingIdentity = (info: JobInfo) => {
    const id = linkedInJobId(info.url);
    return id ? `in:${id}` : `${postingPath(info.url)}\0${postingName(info)}`;
  };
  const easyApplyDialogOpen = () => !!easyApply && !!findEasyApplyDialog();
  const confirmationOnPage = () => looksLikeConfirmation(document)
    || (!!easyApply && isConfirmationText(textAll(document)));
  const looksLikeForm = () => !isSurveyPage(document, location.href)
    && looksLikeApplication(document)
    && !easyApplyDialogOpen();

  function rememberFormJob() {
    if (neverAJob() || easyApply) return;
    if (!looksLikeApplication(document)) return;
    if (remembered && remembered.href === location.href) return;
    const info = job();
    if (remembered && samePosting(remembered.info, info)) {
      remembered.href = location.href;
      return;
    }
    if (remembered && !info.company && !info.title) {
      remembered.href = location.href;
      return;
    }
    sawConfirmation = confirmationOnPage();
    remembered = { info, href: location.href, unsure: !isApplicationPage(document, location.href) };
  }

  async function refresh() {
    const settings = await getSettings();
    hasForm = settings.enabled && looksLikeForm();
    // Also puts the UI back, with its Undo and kept messages, after a site re-renders the page.
    if (hasForm) ui.mount();
    panel?.setVisible(settings.enabled);
    ui.setEnabled(settings.enabled);
    if (settings.enabled && panel?.isOpen) panel.refresh();
  }

  let filling: Promise<FillReport> | undefined;
  function fill(variantId?: string | null): Promise<FillReport> {
    return filling ??= fillCurrentStep(variantId).finally(() => { filling = undefined; });
  }

  // The last fill's write-time record, offered as Undo until navigation, submit, or another fill.
  let undo: FillUndo | null = null;
  // Counts the clears, so a fill that was still running during one installs no record.
  let undoGeneration = 0;
  function clearUndo() {
    undoGeneration++;
    undo = null;
    ui.setUndo(null);
    stopWatchingNavigation();
  }
  /** `record` binds the action to the fill that created it: an old toast cannot undo a newer fill. */
  function undoFill(record: FillUndo) {
    if (undo !== record) {
      ui.toast('That fill can no longer be undone.');
      return;
    }
    const result = restoreUndo(record);
    clearUndo();
    const parts: string[] = [];
    if (result.restored) {
      parts.push(`Put ${result.restored} ${result.restored === 1 ? 'field' : 'fields'} back the way ${result.restored === 1 ? 'it was' : 'they were'}.`);
    }
    const notUndone = [...new Set([...result.skipped, ...result.notUndone])];
    if (notUndone.length) {
      parts.push(`Not undone, check these: ${notUndone.join(', ')}.`);
    }
    const message = parts.join(' ') || 'Nothing to undo: the page already matches what was there before.';
    // The list of fields to check exists nowhere else, so it waits for the owner.
    if (notUndone.length) ui.keep(message);
    else ui.toast(message);
  }

  // A SPA route change drops the undo: the fields it knew belong to the page it was captured on.
  let pageHref = location.href;
  const navigation = window.navigation;
  let navigationTimer: ReturnType<typeof setInterval> | undefined;
  let watching = false;
  function watchNavigation() {
    if (location.href === pageHref) return;
    pageHref = location.href;
    clearUndo();
  }
  /** The URL fallback runs only while an undo exists, not on every page the extension fills. */
  function startWatchingNavigation() {
    if (watching) return;
    watching = true;
    pageHref = location.href;
    navigation?.addEventListener('currententrychange', watchNavigation);
    if (!navigation) navigationTimer = setInterval(watchNavigation, 500);
  }
  function stopWatchingNavigation() {
    if (!watching) return;
    watching = false;
    navigation?.removeEventListener('currententrychange', watchNavigation);
    clearInterval(navigationTimer);
    navigationTimer = undefined;
  }

  async function fillCurrentStep(variantId?: string | null): Promise<FillReport> {
    if (isSurveyPage(document, location.href) || easyApplyDialogOpen()) return { filled: 0, needsYou: 0, fields: [] };
    // The control that started the fill gets focus back when a confirmation closes.
    const returnFocus = ui.focusedControl();
    // A new fill replaces the previous undo. One that outlives its route, a submit or the script installs none.
    clearUndo();
    const generation = undoGeneration;
    const route = location.href;
    const data = await getAll();
    if (!data.settings.enabled) return { filled: 0, needsYou: 0, fields: [] };
    // A variant picked in the panel supplies the resume file and the attribution; otherwise the single saved
    // resume is attached and no variant is assumed for this application.
    const variant: ResumeVariant | undefined = typeof variantId === 'string'
      ? (data.variants ?? []).find((item) => item.id === variantId && !isTombstone(item))
      : undefined;
    const variantFile: Resume | null = variant ? await getVariantFile(variant.id) : null;
    const attachedId = variant && variantFile ? variant.id : null;
    const [singleResume, coverLetter] = await Promise.all([
      !attachedId && data.resume ? getDocumentFile('resume') : Promise.resolve(null),
      data.coverLetter ? getDocumentFile('coverLetter') : Promise.resolve(null),
    ]);
    const resumeFile: Resume | undefined = attachedId && variantFile ? variantFile : singleResume ?? undefined;
    const confirm = (prompt: UploadPrompt) => confirmUpload(prompt, returnFocus);
    const { report, undo: writes } = await fillPageWithUndo(document, {
      profile: data.profile,
      answers: data.answers,
      experience: data.experience,
      education: data.education,
      resume: resumeFile,
      coverLetter: coverLetter ?? undefined,
      overwrite: data.settings.overwriteFilled,
    }, { confirmUpload: confirm });
    setLastFill(report);
    filledHere = true;
    const current = undoGeneration === generation && location.href === route;
    const record = current && (writes.writes.length || writes.notUndone.length) ? writes : null;
    undo = record;
    if (record) {
      ui.setUndo(() => undoFill(record));
      startWatchingNavigation();
    } else {
      ui.setUndo(null);
    }
    // The fields are filled whether or not the job can be tracked, so the two are reported separately.
    let untracked = '';
    if (report.filled) {
      usedVariantId = attachedId;
      try {
        const info = job(data.settings);
        if (!neverAJob() && !easyApplyDialogOpen()) {
          sawConfirmation = confirmationOnPage();
          remembered = { info, href: location.href };
        }
        if (!isLoopbackPage(location.href)) await recordJob(info, 'filled', attachedId);
      } catch (error) {
        console.error('izipply: could not track the filled job:', error);
        untracked = ' Couldn’t add this job to your tracker.';
      }
    } else if (usedVariantId === undefined) {
      usedVariantId = null;
    }
    const profileEmpty = !Object.values(data.profile).some((v) => v?.trim());
    if (profileEmpty) {
      ui.toast(`Your profile is empty, so there was nothing to fill.${untracked}`, {
        label: 'Add your details',
        run: () => openDashboard('profile'),
      });
    } else {
      const attention = report.needsYou ? ` ${report.needsYou} required ${report.needsYou === 1 ? 'field needs' : 'fields need'} you, outlined in amber.` : '';
      // The toast links to the panel's "Last fill" section before it disappears.
      const review = hasLastFillOpener()
        ? [{ label: 'Review last fill', run: () => { if (!openLastFill()) return panel?.open(); } }]
        : [];
      const undoAction = record ? [{ label: 'Undo fill', run: () => undoFill(record) }] : [];
      ui.toast(`Filled ${report.filled} ${report.filled === 1 ? 'field' : 'fields'}.${attention} Check them, then submit.${untracked}`,
        ...undoAction,
        ...review,
        ...(isLoopbackPage(location.href) ? [] : [{ label: 'Mark as applied', run: () => submitted(true) }]),
      );
    }
    return report;
  }

  async function logApplied(info: JobInfo, settings: Settings, manual = false): Promise<boolean> {
    // Submitting ends the fill: the values on the page are the applicant's act now.
    clearUndo();
    if (neverAJob()) return false;
    const key = postingIdentity(info);
    const now = Date.now();
    if (lastSubmit && lastSubmit.key === key && now - lastSubmit.at < 10_000) return false;
    lastSubmit = { key, at: now };
    if (!settings.enabled) return false;
    // Read answers now; the page may navigate away as soon as the submit goes through.
    const answers = settings.learnAnswers ? captureAnswers(document) : [];
    const app = await recordJob(info, 'applied', filledHere ? usedVariantId : undefined);
    // The job is logged by now: a failure to save answers must not say otherwise.
    let extra = '';
    try {
      const learned = await learnAnswers(answers, info.company);
      if (learned) extra = ` Saved ${learned} new ${learned === 1 ? 'answer' : 'answers'} for next time.`;
    } catch (error) {
      console.error('izipply: could not save the new answers:', error);
      extra = ' Couldn’t save your new answers.';
    }
    ui.toast(`${manual ? 'Marked' : 'Logged'} as applied: ${app.title || 'this job'} at ${app.company}.${extra}`);
    return true;
  }

  /** Called when the applicant submits, or says they did. */
  async function submitted(manual = false) {
    const settings = await getSettings();
    if (!settings.enabled || neverAJob()) return;
    const info = job(settings);
    if (await logApplied(info, settings, manual)) remembered = null;
  }

  let askedAt = '';
  /** Nothing on the page says it is a job, so the owner decides. Once per page: an app's "Send" button is not a question each time. */
  function askAboutSubmission(info = job()) {
    if (askedAt === location.href) return;
    askedAt = location.href;
    launch('asking about a submitted form', async () => {
      const settings = await getSettings();
      if (!settings.enabled) return;
      ui.toast('Was this a job application? izipply didn’t log it.', {
        label: 'Mark as applied',
        // The job was read at the submit: the page may show something else by the time the owner answers.
        run: () => logApplied(settings.savePostingText ? info : { ...info, postingText: undefined }, settings, true),
      });
    });
  }

  /** The applicant submitted the form. A failure here would leave the job unlogged, so say so. */
  function logSubmission() {
    if (neverAJob() || easyApplyDialogOpen()) return;
    if (!filledHere && !isApplicationPage(document, location.href)) {
      askAboutSubmission();
      return;
    }
    submitted().catch((error) => {
      console.error('izipply: could not log the application:', error);
      ui.toast('Couldn’t log this application. Mark it as applied from the izipply popup.');
    });
  }

  async function updateEasyApply(identity: string, settings: Settings) {
    if (!easyApply) return;
    if (easyApply.identity !== identity) {
      easyApply = null;
      return;
    }
    const dialog = findEasyApplyDialog();
    if (dialog) {
      easyApply.dialogSeen = true;
      if (easyApply.submitted) {
        if (hasValidationError(dialog, easyApply.submitted)) {
          easyApply.blocked = true;
        } else if (!easyApply.blocked && !findEasySubmit(dialog)) {
          const info = easyApply.info;
          easyApply = null;
          remembered = null;
          await logApplied(info, settings);
        }
      }
      return;
    }
    if (!easyApply.dialogSeen) return;
    if (easyApply.submitted && !easyApply.blocked) {
      const info = easyApply.info;
      easyApply = null;
      remembered = null;
      await logApplied(info, settings);
      return;
    }
    // Closed or discarded without a trusted submit click (or after a validation error).
    easyApply = null;
  }

  async function checkSubmission() {
    const settings = await getSettings();
    if (!settings.enabled) return;
    if (neverAJob()) {
      remembered = null;
      easyApply = null;
      return;
    }
    const present = confirmationOnPage();
    if (present && !sawConfirmation) {
      sawConfirmation = true;
      const pending = easyApply ?? remembered;
      const info = pending?.info;
      if (info) {
        // A permanent "Application submitted" on a different LinkedIn posting is not this confirmation.
        const currentId = linkedInJobId(job({ savePostingText: false }).url);
        const pendingId = linkedInJobId(info.url);
        if (currentId && currentId !== pendingId) {
          easyApply = null;
          remembered = null;
          return;
        }
      }
      const unsure = !easyApply && !filledHere && remembered?.unsure && !confirmsApplication(document.body.textContent ?? '');
      easyApply = null;
      remembered = null;
      if (info && unsure) askAboutSubmission(info);
      else if (info) await logApplied(info, settings);
      return;
    }
    sawConfirmation = present;
    if (present && !easyApply && !remembered && !isLinkedIn()) {
      // Keep upgrading an earlier filled job on other sites, without treating LinkedIn's permanent status as fresh.
      const app = findApplication(await getApplications(), job({ savePostingText: false }));
      if (app?.status === 'filled') {
        await updateApplication(app.id, { status: 'applied' });
        ui.toast(`Logged as applied: ${app.title} at ${app.company}.`);
      }
    }
    if (!remembered && !easyApply) return;
    const current = job({ savePostingText: false });
    if (remembered && !samePosting(remembered.info, current)) remembered = null;
    if (easyApply) await updateEasyApply(postingIdentity(current), settings);
  }

  async function warnIfApplied() {
    if (!isTop || !(await getSettings()).enabled) return;
    const app = findApplication(await getApplications(), job({ savePostingText: false }));
    if (app?.appliedAt && app.status !== 'saved' && app.status !== 'filled') {
      ui.banner(`You applied to this job ${relativeDay(app.appliedAt).toLowerCase()}.`);
    }
  }

  // Only real user actions count: pages fire synthetic clicks and submits of their own.
  function onClick(e: Event) {
    if (!e.isTrusted) return;
    const origin = eventElement(e);
    if (!origin) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const target = origin.closest('button, [role="button"], input[type="submit"], a');
    if (!target || target.closest('[data-jobfill-ui]')) return;
    if (isEasyApplyButton(target)) {
      if (isLinkedIn() && !confirmationOnPage()) {
        const info = job();
        const id = linkedInJobId(info.url);
        if (id) {
          sawConfirmation = false;
          easyApply = { info, identity: postingIdentity(info) };
          remembered = null;
          observeHosts(document);
          scheduleCheck();
        }
      }
      return;
    }
    const dialog = easyApply ? findEasyApplyDialog() : undefined;
    if (easyApply && dialog && (dialog.contains(target) || path.includes(dialog))) {
      easyApply.dialogSeen = true;
      if (isEasySubmitButton(target)) {
        easyApply.submitted = submitSnapshot(dialog);
        easyApply.blocked = false;
        scheduleCheck();
      }
      return;
    }
    const text = norm((target as HTMLInputElement).value || target.textContent || '');
    if (!SUBMIT_TEXT.test(text)) return;
    // "Apply" on a job description just opens the form; only count it where a form is.
    if (filledHere || looksLikeForm()) logSubmission();
  }

  function onSubmit(e: Event) {
    const form = e.target;
    if (!e.isTrusted || !(form instanceof HTMLFormElement)) return;
    // Workday also submits forms to move between steps. Its final click or confirmation logs the job.
    if (flow?.root(document)) return;
    if (isSurveyPage(document, location.href)) return;
    if (easyApply && findEasyApplyDialog()) return;
    // A search box or newsletter signup elsewhere on the page is a form too.
    if (form.querySelectorAll('input, select, textarea').length < 3) return;
    if (filledHere || looksLikeForm()) logSubmission();
  }

  function onInput(e: Event) {
    if (!e.isTrusted) return;
    const origin = eventElement(e);
    if (!origin || origin.closest('[data-jobfill-ui]')) return;
    if (isSurveyPage(document, location.href) || easyApply) return;
    if (!origin.closest('input, select, textarea, [contenteditable="true"], [contenteditable=""]')) return;
    if (!looksLikeApplication(document)) return;
    rememberFormJob();
  }

  document.addEventListener('click', onClick, true);
  document.addEventListener('submit', onSubmit, true);
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', onInput, true);

  let timer: ReturnType<typeof setTimeout> | undefined;
  function runChecks() {
    if (easyApply) observeHosts(document);
    launch('refreshing the page state', refresh);
    launch('checking for a confirmation', checkSubmission);
  }
  function scheduleCheck() {
    clearTimeout(timer);
    timer = setTimeout(runChecks, 700);
  }
  const observedRoots = new WeakSet<Node>();
  const observerOptions: MutationObserverInit = {
    childList: true,
    subtree: true,
    ...(flow && { attributeFilter: ['hidden', 'inert', 'aria-hidden', 'class', 'style'] }),
  };
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of Array.from(change.addedNodes ?? [])) {
        if (node instanceof Element && node.shadowRoot) {
          observeRoot(node.shadowRoot);
          observeHosts(node.shadowRoot);
        }
      }
    }
    if (!changes.some(({ target, type }) => {
      if (target instanceof Element && target.closest('[data-jobfill-ui]')) return false;
      if (type === 'childList') return true;
      return target instanceof HTMLElement && !target.matches('input, button, select, textarea');
    })) return;
    scheduleCheck();
  });
  function observeRoot(root: Node) {
    if (observedRoots.has(root)) return;
    observedRoots.add(root);
    observer.observe(root, observerOptions);
  }
  function observeHosts(root: ParentNode) {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (!el.shadowRoot || observedRoots.has(el.shadowRoot)) continue;
      observeRoot(el.shadowRoot);
      observeHosts(el.shadowRoot);
    }
  }
  observer.observe(document.documentElement, observerOptions);
  const onRouteChange = () => {
    if (remembered || easyApply) scheduleCheck();
  };
  navigation?.addEventListener('currententrychange', onRouteChange);
  ctx.onInvalidated(() => {
    clearTimeout(timer);
    observer.disconnect();
    navigation?.removeEventListener('currententrychange', onRouteChange);
    clearUndo();
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('submit', onSubmit, true);
    document.removeEventListener('input', onInput, true);
    document.removeEventListener('change', onInput, true);
    dismissUploadConfirmation();
    ui.destroy();
    panel?.destroy();
  });
  const stopWatching = onChange(() => launch('refreshing the page state', refresh));
  ctx.onInvalidated(stopWatching);

  launch('refreshing the page state', refresh);
  launch('checking for a confirmation', checkSubmission);
  launch('checking for an earlier application', warnIfApplied);

  onRequest((raw) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return undefined;
    const msg = raw as Message;
    switch (msg.type) {
      case 'fill':
        // Every frame gets the message; only frames with a form answer, so the popup
        // hears from the one that did the work. Field labels and sources stay in this
        // page: the popup only needs the counts.
        hasForm = looksLikeForm();
        return hasForm ? fill(msg.variantId).then(({ filled, needsYou }) => ({ filled, needsYou })) : undefined;
      case 'form-info':
        // Like fill: every frame gets it and only one with a form answers.
        if (!looksLikeForm()) return undefined;
        return getAll().then((data): FormInfo => {
          const rows = describe(data);
          const count = (test: (row: (typeof rows)[number]) => boolean) => rows.filter(test).length;
          return {
            fields: rows.length,
            ready: count((r) => r.status === 'ready' || r.status === 'confirm'),
            answered: count((r) => r.status === 'onPage'),
            needed: count((r) => r.target.required && (r.status === 'missing' || r.status === 'unknown')),
          };
        });
      case 'page-info': {
        if (!isTop) return undefined;
        return getApplications().then((apps): PageInfo => {
          const info = job();
          const easy = info.source === 'LinkedIn' && linkedInJobId(info.url) !== undefined && hasEasyApplyButton();
          return {
            job: info,
            hasForm: looksLikeForm(),
            existing: findApplication(apps, info),
            ...(easy && { easyApply: true }),
            // Same attribute as LINKEDIN_MISMATCH_ATTRIBUTE in @/lib/linkedin-health, inlined to keep the content-script budget.
            highlighterMismatch: document.documentElement.hasAttribute('data-jobfill-mismatch'),
            highlighterCount: document.querySelectorAll('[data-jobfill-linkedin-badge]').length,
          };
        });
      }
      case 'mark-applied':
        if (!isTop) return undefined;
        lastSubmit = null;
        return submitted(true).then(() => !isLoopbackPage(location.href));
      case 'save-job':
        if (!isTop) return undefined;
        if (isLoopbackPage(location.href)) return Promise.resolve(false);
        return getSettings().then((settings) => settings.enabled ? recordJob(job(settings), 'saved') : undefined);
      case 'open-panel':
        // The popup's trigger lands in every frame; only the top page owns the panel.
        if (!isTop || !panel) return undefined;
        return getSettings().then(async (settings) => {
          if (!settings.enabled) return false;
          await panel.open();
          return true;
        });
    }
    return undefined;
  });
}

interface ToastAction {
  label: string;
  // Not `unknown`: that would hide a dropped promise from the floating-promise rule.
  run: () => Promise<unknown> | void;
}

/** Messages and Undo fill, in a shadow root so page styles can't reach them. */
function createUi() {
  const host = document.createElement('div');
  host.setAttribute('data-jobfill-ui', '');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483646; right: 20px; bottom: 96px;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${ACCENT_CSS}
.stack,button{font:13px/1.5 'Geist Variable',ui-sans-serif,system-ui,sans-serif;color:#f9f9fa}
.stack{display:flex;flex-direction:column;align-items:flex-end;gap:10px}
button{font:inherit;cursor:pointer;border:0;background:none;color:inherit}
.undo{background:#1c1b20;color:#f9f9fa;border:1px solid rgb(255 255 255 / 0.12);border-radius:99px;padding:7px 12px;font-weight:500;box-shadow:0 16px 40px -12px rgb(0 0 0 / 0.7),0 2px 8px rgb(0 0 0 / 0.4)}
@media (hover:hover){.undo:hover{background:#212329;border-color:rgb(255 255 255 / 0.22)}.act:hover{text-decoration:underline}}
.undo:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}
.toast{max-width:340px;background:#141318;color:#f9f9fa;border:1px solid rgb(255 255 255 / 0.12);border-radius:10px;padding:12px 14px;box-shadow:0 16px 40px -12px rgb(0 0 0 / 0.7),0 2px 8px rgb(0 0 0 / 0.4)}
.act{color:var(--accent-text);font-weight:500;padding:0}
.act:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px;border-radius:4px}
.acts{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px}
.acts .act{margin-top:0}
.toast.stays{max-height:50vh;overflow-y:auto;overscroll-behavior:contain}
.banner{max-width:340px;background:rgb(244 157 58 / 0.14);border:1px solid rgb(244 157 58 / 0.3);border-radius:10px;padding:10px 14px}
@media (prefers-reduced-motion: no-preference){.toast{animation:rise 220ms cubic-bezier(0.16, 1, 0.3, 1)}}
@keyframes rise{from{transform:translateY(8px);opacity:0}}
</style><div class="stack"><div class="kept"></div><div class="msgs"></div><button class="undo" type="button" hidden>Undo fill</button></div>`;
  const msgs = root.querySelector('.msgs')!;
  // Messages that wait for the owner live apart, so a later toast can't replace them.
  const kept = root.querySelector('.kept')!;
  const undoBtn = root.querySelector<HTMLButtonElement>('.undo')!;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  // What had focus inside this shadow root, for returning it after a modal dialog.
  let lastFocused: HTMLElement | null = null;
  let undoRun: (() => void) | null = null;
  undoBtn.addEventListener('click', () => undoRun?.());
  root.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLElement) lastFocused = event.target;
  });
  // Sites that render the whole document with React (Greenhouse, for one) throw away
  // nodes they didn't create when they hydrate, so re-attach whenever it goes missing.
  const mount = () => {
    // On every use, so a colour picked since the last toast shows without a reload.
    launch('applying the accent colour', () => applyAccent(host));
    if (!host.isConnected) (document.body ?? document.documentElement).append(host);
  };

  function show(el: HTMLElement, ms: number) {
    mount();
    msgs.replaceChildren(el);
    const timer = setTimeout(() => {
      timers.delete(timer);
      el.remove();
    }, ms);
    timers.add(timer);
  }

  function toastElement(text: string, actions: ToastAction[]) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = text;
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'acts';
      for (const action of actions) {
        const btn = document.createElement('button');
        btn.className = 'act';
        btn.type = 'button';
        btn.textContent = action.label;
        btn.addEventListener('click', () => {
          el.remove();
          launch('running a toast action', async () => {
            try {
              await action.run();
            } catch (error) {
              console.error('izipply: toast action failed:', error);
              show(toastElement('Couldn’t complete that action. Try again.', []), 6_000);
            }
          });
        });
        row.append(btn);
      }
      el.append(row);
    }
    return el;
  }

  return {
    setEnabled(enabled: boolean) {
      host.hidden = !enabled;
      if (!enabled) {
        msgs.replaceChildren();
        kept.replaceChildren();
      }
    },
    mount,
    /** A fill that changed something offers Undo here until the next fill or a navigation. */
    setUndo(run: (() => void) | null) {
      undoRun = run;
      undoBtn.hidden = !run;
      if (run) mount();
    },
    /** What had focus when the fill started: one of our own buttons, or something on the page. */
    focusedControl(): HTMLElement | null {
      const active = document.activeElement;
      if (active === host) return lastFocused;
      return active instanceof HTMLElement ? active : null;
    },
    toast(text: string, ...actions: ToastAction[]) {
      show(toastElement(text, actions), actions.length ? 12_000 : 6_000);
    },
    /** A message that stays until the owner dismisses it. */
    keep(text: string) {
      const el = toastElement(text, [{ label: 'Dismiss', run: () => {} }]);
      el.classList.add('stays');
      mount();
      kept.append(el);
    },
    banner(text: string) {
      const el = document.createElement('div');
      el.className = 'banner';
      el.setAttribute('role', 'status');
      el.textContent = text;
      show(el, 10_000);
    },
    destroy() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      host.remove();
    },
  };
}
