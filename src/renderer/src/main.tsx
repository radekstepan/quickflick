import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getPlatform } from './platform';
import './styles/app.css';

function applyInitialTheme(): void {
  try {
    const raw = localStorage.getItem('qf:theme');
    if (raw === 'dark' || raw === 'light') {
      document.documentElement.dataset.theme = raw;
    }
  } catch {
    // ignore (storage disabled / private mode)
  }
}

applyInitialTheme();

// Lets CSS branch on the OS (e.g. macOS traffic-light padding in the titlebar).
document.documentElement.dataset.platform = getPlatform();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
