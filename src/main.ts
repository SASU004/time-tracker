import './styles.css';
import { mountApp } from './ui';

const root = document.getElementById('app');
if (root) {
  mountApp(root);
}

// Register minimal offline service worker in production builds.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Service worker registration is progressive enhancement; ignore errors.
    });
  });
}

