import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeHttpRequestOptions {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
  responseType?: 'text' | 'json' | 'base64';
  followRedirects?: boolean;
  timeoutMs?: number;
}

export interface NativeHttpResponse {
  status: number;
  ok: boolean;
  finalUrl: string;
  headers: Record<string, string>;
  setCookies: string[];
  data: string;
}

export interface NativeLoginWebViewOptions {
  provider: 'quark' | 'baidu';
  url?: string;
  targetCookieKeys?: string[];
  autoJumpApp?: boolean;
}

export interface NativeLoginWebViewResult {
  success: boolean;
  matched?: boolean;
  cancelled?: boolean;
  cookie: string;
  provider: string;
}

export interface NativeSaveImageOptions {
  base64: string;
  filename?: string;
  mimeType?: string;
}

export interface NativeSaveImageResult {
  saved: boolean;
  uri: string;
  path?: string;
}

export interface NativeShareContentOptions {
  text?: string;
  imageBase64?: string;
  title?: string;
}

export interface NativeShareContentResult {
  shared: boolean;
  copiedToClipboard: boolean;
}

export interface NativeInstalledAuthApps {
  quark: boolean;
  baiduNetdisk: boolean;
  baiduApp: boolean;
}

export interface NativeOpenAppForAuthOptions {
  provider: 'quark' | 'baidu';
  qrUrl: string;
  mode?: 'auto' | 'scan_gallery';
  qrDataUrl?: string;
}

export interface NativeOpenAppForAuthResult {
  launched: boolean;
  installed?: boolean;
  hasBaiduNetdiskOnly?: boolean;
  savedToGallery?: boolean;
  mode: 'direct_confirm' | 'scan_gallery' | 'use_webview_sso' | 'not_installed';
  appName: string;
  message: string;
}

export interface PanlemaNativePluginInterface {
  httpRequest(options: NativeHttpRequestOptions): Promise<NativeHttpResponse>;
  openLoginWebView(options: NativeLoginWebViewOptions): Promise<NativeLoginWebViewResult>;
  openAppForAuth?(options: NativeOpenAppForAuthOptions): Promise<NativeOpenAppForAuthResult>;
  checkInstalledAuthApps?(): Promise<NativeInstalledAuthApps>;
  saveImageToGallery(options: NativeSaveImageOptions): Promise<NativeSaveImageResult>;
  shareContent(options: NativeShareContentOptions): Promise<NativeShareContentResult>;
}

const CapacitorPanlemaNative = registerPlugin<PanlemaNativePluginInterface>('PanlemaNative');

let mockPlugin: PanlemaNativePluginInterface | null = null;
let forcedAndroidNative: boolean | null = null;

export function setNativeBridgeMock(mock: PanlemaNativePluginInterface | null): void {
  mockPlugin = mock;
}

export function setForceAndroidNative(force: boolean | null): void {
  forcedAndroidNative = force;
}

export function isAndroidNative(): boolean {
  if (forcedAndroidNative !== null) {
    return forcedAndroidNative;
  }
  if (typeof window !== 'undefined') {
    const win = window as any;
    if (win.__PANLEMA_ANDROID_MODE__ === true) {
      return true;
    }
    try {
      if (new URLSearchParams(window.location.search).get('android_mode') === '1') {
        return true;
      }
    } catch {
      // ignore
    }
  }
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getPanlemaNative(): PanlemaNativePluginInterface {
  if (mockPlugin) {
    return mockPlugin;
  }
  if (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__) {
    return (window as any).__PANLEMA_NATIVE_MOCK__ as PanlemaNativePluginInterface;
  }
  return CapacitorPanlemaNative;
}

export async function nativeHttpRequest(
  options: NativeHttpRequestOptions
): Promise<NativeHttpResponse> {
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    return getPanlemaNative().httpRequest(options);
  }
  if (Capacitor.isNativePlatform()) {
    return CapacitorPanlemaNative.httpRequest(options);
  }
  // Fallback when running Android preview mode inside a desktop browser
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
  try {
    const res = await fetch(options.url, {
      method: options.method || 'GET',
      headers: options.headers,
      body: options.body,
      redirect: options.followRedirects === false ? 'manual' : 'follow',
      signal: controller.signal,
    });
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return {
      status: res.status,
      ok: res.ok,
      finalUrl: res.url || options.url,
      headers,
      setCookies: [],
      data: text,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function nativeOpenLoginWebView(
  options: NativeLoginWebViewOptions
): Promise<NativeLoginWebViewResult> {
  return getPanlemaNative().openLoginWebView(options);
}

export async function nativeSaveImageToGallery(
  options: NativeSaveImageOptions
): Promise<NativeSaveImageResult> {
  return getPanlemaNative().saveImageToGallery(options);
}

export async function nativeShareContent(
  options: NativeShareContentOptions
): Promise<NativeShareContentResult> {
  return getPanlemaNative().shareContent(options);
}

export async function nativeCheckInstalledAuthApps(): Promise<NativeInstalledAuthApps> {
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.checkInstalledAuthApps === 'function') {
      return plugin.checkInstalledAuthApps();
    }
  }
  if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.checkInstalledAuthApps === 'function') {
    return CapacitorPanlemaNative.checkInstalledAuthApps();
  }
  return { quark: false, baiduNetdisk: false, baiduApp: false };
}

export async function nativeOpenAppForAuth(
  options: NativeOpenAppForAuthOptions
): Promise<NativeOpenAppForAuthResult> {
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.openAppForAuth === 'function') {
      return plugin.openAppForAuth(options);
    }
  }
  if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.openAppForAuth === 'function') {
    return CapacitorPanlemaNative.openAppForAuth(options);
  }
  return {
    launched: false,
    installed: false,
    mode: 'not_installed',
    appName: options.provider === 'quark' ? '夸克 App' : '百度网盘 App',
    message: '当前环境不支持原生唤起，请使用网页登录或扫码',
  };
}
