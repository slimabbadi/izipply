import type { UploadPrompt } from '@/lib/fill';
import { launch } from '@/lib/tasks';
import { ACCENT_CSS, applyAccent } from '@/ui/apply-accent';

const DOCUMENT_NAME = { resume: 'résumé', coverLetter: 'cover letter' } as const;

const CSS = `
:host{all:initial}
*,*::before,*::after{box-sizing:border-box}
.backdrop{position:fixed;inset:0;display:grid;place-items:center;padding:16px;background:rgb(0 0 0 / 0.55)}
.dialog{width:min(420px,100%);padding:18px 20px;background:#141318;color:#f9f9fa;border:1px solid rgb(255 255 255 / 0.12);border-radius:14px;box-shadow:0 16px 40px -12px rgb(0 0 0 / 0.7),0 2px 8px rgb(0 0 0 / 0.4);font:14px/1.5 'Geist Variable',ui-sans-serif,system-ui,sans-serif;font-feature-settings:'ss01','cv11'}
.dialog:focus{outline:none}
h2{margin:0 0 6px;font-size:15px;font-weight:600;line-height:1.25;letter-spacing:-0.011em}
p{margin:0 0 16px;color:#99989c;font-size:13px}
.actions{display:flex;justify-content:flex-end;gap:8px}
button{font:inherit;font-size:13px;font-weight:500;height:36px;padding:0 14px;border-radius:8px;cursor:pointer}
.skip{color:#f9f9fa;background:#1c1b20;border:1px solid rgb(255 255 255 / 0.12)}
.skip:active{background:#26272e}
.attach{color:var(--on-accent);background:var(--accent-fill);border:1px solid transparent}
.attach:active{background:var(--accent-fill-active)}
@media (hover:hover){.skip:hover:not(:active){background:#212329;border-color:rgb(255 255 255 / 0.22)}.attach:hover:not(:active){background:var(--accent-fill-hover)}}
button:focus-visible{outline:2px solid var(--focus-ring);outline-offset:2px}
@media (prefers-reduced-motion: no-preference){.dialog{animation:rise 160ms cubic-bezier(0.16, 1, 0.3, 1)}@keyframes rise{from{transform:translateY(8px);opacity:0}}}
`;

const dialogs = new Set<() => void>();

/** Close any confirmation still open, e.g. when the extension is reloaded or disabled. */
export function dismissUploadConfirmation(): void {
  for (const close of dialogs) close();
  dialogs.clear();
}

/**
 * Ask before a saved document goes into an upload field that doesn't name it.
 * Modal and keyboard-safe: focus moves into the dialog, Escape skips, focus returns
 * to the control that started the fill. It only answers a question; it never fills,
 * submits or navigates.
 */
export function confirmUpload(prompt: UploadPrompt, returnFocus?: HTMLElement | null): Promise<boolean> {
  const back = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const host = document.createElement('div');
  host.setAttribute('data-jobfill-ui', '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  launch('applying the accent colour', () => applyAccent(host));
  root.innerHTML = `<style>${ACCENT_CSS}${CSS}</style>
    <div class="backdrop"><div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="jobfill-upload-title" aria-describedby="jobfill-upload-body" tabindex="-1"><h2 id="jobfill-upload-title" class="title"></h2><p id="jobfill-upload-body" class="body"></p><div class="actions"><button class="skip" type="button">Skip</button><button class="attach" type="button">Attach</button></div></div></div>`;

  const backdrop = root.querySelector<HTMLElement>('.backdrop')!;
  const dialog = root.querySelector<HTMLElement>('.dialog')!;
  const title = root.querySelector<HTMLElement>('.title')!;
  const body = root.querySelector<HTMLElement>('.body')!;
  const skip = root.querySelector<HTMLButtonElement>('.skip')!;
  const attach = root.querySelector<HTMLButtonElement>('.attach')!;

  const which = DOCUMENT_NAME[prompt.document];
  title.textContent = `Attach your ${which} (${prompt.fileName}) to this upload field?`;
  const field = prompt.label && prompt.label !== 'File upload' ? `“${prompt.label}” doesn’t say` : 'This upload field doesn’t say';
  body.textContent = `${field} which document it wants. izipply attaches the file only when you confirm.`;

  let settled = false;
  let resolve!: (value: boolean) => void;
  const answered = new Promise<boolean>((done) => { resolve = done; });
  function finish(value: boolean) {
    if (settled) return;
    settled = true;
    dialogs.delete(close);
    host.remove();
    if (back?.isConnected) back.focus();
    resolve(value);
  }
  const close = () => finish(false);
  dialogs.add(close);

  skip.addEventListener('click', () => finish(false));
  attach.addEventListener('click', () => finish(true));
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) finish(false);
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
      return;
    }
    // Keep Tab inside the two answers while the page behind is inert to the keyboard.
    if (event.key === 'Tab') {
      const active = root.activeElement;
      if (event.shiftKey && (active === skip || active === dialog)) {
        event.preventDefault();
        attach.focus();
      } else if (!event.shiftKey && active === attach) {
        event.preventDefault();
        skip.focus();
      }
    }
  });

  (document.body ?? document.documentElement).append(host);
  dialog.focus();
  return answered;
}
