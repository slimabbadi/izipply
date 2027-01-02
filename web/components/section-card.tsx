import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { cn } from '@/lib/cn';

/**
 * A page section as a Card: its heading and description above a divider, the body below. The card never clips,
 * so a menu or date picker inside can open past its edge.
 */
export function SectionCard({ titleId, title, description, action, className, contentClassName, children, ...props }: {
  titleId: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Controls at the right of the heading. */
  action?: React.ReactNode;
  contentClassName?: string;
} & Omit<React.ComponentProps<'section'>, 'title'>) {
  return (
    <Card asChild className={cn('overflow-visible', className)}>
      <section aria-labelledby={titleId} {...props}>
        <CardHeader className="border-b border-border">
          <h2 id={titleId} className={cn('text-title font-semibold', action && !description && 'row-span-2 self-center')}>{title}</h2>
          {description && <CardDescription>{description}</CardDescription>}
          {action && <CardAction>{action}</CardAction>}
        </CardHeader>
        <CardContent className={cn('grid content-start gap-4 pt-5', contentClassName)}>{children}</CardContent>
      </section>
    </Card>
  );
}
