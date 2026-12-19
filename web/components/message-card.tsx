import { Lockup } from '@shared-ui/brand';
import { Card } from '@/components/ui/card';

/**
 * A page that is only a short message and one action, such as sign-in or "not found": a centred Card with the
 * brand lockup, a heading, a line of text and full-width actions. Its page supplies the landmark and centring.
 */
export function MessageCard({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="w-full max-w-[386px] justify-items-center gap-4 p-8 text-center [&_form]:w-full [&_[data-slot=button]]:w-full">
      <span role="img" aria-label="izipply" className="inline-flex w-31 text-foreground [&_.brand-lockup-mark]:fill-brand">
        <Lockup className="brand-lockup h-auto w-full" />
      </span>
      <div className="grid w-full gap-2">
        <h1 className="text-page-title font-semibold">{title}</h1>
        {children}
      </div>
    </Card>
  );
}
