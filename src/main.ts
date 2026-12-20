import { createApp } from 'vue';
import './style.css';
import App from './App.vue';

createApp(App).mount('#app');

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const isSecureContext =
    window.location.protocol === 'https:' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === 'localhost';
  if (isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Silent fallback in dev/unsupported contexts
      });
    });
  }
}
