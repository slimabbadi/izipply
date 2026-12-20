import type { ResumeMeta, ResumeVariant, Profile } from './types';
import { liveVariants } from './variants';

/** Local only: the checklist's dismissal never syncs, exports or imports. */
export const ONBOARDING_DISMISSED_KEY = 'onboardingDismissed';

export interface OnboardingStep {
  label: string;
  done: boolean;
  href: string;
  action: string;
}

export interface OnboardingProgress {
  steps: OnboardingStep[];
  done: number;
  complete: boolean;
}

/** What the extension has stored for the three first-run steps. */
export interface OnboardingState {
  profile: Profile;
  resume: ResumeMeta | null;
  resumeText: string;
  variants: ResumeVariant[];
  applications: readonly unknown[];
}

/**
 * The getting-started checklist, read from the same stored state the dashboard works with.
 * A step counts once the owner has saved anything in that part of the app; nothing is written to mark it done.
 */
export function onboardingProgress(data: OnboardingState): OnboardingProgress {
  const steps: OnboardingStep[] = [
    {
      label: 'Add profile details',
      done: Object.values(data.profile).some((value) => value.trim() !== ''),
      href: '#profile',
      action: 'Add details',
    },
    {
      label: 'Upload your résumé',
      done: data.resume !== null || data.resumeText.trim() !== '' || liveVariants(data.variants).length > 0,
      href: '#profile',
      action: 'Add résumé',
    },
    {
      label: 'Save or apply to your first job',
      done: data.applications.length > 0,
      href: '#applications',
      action: 'Add job',
    },
  ];
  const done = steps.filter((step) => step.done).length;
  return { steps, done, complete: done === steps.length };
}
