import { describe, expect, it } from 'vitest';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/cn';

// tailwind-merge once read the theme's `text-label` size as a colour and dropped it beside `text-primary-foreground`,
// so the primary button lost its 13px label.
describe('cn', () => {
  it('keeps a theme font size beside a text colour', () => {
    expect(cn('text-label', 'text-primary-foreground').split(' ')).toEqual(['text-label', 'text-primary-foreground']);
    for (const size of ['count', 'caption', 'label', 'body', 'title', 'headline', 'page-title', 'stat']) {
      expect(cn(`text-${size}`, 'text-text-2'), size).toBe(`text-${size} text-text-2`);
    }
  });

  it('still lets a later size or colour replace an earlier one', () => {
    expect(cn('text-label', 'text-title')).toBe('text-title');
    expect(cn('text-text-2', 'text-foreground')).toBe('text-foreground');
    expect(cn('shadow-accent', 'shadow-pop')).toBe('shadow-pop');
  });

  it('keeps the theme shadows beside a shadow colour-free utility', () => {
    expect(cn('shadow-accent', 'border-transparent')).toBe('shadow-accent border-transparent');
  });

  it('gives every button variant its 13px label', () => {
    for (const variant of ['default', 'primary', 'quiet', 'danger'] as const) {
      expect(buttonVariants({ variant }).split(' '), variant).toContain('text-label');
    }
    expect(buttonVariants({ variant: 'primary' }).split(' ')).toContain('shadow-accent');
  });

  it('gives the small button its 26px height and 12px label in place of the default ones', () => {
    for (const variant of ['default', 'quiet'] as const) {
      const classes = cn(buttonVariants({ variant, size: 'sm' })).split(' ');
      expect(classes, variant).toEqual(expect.arrayContaining(['h-6.5', 'text-count', 'px-2']));
      expect(classes, variant).not.toContain('h-9');
      expect(classes, variant).not.toContain('text-label');
      expect(classes, variant).not.toContain('px-3.5');
    }
  });
});
