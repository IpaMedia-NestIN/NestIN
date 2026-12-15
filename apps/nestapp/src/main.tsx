import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@nestin/shared/theme.css';
import './app.css';
import { FileSaveSheet } from '@nestin/shared';
import { StoreProvider } from './store';
import { App } from './App';
import { ErrorScreen } from './ErrorScreen';
import { listenNotificationClicks, registerSw } from './push';
import { iosInBrowser, iosSafariMajor } from './install'; // ascolta subito beforeinstallprompt (Android), prima che React parta

// Safari 26 su iPhone: la barra flottante in basso copre il fondo della pagina, lasciamo spazio.
if (iosInBrowser() && (iosSafariMajor() ?? 26) >= 26) document.documentElement.classList.add('ios-bar');

// Service worker: rende l'app installabile e riceve le notifiche (solo in produzione, non in sviluppo).
if (import.meta.env.PROD) window.addEventListener('load', () => void registerSw());
// Tocco su una notifica con l'app già aperta: va alla sezione giusta.
listenNotificationClicks();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorScreen>
    <HashRouter>
      <StoreProvider>
        <App />
        <FileSaveSheet />
      </StoreProvider>
    </HashRouter>
    </ErrorScreen>
  </React.StrictMode>
);
