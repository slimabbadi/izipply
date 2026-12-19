import { clsx } from 'clsx';
import type { ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge has to know the theme's own names (web/app/shadcn-theme.css). Without this it reads `text-label`
 * as a colour and drops it next to `text-primary-foreground`, and reads `shadow-accent` as a shadow colour.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['count', 'caption', 'label', 'body', 'title', 'headline', 'page-title', 'stat'] }],
      shadow: [{ shadow: ['pop', 'lift', 'accent', 'focus-gap'] }],
      rounded: [{ rounded: ['xxs'] }],
    },
  },
});

/** Joins class names and lets a later Tailwind utility replace an earlier one (shadcn/ui's `cn`). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
