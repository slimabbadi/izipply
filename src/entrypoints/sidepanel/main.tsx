import '@fontsource-variable/geist-mono';
import '@/ui/base.css';
import '@/ui/btn.css';
import '@/ui/status-chip.css';
import '@/ui/status-select.css';
import '@/ui/sync-pill.css';
import '@/ui/empty.css';
import '../popup/popup.css';
import './sidepanel.css';
import { startAccent } from '@/ui/apply-accent';
import { createRoot } from 'react-dom/client';
import { SidePanel } from './SidePanel';

startAccent(() => createRoot(document.getElementById('root')!).render(<SidePanel />));
