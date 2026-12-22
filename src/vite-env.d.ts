/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_APP_UPDATE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface PanlemaDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getDesktopInfo: () => Promise<{
    appName: string;
    version: string;
    platform: string;
    arch: string;
    port: number;
    baseUrl: string;
    dbPath: string;
  }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
}

interface Window {
  panlemaDesktop?: PanlemaDesktopBridge;
}
