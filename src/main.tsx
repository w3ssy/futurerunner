import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Schriften lokal gebündelt – keine externen Requests.
import '@fontsource/michroma/latin-400.css';
import '@fontsource/barlow-condensed/latin-300.css';
import '@fontsource/barlow-condensed/latin-400.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-ext-400.css';
import '@fontsource/barlow-condensed/latin-ext-600.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';

import './styles/tokens.css';
import './styles/base.css';
import './styles/scene.css';
import './styles/layout.css';
import './styles/ticker.css';
import './styles/tv.css';
import './styles/login.css';
import './styles/history.css';
import './styles/panels.css';
import './styles/map.css';

import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
