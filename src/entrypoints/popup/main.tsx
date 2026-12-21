import '@fontsource-variable/geist-mono';
import '@/ui/base.css';
import '@/ui/btn.css';
import '@/ui/status-chip.css';
import '@/ui/status-select.css';
import '@/ui/sync-pill.css';
import '@/ui/next-step.css';
import './popup.css';
import './popup-entry.css';
import { startAccent } from '@/ui/apply-accent';
import { createRoot } from 'react-dom/client';
import { Popup } from './Popup';

startAccent(() => createRoot(document.getElementById('root')!).render(<Popup />));
