import { Capacitor } from '@capacitor/core';
import { isAndroidNative, nativeHttpRequest } from '../mobile-engine/nativeBridge';

export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '1.0.3';

export const DEFAULT_APP_UPDATE_URL = 'https://panlama.com/app-version.json';
export const DEFAULT_FALLBACK_DOWNLOAD_URL = 'https://panlama.com/tools';
export const SKIPPED_VERSION_STORAGE_KEY = 'panlema_skipped_version';

export type ClientPlatform = 'mac' | 'win' | 'android' | 'web';

export interface AppVersionDownloads {
  mac?: string;
  win?: string;
  windows?: string;
  android?: string;
  web?: string;
  fallback?: string;
}

export interface AppOtaPackage {
  version: string;
  bundleUrl: string;
  sha256: string;
  minShellVersion?: string;
  sizeBytes?: number;
}

export interface AppVersionManifest {
  latest: string;
  minVersion?: string;
  forceUpdate?: boolean;
  releasedAt?: string;
  title?: string;
  notes?: string[];
  downloads?: AppVersionDownloads;
  ota?: AppOtaPackage;
}

export interface PlatformDetectEnv {
  isAndroidNative?: boolean;
  isDesktop?: boolean;
  desktopPlatform?: string;
  userAgent?: string;
  navigatorPlatform?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CheckAppUpdateOptions {
  manual?: boolean;
  timeoutMs?: number;
  currentVersion?: string;
  shellVersion?: string;
  otaSupported?: boolean;
  updateUrl?: string;
  platform?: ClientPlatform;
  fetchImpl?: typeof fetch;
  storage?: StorageLike | null;
}

export interface AppUpdateCheckResult {
  hasUpdate: boolean;
  suppressedBySkip: boolean;
  forceUpdate: boolean;
  currentVersion: string;
  shellVersion?: string;
  latestVersion: string;
  releasedAt: string;
  title: string;
  notes: string[];
  downloadUrl: string;
  platform: ClientPlatform;
  ota?: AppOtaPackage | null;
  otaEligible: boolean;
  otaIneligibleReason?: string;
  error?: string;
  friendlyMessage?: string;
}

export const UPDATE_CONNECT_ERROR_MESSAGE = '暂时无法连接更新服务，请稍后再试';

interface ParsedSemver {
  numbers: number[];
  prerelease: string[];
}

function parseSemver(raw: string): ParsedSemver {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^[vV]/, '')
    .split('+')[0];

  if (!cleaned) {
    return { numbers: [0, 0, 0], prerelease: [] };
  }

  const dashIdx = cleaned.indexOf('-');
  const mainPart = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const prePart = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';

  const numbers = mainPart.split('.').map((seg) => {
    const n = Number.parseInt(seg, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  while (numbers.length < 3) {
    numbers.push(0);
  }

  const prerelease = prePart
    ? prePart
        .split('.')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return { numbers, prerelease };
}

/**
 * Compare two semantic version strings.
 * Returns 1 if remote > current, -1 if remote < current, 0 if equal.
 */
export function compareSemver(remote: string, current: string): number {
  const a = parseSemver(remote);
  const b = parseSemver(current);
  const len = Math.max(a.numbers.length, b.numbers.length);

  for (let i = 0; i < len; i++) {
    const na = a.numbers[i] ?? 0;
    const nb = b.numbers[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }

  // Same core numbers: stable release > prerelease
  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const preLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < preLen; i++) {
    const pa = aPre[i];
    const pb = bPre[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;

    const aNum = /^\d+$/.test(pa);
    const bNum = /^\d+$/.test(pb);
    if (aNum && bNum) {
      const diff = Number(pa) - Number(pb);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else {
      return pa > pb ? 1 : -1;
    }
  }

  return 0;
}

export function getAppUpdateUrl(): string {
  const viteUrl = import.meta.env?.VITE_APP_UPDATE_URL;
  if (typeof viteUrl === 'string' && viteUrl.trim()) {
    return viteUrl.trim();
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const nodeUrl = proc?.env?.VITE_APP_UPDATE_URL;
  if (typeof nodeUrl === 'string' && nodeUrl.trim()) {
    return nodeUrl.trim();
  }
  return DEFAULT_APP_UPDATE_URL;
}

export function isSafeHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function detectClientPlatform(env?: PlatformDetectEnv): ClientPlatform {
  const win = typeof window !== 'undefined' ? window : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const androidFlag = env?.isAndroidNative ?? isAndroidNative();
  if (androidFlag) {
    return 'android';
  }

  const desktopBridge = win?.panlemaDesktop;
  const isDesktop = env?.isDesktop ?? Boolean(desktopBridge?.isDesktop);
  const desktopPlatform = (env?.desktopPlatform ?? desktopBridge?.platform ?? '').toLowerCase();
  const ua = env?.userAgent ?? nav?.userAgent ?? '';
  const navPlatform = (env?.navigatorPlatform ?? nav?.platform ?? '').toLowerCase();

  if (isDesktop || desktopPlatform || /electron/i.test(ua)) {
    const probes = [desktopPlatform, ua, navPlatform];
    for (const raw of probes) {
      if (!raw) continue;
      const p = raw.toLowerCase();
      if (/darwin|macintosh|mac os|macintel|macarm|\bmac\b/i.test(p)) {
        return 'mac';
      }
      if (/win32|win64|windows|\bwin\b/i.test(p)) {
        return 'win';
      }
    }
  }

  return 'web';
}

export function getClientPlatformLabel(platform: ClientPlatform): string {
  switch (platform) {
    case 'mac':
      return 'macOS 桌面端';
    case 'win':
      return 'Windows 桌面端';
    case 'android':
      return '安卓客户端';
    default:
      return '网页工作台';
  }
}

export function pickDownloadUrl(
  downloads?: AppVersionDownloads | null,
  platform: ClientPlatform = detectClientPlatform()
): string {
  const candidates: Array<string | undefined> = [];
  if (downloads) {
    if (platform === 'mac') {
      candidates.push(downloads.mac);
    } else if (platform === 'win') {
      candidates.push(downloads.win, downloads.windows);
    } else if (platform === 'android') {
      candidates.push(downloads.android);
    } else {
      candidates.push(downloads.web);
    }
    candidates.push(downloads.fallback);
  }

  for (const url of candidates) {
    if (isSafeHttpUrl(url)) {
      return url.trim();
    }
  }
  return DEFAULT_FALLBACK_DOWNLOAD_URL;
}

function getSafeStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function getSkippedVersion(storage?: StorageLike | null): string {
  const store = getSafeStorage(storage);
  if (!store) return '';
  try {
    return (store.getItem(SKIPPED_VERSION_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSkippedVersion(version: string, storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    const cleaned = String(version || '').trim().replace(/^[vV]/, '');
    if (cleaned) {
      store.setItem(SKIPPED_VERSION_STORAGE_KEY, cleaned);
    }
  } catch {
    // ignore
  }
}

export function clearSkippedVersion(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.removeItem(SKIPPED_VERSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function openUpdateDownloadUrl(url: string): Promise<boolean> {
  const safeUrl = isSafeHttpUrl(url) ? url.trim() : DEFAULT_FALLBACK_DOWNLOAD_URL;
  if (typeof window === 'undefined') return false;

  // Prefer desktop preload bridge so links always open in the OS default browser,
  // never navigating inside the app window.
  if (window.panlemaDesktop && typeof window.panlemaDesktop.openExternal === 'function') {
    try {
      const res = await window.panlemaDesktop.openExternal(safeUrl);
      if (res?.ok) return true;
    } catch {
      // fall through to window.open (handled safely by Electron setWindowOpenHandler)
    }
  }

  if (typeof window.open === 'function') {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    return true;
  }

  return false;
}

function normalizeManifest(raw: any): AppVersionManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const latestRaw = String(raw.latest || raw.version || '').trim().replace(/^[vV]/, '');
  if (!latestRaw) return null;

  let notes: string[] = [];
  const rawNotes = raw.notes ?? raw.releaseNotes ?? raw.changelog;
  if (Array.isArray(rawNotes)) {
    notes = rawNotes.map((item) => String(item || '').trim()).filter(Boolean);
  } else if (typeof rawNotes === 'string' && rawNotes.trim()) {
    notes = rawNotes
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean);
  }

  const downloadsRaw = raw.downloads && typeof raw.downloads === 'object' ? raw.downloads : {};
  const downloads: AppVersionDownloads = {
    mac: typeof downloadsRaw.mac === 'string' ? downloadsRaw.mac : undefined,
    win: typeof downloadsRaw.win === 'string' ? downloadsRaw.win : undefined,
    windows: typeof downloadsRaw.windows === 'string' ? downloadsRaw.windows : undefined,
    android: typeof downloadsRaw.android === 'string' ? downloadsRaw.android : undefined,
    web: typeof downloadsRaw.web === 'string' ? downloadsRaw.web : undefined,
    fallback: typeof downloadsRaw.fallback === 'string' ? downloadsRaw.fallback : undefined,
  };

  let ota: AppOtaPackage | undefined;
  if (raw.ota && typeof raw.ota === 'object') {
    const otaVersion = String(raw.ota.version || latestRaw).trim().replace(/^[vV]/, '');
    const bundleUrl = String(raw.ota.bundleUrl || '').trim();
    const sha256 = String(raw.ota.sha256 || '').trim().toLowerCase();
    const minShellVersion =
      typeof raw.ota.minShellVersion === 'string' && raw.ota.minShellVersion.trim()
        ? raw.ota.minShellVersion.trim().replace(/^[vV]/, '')
        : undefined;
    const sizeBytes =
      typeof raw.ota.sizeBytes === 'number' && raw.ota.sizeBytes > 0 ? raw.ota.sizeBytes : undefined;
    if (otaVersion && isSafeHttpUrl(bundleUrl) && /^[a-f0-9]{64}$/i.test(sha256)) {
      ota = { version: otaVersion, bundleUrl, sha256, minShellVersion, sizeBytes };
    }
  }

  return {
    latest: latestRaw,
    minVersion:
      typeof raw.minVersion === 'string' && raw.minVersion.trim()
        ? raw.minVersion.trim().replace(/^[vV]/, '')
        : undefined,
    forceUpdate: Boolean(raw.forceUpdate || raw.force),
    releasedAt: typeof raw.releasedAt === 'string' ? raw.releasedAt.trim() : '',
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    notes,
    downloads,
    ota,
  };
}

export function evaluateOtaCompatibility(
  ota: AppOtaPackage | null | undefined,
  opts: {
    platform: ClientPlatform;
    currentVersion: string;
    shellVersion: string;
    otaSupported: boolean;
  }
): { eligible: boolean; reason?: string } {
  if (!ota) return { eligible: false, reason: 'no_ota_manifest' };
  if (opts.platform !== 'mac' && opts.platform !== 'win') {
    return { eligible: false, reason: 'non_desktop_platform' };
  }
  if (!opts.otaSupported) {
    return { eligible: false, reason: 'desktop_bridge_unavailable' };
  }
  if (compareSemver(ota.version, opts.currentVersion) <= 0) {
    return { eligible: false, reason: 'ota_not_newer' };
  }
  if (ota.minShellVersion && compareSemver(opts.shellVersion, ota.minShellVersion) < 0) {
    return { eligible: false, reason: 'shell_version_too_old' };
  }
  return { eligible: true };
}

async function fetchManifestPayload(
  url: string,
  timeoutMs: number,
  customFetch?: typeof fetch
): Promise<unknown> {
  // On real Android native build without a custom fetch override, use native bridge
  // to avoid WebView cross-origin restrictions.
  if (!customFetch) {
    try {
      if (Capacitor.isNativePlatform()) {
        const nativeRes = await nativeHttpRequest({
          url,
          method: 'GET',
          headers: {
            'Cache-Control': 'no-cache, no-store',
            Pragma: 'no-cache',
          },
          timeoutMs,
        });
        if (!nativeRes.ok) {
          throw new Error(`status_${nativeRes.status}`);
        }
        return JSON.parse(nativeRes.data);
      }
    } catch (err) {
      // If Capacitor itself wasn't native, fall through; otherwise rethrow so caller handles cleanly
      if (Capacitor.isNativePlatform()) {
        throw err;
      }
    }
  }

  const fetchFn = customFetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch_unavailable');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, timeoutMs));

  try {
    const res = await fetchFn(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`status_${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function checkAppUpdate(
  options: CheckAppUpdateOptions = {}
): Promise<AppUpdateCheckResult> {
  const manual = Boolean(options.manual);
  const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 5000;
  let resolvedCurrent = (options.currentVersion || APP_VERSION).trim().replace(/^[vV]/, '');
  let resolvedShell = (options.shellVersion || resolvedCurrent).trim().replace(/^[vV]/, '');
  const desktopBridge = typeof window !== 'undefined' ? window.panlemaDesktop : undefined;
  let resolvedOtaSupported =
    options.otaSupported !== undefined
      ? Boolean(options.otaSupported)
      : Boolean(desktopBridge?.isDesktop && typeof desktopBridge.applyOtaUpdate === 'function');

  if (!options.currentVersion && !options.shellVersion && desktopBridge?.getDesktopInfo) {
    try {
      const info = await desktopBridge.getDesktopInfo();
      if (info?.activeVersion || info?.version) {
        resolvedCurrent = String(info.activeVersion || info.version).trim().replace(/^[vV]/, '');
      }
      if (info?.shellVersion) {
        resolvedShell = String(info.shellVersion).trim().replace(/^[vV]/, '');
      }
      if (typeof info?.otaSupported === 'boolean' && options.otaSupported === undefined) {
        resolvedOtaSupported = info.otaSupported && typeof desktopBridge.applyOtaUpdate === 'function';
      }
    } catch {
      // ignore desktop info error
    }
  }

  const currentVersion = resolvedCurrent;
  const shellVersion = resolvedShell;
  const platform = options.platform || detectClientPlatform();
  const updateUrl = (options.updateUrl || getAppUpdateUrl()).trim();

  const buildErrorResult = (errorReason: string): AppUpdateCheckResult => ({
    hasUpdate: false,
    suppressedBySkip: false,
    forceUpdate: false,
    currentVersion,
    shellVersion,
    latestVersion: currentVersion,
    releasedAt: '',
    title: '',
    notes: [],
    downloadUrl: DEFAULT_FALLBACK_DOWNLOAD_URL,
    platform,
    ota: null,
    otaEligible: false,
    error: errorReason,
    ...(manual ? { friendlyMessage: UPDATE_CONNECT_ERROR_MESSAGE } : {}),
  });

  if (!options.fetchImpl && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return buildErrorResult('offline');
  }

  if (!isSafeHttpUrl(updateUrl)) {
    return buildErrorResult('invalid_update_url');
  }

  try {
    const raw = await fetchManifestPayload(updateUrl, timeoutMs, options.fetchImpl);
    const manifest = normalizeManifest(raw);
    if (!manifest) {
      return buildErrorResult('invalid_manifest');
    }

    const downloadUrl = pickDownloadUrl(manifest.downloads, platform);
    const isNewer = compareSemver(manifest.latest, currentVersion) > 0;
    const otaCheck = evaluateOtaCompatibility(manifest.ota, {
      platform,
      currentVersion,
      shellVersion,
      otaSupported: resolvedOtaSupported,
    });

    if (!isNewer) {
      return {
        hasUpdate: false,
        suppressedBySkip: false,
        forceUpdate: false,
        currentVersion,
        shellVersion,
        latestVersion: manifest.latest,
        releasedAt: manifest.releasedAt || '',
        title: manifest.title || '',
        notes: manifest.notes || [],
        downloadUrl,
        platform,
        ota: manifest.ota || null,
        otaEligible: false,
        friendlyMessage: `当前已是最新版本 v${currentVersion}`,
      };
    }

    const forceByMinVersion =
      Boolean(manifest.minVersion) && compareSemver(manifest.minVersion!, currentVersion) > 0;
    const forceUpdate = Boolean(manifest.forceUpdate) || forceByMinVersion;

    const skippedVersion = getSkippedVersion(options.storage);
    const isSkipped =
      Boolean(skippedVersion) && compareSemver(manifest.latest, skippedVersion) === 0;

    if (isSkipped && !manual && !forceUpdate) {
      return {
        hasUpdate: false,
        suppressedBySkip: true,
        forceUpdate: false,
        currentVersion,
        shellVersion,
        latestVersion: manifest.latest,
        releasedAt: manifest.releasedAt || '',
        title: manifest.title || `发现新版本 v${manifest.latest}`,
        notes: manifest.notes || [],
        downloadUrl,
        platform,
        ota: manifest.ota || null,
        otaEligible: otaCheck.eligible,
        otaIneligibleReason: otaCheck.reason,
      };
    }

    return {
      hasUpdate: true,
      suppressedBySkip: false,
      forceUpdate,
      currentVersion,
      shellVersion,
      latestVersion: manifest.latest,
      releasedAt: manifest.releasedAt || '',
      title: manifest.title || `发现新版本 v${manifest.latest}`,
      notes: manifest.notes || [],
      downloadUrl,
      platform,
      ota: manifest.ota || null,
      otaEligible: otaCheck.eligible,
      otaIneligibleReason: otaCheck.reason,
    };
  } catch (err: any) {
    const reason =
      err?.name === 'AbortError'
        ? 'timeout'
        : String(err?.message || err || 'network_error');
    return buildErrorResult(reason);
  }
}
