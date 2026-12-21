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

export interface PanlemaNativePluginInterface {
  httpRequest(options: NativeHttpRequestOptions): Promise<NativeHttpResponse>;
  openLoginWebView(options: NativeLoginWebViewOptions): Promise<NativeLoginWebViewResult>;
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
