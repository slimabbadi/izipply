import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/cn';

/**
 * shadcn/ui's Button with izipply's variants (DESIGN.md Buttons): 36px, 8px radius, 13px label.
 * `primary` is the one filled action per view; `quiet` and `danger` are ghost-style.
 * `size="sm"` is the 26px row action, for actions repeated on every card or table row.
 */
export const buttonVariants = cva(
  [
    'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-sm border px-3.5',
    // A <button> does not inherit the page's font, and preflight is off, so the family is set here.
    'font-sans text-label font-medium no-underline transition-[background-color,border-color,box-shadow] duration-120',
    'cursor-pointer disabled:pointer-events-none disabled:cursor-default disabled:opacity-45',
    '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-text-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11',
  ],
  {
    variants: {
      variant: {
        default: 'border-line-strong bg-control text-foreground hover:border-line-focus hover:bg-hover active:bg-active',
        primary: [
          'border-transparent bg-primary text-primary-foreground shadow-accent [&_svg]:text-primary-foreground',
          'hover:bg-primary-hover active:bg-primary-active active:shadow-none',
          // The ring and the fill share a hue: a dark gap between them replaces the glow while focused.
          'focus-visible:shadow-focus-gap',
          'disabled:border-line-strong disabled:bg-control disabled:text-text-2 disabled:opacity-100 disabled:shadow-none',
        ],
        quiet: 'border-transparent bg-transparent px-2 text-text-2 hover:bg-hover hover:text-foreground',
        danger: 'border-transparent bg-transparent px-2 text-destructive hover:bg-danger-soft',
      },
      size: {
        default: '',
        sm: 'h-6.5 px-2 text-count',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

/** A footer action in a .setting-foot: wraps a long label instead of widening the panel (replaces the legacy `.setting-foot .btn` sizing). */
export const SETTING_ACTION = 'h-auto min-h-9 py-1.5 whitespace-normal pointer-coarse:min-h-11';

export function Button({ className, variant, size, asChild = false, type, ...props }: React.ComponentProps<'button'>
  & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      type={asChild ? undefined : (type ?? 'button')}
      {...props}
    />
  );
}
