import crypto from 'node:crypto';
import os from 'node:os';
import type { NextFunction, Request, Response } from 'express';
import type {
  LicenseSource,
  LicenseStatusResponse,
  LicenseTier,
  VipFeatureItem,
} from '../../shared/types.js';
import { db, writeSystemLog } from '../db.js';

const LICENSE_STATUS_KEY = 'license_status';
const LICENSE_CUSTOM_HASHES_KEY = 'license_custom_code_hashes';

// SHA-256 hex digest of normalized built-in default VIP activation code (no plaintext in source)
const DEFAULT_VIP_CODE_HASH = 'e19dd3c4f857d375cc8d0e1fc2566062d301ccd7e437ca9427e62b3af5807356';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export const VIP_FEATURES: VipFeatureItem[] = [
  {
    id: 'multi_accounts',
    title: '多网盘不限账号',
    desc: '突破免费版 1 个真实网盘限制，支持同时绑定多个夸克 / 百度等真实网盘矩阵账号',
  },
  {
    id: 'ad_add_image',
    title: '广告植入工作台 & 图片广告植入',
    desc: '独立批量多目录广告植入、上传自定义推广二维码/海报图，并在一键转链自动携带图片广告',
  },
  {
    id: 'text_convert',
    title: '文本原位转链',
    desc: '保持原推广文案与换行排版，一键批量替换文内全部网盘链接与提取码',
  },
  {
    id: 'cross_transfer',
    title: '跨网盘搬运',
    desc: '跨不同网盘账号并发分片中转搬运文件与目录，支持断点暂停与重试',
  },
  {
    id: 'batch_rename',
    title: '独立批量重命名工作台',
    desc: '5 规则组合（洗水印 / 查找替换 / 正则 / 前后缀 / 剧集号规范化）批量执行改名',
  },
  {
    id: 'share_monitor',
    title: '分享数据监控',
    desc: '定时追踪重点分享链接的浏览与转存趋势，失效时自动触发告警通知',
  },
  {
    id: 'sync_smart_follow',
    title: '自动同步与智能追更',
    desc: '源目录增量自动同步 + 4K 剧集 / 连载课程智能追更出链',
  },
  {
    id: 'materials_merge',
    title: '素材合集归并',
    desc: '多条已测活素材一键归并为高转化专题合集帖并直发多平台队列',
  },
  {
    id: 'ai_organize_api',
    title: 'AI 智能整理刮削 & 开放 API Key',
    desc: 'AI 智能分类归档、TMDB 影视海报批量刮削以及开放 OpenAPI 密钥生成管理',
  },
];

interface StoredLicenseState {
  tier: LicenseTier;
  activatedAt: string | null;
  codeMasked: string | null;
  expiresAt: string | null;
  source: LicenseSource;
}

const DEFAULT_STORED_STATE: StoredLicenseState = {
  tier: 'free',
  activatedAt: null,
  codeMasked: null,
  expiresAt: null,
  source: 'none',
};

export function normalizeActivationCode(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

export function hashActivationCode(normalizedCode: string): string {
  return crypto.createHash('sha256').update(normalizedCode, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!SHA256_HEX_RE.test(a) || !SHA256_HEX_RE.test(b)) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskActivationCode(normalizedCode: string): string {
  if (normalizedCode.length >= 6) {
    return `${normalizedCode.slice(0, 1)}******${normalizedCode.slice(-2)}`;
  }
  if (normalizedCode.length >= 2) {
    return `${normalizedCode.slice(0, 1)}***`;
  }
  return '***';
}

function getMachineId(): string {
  const raw = `${os.hostname()}|${os.platform()}|${os.arch()}`;
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 32);
}

function readSettingJson<T>(key: string, fallback: T): T {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row?.value) return fallback;
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

function writeSettingJson(key: string, value: unknown): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, JSON.stringify(value));
}

function readStoredLicenseState(): StoredLicenseState {
  const raw = readSettingJson<Partial<StoredLicenseState>>(LICENSE_STATUS_KEY, DEFAULT_STORED_STATE);
  const tier: LicenseTier = raw?.tier === 'vip' ? 'vip' : 'free';
  const expiresAt = typeof raw?.expiresAt === 'string' && raw.expiresAt ? raw.expiresAt : null;

  // Automatically expire VIP if an expiration timestamp is set and already in the past
  if (tier === 'vip' && expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return { ...DEFAULT_STORED_STATE };
    }
  }

  return {
    tier,
    activatedAt: tier === 'vip' && typeof raw?.activatedAt === 'string' ? raw.activatedAt : null,
    codeMasked: tier === 'vip' && typeof raw?.codeMasked === 'string' ? raw.codeMasked : null,
    expiresAt: tier === 'vip' ? expiresAt : null,
    source:
      tier === 'vip' &&
      (raw?.source === 'remote' ||
        raw?.source === 'env' ||
        raw?.source === 'custom' ||
        raw?.source === 'builtin')
        ? raw.source
        : tier === 'vip'
        ? 'builtin'
        : 'none',
  };
}

export function getLicenseStatus(): LicenseStatusResponse {
  const state = readStoredLicenseState();
  return {
    tier: state.tier,
    isVip: state.tier === 'vip',
    activatedAt: state.activatedAt,
    codeMasked: state.codeMasked,
    expiresAt: state.expiresAt,
    source: state.source,
    vipFeatures: VIP_FEATURES,
  };
}

export function isVipActivated(): boolean {
  return readStoredLicenseState().tier === 'vip';
}

function parseEnvVipCodeHashes(): string[] {
  const raw = String(process.env.PANLEMA_VIP_CODES || '').trim();
  if (!raw) return [];
  const hashes: string[] = [];
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token.toLowerCase().startsWith('sha256:')) {
      const hex = token.slice(7).trim().toLowerCase();
      if (SHA256_HEX_RE.test(hex)) hashes.push(hex);
    } else {
      const normalized = normalizeActivationCode(token);
      if (normalized) hashes.push(hashActivationCode(normalized));
    }
  }
  return hashes;
}

function readCustomDbCodeHashes(): string[] {
  const list = readSettingJson<unknown>(LICENSE_CUSTOM_HASHES_KEY, []);
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => String(item || '').trim().toLowerCase())
    .map((item) => (item.startsWith('sha256:') ? item.slice(7).trim() : item))
    .filter((hex) => SHA256_HEX_RE.test(hex));
}

function isDefaultCodeDisabled(): boolean {
  const flag = String(process.env.PANLEMA_DISABLE_DEFAULT_CODE || '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

const INVALID_CODE_ERROR =
  '激活码无效，请核对后重试，或前往盘了嘛官网 panlama.com 获取 VIP 激活码';

export async function activateLicense(rawCode: string): Promise<
  | { ok: true; status: LicenseStatusResponse; message: string }
  | { ok: false; error: string }
> {
  const normalized = normalizeActivationCode(rawCode);
  if (!normalized) {
    return { ok: false, error: INVALID_CODE_ERROR };
  }

  let matchedSource: LicenseSource | null = null;
  let expiresAt: string | null = null;
  let remoteMessage = '';

  // Layer 1: Remote dynamic license verification (reserved for panlama.com official backend)
  const verifyUrl = String(process.env.PANLEMA_LICENSE_VERIFY_URL || '').trim();
  if (verifyUrl && /^https?:\/\//i.test(verifyUrl)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: normalized,
          machineId: getMachineId(),
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const data: any = await res.json().catch(() => null);
      if (res.ok && data && typeof data.valid === 'boolean') {
        if (data.valid) {
          matchedSource = 'remote';
          if (typeof data.expiresAt === 'string' && data.expiresAt.trim()) {
            expiresAt = data.expiresAt.trim();
          }
          if (typeof data.message === 'string' && data.message.trim()) {
            remoteMessage = data.message.trim();
          }
        } else {
          return {
            ok: false,
            error:
              (typeof data.message === 'string' && data.message.trim()) ||
              INVALID_CODE_ERROR,
          };
        }
      }
    } catch {
      // If remote verify is temporarily unreachable and local fallback is disabled, fail closed
      if (isDefaultCodeDisabled() && parseEnvVipCodeHashes().length === 0) {
        return {
          ok: false,
          error: '暂时无法连接官网激活验证服务，请检查网络后重试',
        };
      }
    }
  }

  const candidateHash = hashActivationCode(normalized);

  // Layer 2: Environment variable custom codes (PANLEMA_VIP_CODES)
  if (!matchedSource) {
    const envHashes = parseEnvVipCodeHashes();
    if (envHashes.some((h) => timingSafeHexEqual(candidateHash, h))) {
      matchedSource = 'env';
    }
  }

  // Layer 3: SQLite local custom code hashes + built-in default hash
  if (!matchedSource) {
    const customHashes = readCustomDbCodeHashes();
    if (customHashes.some((h) => timingSafeHexEqual(candidateHash, h))) {
      matchedSource = 'custom';
    }
  }

  if (!matchedSource && !isDefaultCodeDisabled()) {
    if (timingSafeHexEqual(candidateHash, DEFAULT_VIP_CODE_HASH)) {
      matchedSource = 'builtin';
    }
  }

  if (!matchedSource) {
    writeSystemLog('warn', 'license', 'VIP 激活码校验未通过');
    return { ok: false, error: INVALID_CODE_ERROR };
  }

  const now = new Date().toISOString();
  const nextState: StoredLicenseState = {
    tier: 'vip',
    activatedAt: now,
    codeMasked: maskActivationCode(normalized),
    expiresAt,
    source: matchedSource,
  };
  writeSettingJson(LICENSE_STATUS_KEY, nextState);
  writeSystemLog('success', 'license', `盘了嘛 VIP 激活成功（来源：${matchedSource}）`);

  return {
    ok: true,
    status: getLicenseStatus(),
    message: remoteMessage || '🎉 VIP 激活成功！全部 9 项升级版专属功能已立即解锁',
  };
}

export function deactivateLicense(): LicenseStatusResponse {
  writeSettingJson(LICENSE_STATUS_KEY, DEFAULT_STORED_STATE);
  writeSystemLog('info', 'license', '已取消本地 VIP 激活状态，恢复免费版');
  return getLicenseStatus();
}

export function sendVipRequired(res: Response, featureName: string): void {
  res.status(403).json({
    code: 'VIP_REQUIRED',
    feature: featureName,
    error: '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁',
  });
}

export function requireVip(featureName: string) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (isVipActivated()) {
      next();
      return;
    }
    sendVipRequired(res, featureName);
  };
}
