import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@/ui/base.css';
import './popup.css';
import { startAccent } from '@/ui/apply-accent';
import { createRoot } from 'react-dom/client';
import { Popup } from './Popup';

startAccent(() => createRoot(document.getElementById('root')!).render(<Popup />));
