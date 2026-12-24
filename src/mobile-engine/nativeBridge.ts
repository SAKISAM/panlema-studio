import { Capacitor, registerPlugin } from '@capacitor/core';
import { md5Hex, sha1Hex, uint8ToBase64, utf8ToUint8 } from './cryptoUtils';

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
  verifyMode?: boolean;
  seedCookie?: string;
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

export interface NativeStreamProgressEvent {
  streamId: string;
  phase: 'download' | 'upload';
  loadedBytes: number;
  totalBytes: number;
}

export interface NativeDownloadTempOptions {
  url: string;
  headers?: Record<string, string>;
  driveType?: 'quark' | 'uc' | 'baidu';
  streamId?: string;
  blockSize?: number;
  timeoutMs?: number;
  onProgress?: (event: NativeStreamProgressEvent) => void;
}

export interface NativeDownloadTempResult {
  ok: boolean;
  status: number;
  tempPath: string;
  sizeBytes: number;
  md5: string;
  sha1: string;
  blockMd5List: string[];
  error?: string;
}

export interface NativeUploadChunkOptions {
  tempPath: string;
  offset: number;
  length: number;
  url: string;
  method?: 'PUT' | 'POST';
  mode?: 'raw' | 'multipart';
  fileName?: string;
  mimeType?: string;
  headers?: Record<string, string>;
  streamId?: string;
  timeoutMs?: number;
  onProgress?: (event: NativeStreamProgressEvent) => void;
}

export interface NativeUploadChunkResult {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  data: string;
}

export interface PanlemaNativePluginInterface {
  httpRequest(options: NativeHttpRequestOptions): Promise<NativeHttpResponse>;
  downloadToTempFile?(options: NativeDownloadTempOptions): Promise<NativeDownloadTempResult>;
  uploadTempFileChunk?(options: NativeUploadChunkOptions): Promise<NativeUploadChunkResult>;
  deleteTempFile?(options: { tempPath: string }): Promise<{ deleted: boolean }>;
  abortStream?(options: { streamId: string }): Promise<{ aborted: boolean }>;
  openLoginWebView(options: NativeLoginWebViewOptions): Promise<NativeLoginWebViewResult>;
  openAppForAuth?(options: NativeOpenAppForAuthOptions): Promise<NativeOpenAppForAuthResult>;
  checkInstalledAuthApps?(): Promise<NativeInstalledAuthApps>;
  saveImageToGallery(options: NativeSaveImageOptions): Promise<NativeSaveImageResult>;
  shareContent(options: NativeShareContentOptions): Promise<NativeShareContentResult>;
  addListener?(
    eventName: 'streamProgress',
    listenerFunc: (event: NativeStreamProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => Promise<void> };
}

const CapacitorPanlemaNative = registerPlugin<PanlemaNativePluginInterface>('PanlemaNative');

const streamProgressSubscribers = new Map<string, (event: NativeStreamProgressEvent) => void>();
let nativeStreamListenerAttached = false;

function ensureNativeStreamProgressListener(): void {
  if (nativeStreamListenerAttached) return;
  try {
    if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.addListener === 'function') {
      nativeStreamListenerAttached = true;
      void Promise.resolve(
        CapacitorPanlemaNative.addListener('streamProgress', (evt) => {
          if (!evt?.streamId) return;
          const cb = streamProgressSubscribers.get(evt.streamId);
          if (cb) {
            try {
              cb(evt);
            } catch {
              // ignore callback error
            }
          }
        })
      ).catch(() => {
        nativeStreamListenerAttached = false;
      });
    }
  } catch {
    nativeStreamListenerAttached = false;
  }
}

function withBridgeTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  const guardMs = Math.max(8000, timeoutMs);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timeout after ${guardMs}ms`));
    }, guardMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

let mockPlugin: PanlemaNativePluginInterface | null = null;
let forcedAndroidNative: boolean | null = null;

export function setNativeBridgeMock(mock: PanlemaNativePluginInterface | null): void {
  mockPlugin = mock;
}

export function setForceAndroidNative(force: boolean | null): void {
  forcedAndroidNative = force;
}

export function isRealCapacitorAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function isBrowserDesktopSim(): boolean {
  return (
    typeof window !== 'undefined' &&
    !isRealCapacitorAndroid() &&
    !mockPlugin &&
    !(window as any).__PANLEMA_NATIVE_MOCK__
  );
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
        win.__PANLEMA_ANDROID_MODE__ = true;
        return true;
      }
    } catch {
      // ignore
    }
  }
  return isRealCapacitorAndroid();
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
    const reqTimeout = Math.max(5000, options.timeoutMs ?? 15000);
    return withBridgeTimeout(
      CapacitorPanlemaNative.httpRequest(options),
      reqTimeout + 8000,
      'Native HTTP request'
    );
  }
  // Desktop browser Android simulator (?android_mode=1): route through localhost Node native bridge proxy
  if (isBrowserDesktopSim()) {
    const proxyRes = await fetch('/api/mobile-sim/http', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    });
    const proxyJson = await proxyRes.json().catch(() => null);
    if (!proxyRes.ok || !proxyJson || proxyJson.error) {
      throw new Error(proxyJson?.error || `Simulator HTTP proxy error (${proxyRes.status})`);
    }
    return proxyJson as NativeHttpResponse;
  }

  // Fallback when running without simulator backend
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
  if (isBrowserDesktopSim()) {
    return {
      success: false,
      cancelled: true,
      cookie: '',
      provider: options.provider,
    };
  }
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

// Virtual temp store used only when testing in Node unit tests or desktop browser preview mode
const virtualTempFiles = new Map<string, Uint8Array>();

function isSameDriveHost(driveType: string | undefined, hostname: string): boolean {
  const h = (hostname || '').toLowerCase();
  if (!h) return false;
  if (driveType === 'quark') return h === 'quark.cn' || h.endsWith('.quark.cn');
  if (driveType === 'uc') return h === 'uc.cn' || h.endsWith('.uc.cn');
  if (driveType === 'baidu') {
    return h === 'baidu.com' || h.endsWith('.baidu.com') || h === 'baidupcs.com' || h.endsWith('.baidupcs.com');
  }
  return false;
}

function mergeCookieJarString(baseCookie: string, setCookies: string[] | undefined): string {
  if (!Array.isArray(setCookies) || setCookies.length === 0) return baseCookie;
  const jar = new Map<string, string>();
  for (const seg of (baseCookie || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx > 0) {
      const k = seg.slice(0, idx).trim();
      const v = seg.slice(idx + 1).trim();
      if (k) jar.set(k, v);
    }
  }
  for (const sc of setCookies) {
    const first = String(sc || '').split(';', 1)[0] || '';
    const idx = first.indexOf('=');
    if (idx > 0) {
      const k = first.slice(0, idx).trim();
      const v = first.slice(idx + 1).trim();
      if (k && v) jar.set(k, v);
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function nativeDownloadToTempFile(
  options: NativeDownloadTempOptions
): Promise<NativeDownloadTempResult> {
  const { onProgress, ...nativeOptions } = options;
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.downloadToTempFile === 'function') {
      return plugin.downloadToTempFile(options);
    }
  } else if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.downloadToTempFile === 'function') {
    if (onProgress && nativeOptions.streamId) {
      ensureNativeStreamProgressListener();
      streamProgressSubscribers.set(nativeOptions.streamId, onProgress);
    }
    try {
      return await CapacitorPanlemaNative.downloadToTempFile(nativeOptions);
    } finally {
      if (nativeOptions.streamId) {
        streamProgressSubscribers.delete(nativeOptions.streamId);
      }
    }
  } else if (isBrowserDesktopSim()) {
    const proxyRes = await fetch('/api/mobile-sim/download-temp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nativeOptions),
    });
    const proxyJson = await proxyRes.json().catch(() => null);
    if (!proxyRes.ok || !proxyJson || (proxyJson.error && proxyJson.ok === undefined)) {
      throw new Error(proxyJson?.error || `Simulator stream download failed (${proxyRes.status})`);
    }
    if (proxyJson.ok) {
      onProgress?.({
        streamId: options.streamId || '',
        phase: 'download',
        loadedBytes: Number(proxyJson.sizeBytes || 0),
        totalBytes: Number(proxyJson.sizeBytes || 0),
      });
    }
    return proxyJson as NativeDownloadTempResult;
  }

  // Fallback for Node unit tests / browser preview
  const initHeaders = options.headers || {};
  let activeCookie = String(initHeaders.Cookie || initHeaders.cookie || '').trim();
  const baseUa = initHeaders['User-Agent'] || initHeaders['user-agent'] || '';
  const baseReferer = initHeaders.Referer || initHeaders.referer || '';
  const baseOrigin = initHeaders.Origin || initHeaders.origin || '';
  let currentUrl = options.url;
  let finalRes: NativeHttpResponse | null = null;

  for (let hop = 0; hop <= 6; hop++) {
    let host = '';
    try {
      host = new URL(currentUrl).hostname;
    } catch {
      // ignore
    }
    const reqHeaders: Record<string, string> = {};
    if (baseUa) reqHeaders['User-Agent'] = baseUa;
    if (hop === 0 || isSameDriveHost(options.driveType, host)) {
      if (activeCookie) reqHeaders.Cookie = activeCookie;
      if (baseReferer) reqHeaders.Referer = baseReferer;
      if (baseOrigin) reqHeaders.Origin = baseOrigin;
    }
    const res = await nativeHttpRequest({
      url: currentUrl,
      method: 'GET',
      headers: reqHeaders,
      responseType: 'base64',
      followRedirects: false,
      timeoutMs: options.timeoutMs ?? 60000,
    });
    activeCookie = mergeCookieJarString(activeCookie, res.setCookies);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers?.location || '';
      if (!loc) {
        finalRes = res;
        break;
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    finalRes = res;
    break;
  }

  if (!finalRes || !finalRes.ok) {
    return {
      ok: false,
      status: finalRes?.status || 502,
      tempPath: '',
      sizeBytes: 0,
      md5: '',
      sha1: '',
      blockMd5List: [],
      error: `HTTP ${finalRes?.status || 502}`,
    };
  }

  let bytes: Uint8Array;
  const rawData = finalRes.data || '';
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(rawData) && rawData.length % 4 === 0 && rawData.length > 0) {
    try {
      bytes = base64ToUint8(rawData);
    } catch {
      bytes = utf8ToUint8(rawData);
    }
  } else {
    bytes = utf8ToUint8(rawData);
  }

  const blockSize = options.blockSize && options.blockSize >= 256 * 1024 ? options.blockSize : 4 * 1024 * 1024;
  const blockMd5List: string[] = [];
  if (bytes.length === 0) {
    blockMd5List.push(md5Hex(bytes));
  } else {
    for (let off = 0; off < bytes.length; off += blockSize) {
      blockMd5List.push(md5Hex(bytes.subarray(off, Math.min(bytes.length, off + blockSize))));
    }
  }

  const tempPath = `/virtual-cache/cross_transfer/ct_${Date.now()}_${Math.random().toString(36).slice(2, 10)}.part`;
  virtualTempFiles.set(tempPath, bytes);
  onProgress?.({
    streamId: options.streamId || '',
    phase: 'download',
    loadedBytes: bytes.length,
    totalBytes: bytes.length,
  });
  return {
    ok: true,
    status: finalRes.status,
    tempPath,
    sizeBytes: bytes.length,
    md5: md5Hex(bytes),
    sha1: await sha1Hex(bytes),
    blockMd5List,
  };
}

export async function nativeUploadTempFileChunk(
  options: NativeUploadChunkOptions
): Promise<NativeUploadChunkResult> {
  const { onProgress, ...nativeOptions } = options;
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.uploadTempFileChunk === 'function') {
      return plugin.uploadTempFileChunk(options);
    }
  } else if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.uploadTempFileChunk === 'function') {
    if (onProgress && nativeOptions.streamId) {
      ensureNativeStreamProgressListener();
      streamProgressSubscribers.set(nativeOptions.streamId, onProgress);
    }
    try {
      return await CapacitorPanlemaNative.uploadTempFileChunk(nativeOptions);
    } finally {
      if (nativeOptions.streamId) {
        streamProgressSubscribers.delete(nativeOptions.streamId);
      }
    }
  } else if (isBrowserDesktopSim()) {
    const proxyRes = await fetch('/api/mobile-sim/upload-chunk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nativeOptions),
    });
    const proxyJson = await proxyRes.json().catch(() => null);
    if (!proxyRes.ok || !proxyJson || (proxyJson.error && proxyJson.ok === undefined)) {
      throw new Error(proxyJson?.error || `Simulator chunk upload failed (${proxyRes.status})`);
    }
    onProgress?.({
      streamId: options.streamId || '',
      phase: 'upload',
      loadedBytes: Number(options.length || 0),
      totalBytes: Number(options.length || 0),
    });
    return proxyJson as NativeUploadChunkResult;
  }

  const full = virtualTempFiles.get(options.tempPath);
  if (!full) {
    throw new Error('Virtual temp file not found');
  }
  const slice = full.subarray(options.offset, Math.min(full.length, options.offset + options.length));
  const headers = { ...(options.headers || {}) };
  let payload = slice;

  if (options.mode === 'multipart') {
    const boundary = `----PanlemaBoundary${Date.now()}`;
    const safeName = (options.fileName || 'chunk.bin').replace(/["\r\n]/g, '_');
    const pre = utf8ToUint8(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${options.mimeType || 'application/octet-stream'}\r\n\r\n`
    );
    const suf = utf8ToUint8(`\r\n--${boundary}--\r\n`);
    const combined = new Uint8Array(pre.length + slice.length + suf.length);
    combined.set(pre, 0);
    combined.set(slice, pre.length);
    combined.set(suf, pre.length + slice.length);
    payload = combined;
    headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
  }

  const res = await nativeHttpRequest({
    url: options.url,
    method: options.method || 'PUT',
    headers,
    bodyBase64: uint8ToBase64(payload),
    timeoutMs: options.timeoutMs ?? 60000,
  });
  return {
    ok: res.ok,
    status: res.status,
    headers: res.headers || {},
    data: res.data || '',
  };
}

export async function nativeDeleteTempFile(tempPath: string): Promise<void> {
  if (!tempPath) return;
  if (virtualTempFiles.has(tempPath)) {
    virtualTempFiles.delete(tempPath);
    return;
  }
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.deleteTempFile === 'function') {
      await plugin.deleteTempFile({ tempPath }).catch(() => {});
      return;
    }
  }
  if (isBrowserDesktopSim()) {
    await fetch('/api/mobile-sim/delete-temp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempPath }),
    }).catch(() => {});
    return;
  }
  if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.deleteTempFile === 'function') {
    await CapacitorPanlemaNative.deleteTempFile({ tempPath }).catch(() => {});
  }
}

export async function nativeAbortStream(streamId: string): Promise<void> {
  if (!streamId) return;
  if (mockPlugin || (typeof window !== 'undefined' && (window as any).__PANLEMA_NATIVE_MOCK__)) {
    const plugin = getPanlemaNative();
    if (typeof plugin.abortStream === 'function') {
      await plugin.abortStream({ streamId }).catch(() => {});
      return;
    }
  }
  if (Capacitor.isNativePlatform() && typeof CapacitorPanlemaNative.abortStream === 'function') {
    await CapacitorPanlemaNative.abortStream({ streamId }).catch(() => {});
  }
}
