import React from 'react';
import { createRoot } from 'react-dom/client';
import './monacoWorkers.js';
import App from './App.jsx';
import { DialogProvider } from './components/Dialogs.jsx';
// Bundled fonts so Windows/Linux match macOS (Postman ships Inter + IBM Plex Mono too).
import '@fontsource-variable/inter';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <DialogProvider>
      <App />
    </DialogProvider>
  </React.StrictMode>
);
