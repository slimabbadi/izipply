import { NextStepView } from '@/ui/NextStepView';
import { usePageSnapshot } from '@/ui/usePageSnapshot';

export function Popup() {
  const snapshot = usePageSnapshot({ mode: 'popup' });
  return (
    <div className="popup">
      <NextStepView mode="popup" snapshot={snapshot} />
    </div>
  );
}
