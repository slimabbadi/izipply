import { ConsentGate } from '@/ui/ConsentGate';
import { NextStepView } from '@/ui/NextStepView';
import { usePageSnapshot } from '@/ui/usePageSnapshot';

function PageStep() {
  return <NextStepView mode="popup" snapshot={usePageSnapshot({ mode: 'popup' })} />;
}

export function Popup() {
  return (
    <div className="popup">
      <ConsentGate mode="popup"><PageStep /></ConsentGate>
    </div>
  );
}
