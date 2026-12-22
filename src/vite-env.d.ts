/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_APP_UPDATE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface PanlemaOtaProgress {
  stage: 'downloading' | 'verifying' | 'extracting' | 'activating' | 'ready' | 'error';
  percent: number;
  receivedBytes?: number;
  totalBytes?: number;
  message: string;
}

interface PanlemaDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getDesktopInfo: () => Promise<{
    appName: string;
    version: string;
    shellVersion?: string;
    activeVersion?: string;
    otaActive?: boolean;
    otaSupported?: boolean;
    platform: string;
    arch: string;
    port: number;
    baseUrl: string;
    dbPath: string;
  }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  applyOtaUpdate?: (payload: {
    version: string;
    bundleUrl: string;
    sha256: string;
    minShellVersion?: string;
  }) => Promise<{ ok: boolean; version?: string; error?: string }>;
  onOtaProgress?: (listener: (progress: PanlemaOtaProgress) => void) => () => void;
  relaunchApp?: () => Promise<{ ok: boolean }>;
}

interface Window {
  panlemaDesktop?: PanlemaDesktopBridge;
}
