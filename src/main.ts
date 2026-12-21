import { createApp } from 'vue';
import { StatusBar, Style } from '@capacitor/status-bar';
import './style.css';
import App from './App.vue';
import { isAndroidNative } from './mobile-engine/nativeBridge';
import { hydrateMobileStore } from './mobile-engine/storage';

async function bootstrap() {
  if (isAndroidNative()) {
    await hydrateMobileStore().catch(() => {});
    try {
      await StatusBar.setOverlaysWebView({ overlay: false });
      await StatusBar.setStyle({ style: Style.Light });
      await StatusBar.setBackgroundColor({ color: '#f7f8fc' });
    } catch {
      // Non-fatal in browser preview of android mode
    }
  }

  createApp(App).mount('#app');

  if (!isAndroidNative() && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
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
}

void bootstrap();
