import type { SpeedProfile } from '../../shared/types.js';

export interface SpeedConfig {
  id: SpeedProfile;
  label: string;
  description: string;
  minDelayMs: number;
  maxDelayMs: number;
  sandboxDelayMs: number;
}

export const SPEED_PROFILES: Record<SpeedProfile, SpeedConfig> = {
  safe: {
    id: 'safe',
    label: '保守防封（推荐新手）',
    description: '每步操作自动放慢节奏，模拟真人手工点击，最安全稳妥',
    minDelayMs: 900,
    maxDelayMs: 1800,
    sandboxDelayMs: 60,
  },
  balanced: {
    id: 'balanced',
    label: '均衡日常',
    description: '兼顾速度与稳定，适合每天几十条链接的常规运营',
    minDelayMs: 450,
    maxDelayMs: 950,
    sandboxDelayMs: 35,
  },
  fast: {
    id: 'fast',
    label: '极速批量',
    description: '最快完成批量处理，适合大批量集中整理（建议主力号谨慎使用）',
    minDelayMs: 180,
    maxDelayMs: 400,
    sandboxDelayMs: 15,
  },
};

export async function waitBySpeedProfile(
  profile: SpeedProfile,
  isSandbox: boolean
): Promise<void> {
  const cfg = SPEED_PROFILES[profile] || SPEED_PROFILES.safe;
  const delay = isSandbox
    ? cfg.sandboxDelayMs
    : cfg.minDelayMs + Math.floor(Math.random() * (cfg.maxDelayMs - cfg.minDelayMs));
  await new Promise((resolve) => setTimeout(resolve, delay));
}
