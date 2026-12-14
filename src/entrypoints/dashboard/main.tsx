import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@/ui/base.css';
import '@/ui/btn.css';
import '@/ui/status-chip.css';
import '@/ui/status-select.css';
import '@/ui/setting.css';
import '@/ui/stat.css';
import '@/ui/empty.css';
import '@/ui/bulk.css';
import '@/ui/list-tools.css';
import '@/ui/accent-picker.css';
import '@/ui/sync-pill.css';
import './dashboard.css';
import { startAccent } from '@/ui/apply-accent';
import { createRoot } from 'react-dom/client';
import { App } from './App';

startAccent(() => createRoot(document.getElementById('root')!).render(<App />));
