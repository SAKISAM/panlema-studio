export type PromoCardRatio = '3:4' | '9:16' | '16:9';
export type PromoCardThemeId = 'blue_clean' | 'xhs_coral' | 'cinema_dark' | 'emerald_fresh';

export interface PromoCardConfig {
  title: string;
  driveName: string;
  passcode: string;
  tags: string[];
  footerCta: string;
  ratio: PromoCardRatio;
  theme: PromoCardThemeId;
}

export interface PromoThemeSpec {
  id: PromoCardThemeId;
  label: string;
  bgStart: string;
  bgEnd: string;
  cardBg: string;
  accent: string;
  accentSoft: string;
  titleColor: string;
  subColor: string;
  pillBg: string;
  pillText: string;
  footerBg: string;
  footerText: string;
}

export const PROMO_CARD_THEMES: PromoThemeSpec[] = [
  {
    id: 'blue_clean',
    label: '清新蓝白',
    bgStart: '#1D4ED8',
    bgEnd: '#4F46E5',
    cardBg: '#FFFFFF',
    accent: '#2563EB',
    accentSoft: '#EFF6FF',
    titleColor: '#0F172A',
    subColor: '#475569',
    pillBg: '#EFF6FF',
    pillText: '#1D4ED8',
    footerBg: '#0F172A',
    footerText: '#FFFFFF',
  },
  {
    id: 'xhs_coral',
    label: '小红书暖橙',
    bgStart: '#F43F5E',
    bgEnd: '#F97316',
    cardBg: '#FFFBF7',
    accent: '#E11D48',
    accentSoft: '#FFF1F2',
    titleColor: '#1E293B',
    subColor: '#64748B',
    pillBg: '#FFE4E6',
    pillText: '#BE123C',
    footerBg: '#E11D48',
    footerText: '#FFFFFF',
  },
  {
    id: 'cinema_dark',
    label: '暗夜黑金',
    bgStart: '#0F172A',
    bgEnd: '#1E293B',
    cardBg: '#162033',
    accent: '#F59E0B',
    accentSoft: 'rgba(245, 158, 11, 0.16)',
    titleColor: '#F8FAFC',
    subColor: '#CBD5E1',
    pillBg: 'rgba(251, 191, 36, 0.18)',
    pillText: '#FCD34D',
    footerBg: '#F59E0B',
    footerText: '#0F172A',
  },
  {
    id: 'emerald_fresh',
    label: '干货翡翠绿',
    bgStart: '#059669',
    bgEnd: '#0D9488',
    cardBg: '#FFFFFF',
    accent: '#059669',
    accentSoft: '#ECFDF5',
    titleColor: '#0F172A',
    subColor: '#475569',
    pillBg: '#D1FAE5',
    pillText: '#065F46',
    footerBg: '#064E3B',
    footerText: '#FFFFFF',
  },
];

const RATIO_DIMS: Record<PromoCardRatio, { width: number; height: number; label: string }> = {
  '3:4': { width: 900, height: 1200, label: '小红书 3:4 竖图' },
  '9:16': { width: 900, height: 1600, label: '抖音 9:16 全屏' },
  '16:9': { width: 1280, height: 720, label: '通用 16:9 横图' },
};

export const PROMO_CARD_RATIOS: Array<{ id: PromoCardRatio; label: string }> = [
  { id: '3:4', label: RATIO_DIMS['3:4'].label },
  { id: '9:16', label: RATIO_DIMS['9:16'].label },
  { id: '16:9', label: RATIO_DIMS['16:9'].label },
];

const CJK_FONT =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Segoe UI", sans-serif';

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const chars = Array.from(text.trim() || '精选无广告网盘好资源');
  const lines: string[] = [];
  let current = '';

  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(current);
      current = '';
      if (lines.length >= maxLines) break;
      continue;
    }
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length >= maxLines) break;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '…';
  }
  return lines;
}

export function renderPromoCardDataUrl(config: PromoCardConfig): string {
  const dim = RATIO_DIMS[config.ratio] || RATIO_DIMS['3:4'];
  const theme = PROMO_CARD_THEMES.find((t) => t.id === config.theme) || PROMO_CARD_THEMES[0];

  const canvas = document.createElement('canvas');
  canvas.width = dim.width;
  canvas.height = dim.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const W = dim.width;
  const H = dim.height;
  const isWide = config.ratio === '16:9';

  // 1. Gradient backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, theme.bgStart);
  bgGrad.addColorStop(1, theme.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative glow circles
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.arc(W * 0.88, H * 0.14, W * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W * 0.12, H * 0.86, W * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. Inner main card
  const pad = isWide ? 48 : 54;
  const cardX = pad;
  const cardY = pad;
  const cardW = W - pad * 2;
  const cardH = H - pad * 2;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  drawRoundRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fillStyle = theme.cardBg;
  ctx.fill();
  ctx.restore();

  const innerPadX = isWide ? 60 : 54;
  const contentX = cardX + innerPadX;
  const contentW = cardW - innerPadX * 2;
  let cursorY = cardY + (isWide ? 54 : 68);

  // 3. Top badge pill
  const topBadge = `⚡ ${config.driveName || '夸克网盘'} · 纯净无广告直达`;
  ctx.font = `800 ${isWide ? 24 : 26}px ${CJK_FONT}`;
  const badgeW = Math.min(contentW, ctx.measureText(topBadge).width + 52);
  const badgeH = isWide ? 52 : 58;
  drawRoundRect(ctx, contentX, cursorY, badgeW, badgeH, 29);
  ctx.fillStyle = theme.accentSoft;
  ctx.fill();
  ctx.fillStyle = theme.accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(topBadge, contentX + 26, cursorY + badgeH / 2 + 1);
  cursorY += badgeH + (isWide ? 36 : 52);

  // 4. Main Title
  const titleFontSize = isWide ? 52 : config.ratio === '9:16' ? 62 : 56;
  const titleLineHeight = Math.round(titleFontSize * 1.32);
  ctx.font = `900 ${titleFontSize}px ${CJK_FONT}`;
  ctx.fillStyle = theme.titleColor;
  ctx.textBaseline = 'top';
  const titleLines = wrapTextLines(ctx, config.title, contentW, isWide ? 2 : 4);
  for (const line of titleLines) {
    ctx.fillText(line, contentX, cursorY);
    cursorY += titleLineHeight;
  }

  cursorY += isWide ? 24 : 38;

  // 5. Selling-point tag pills
  const tags = (config.tags.length > 0 ? config.tags : ['已清他人广告', '4K/高清原档', '转存永久有效']).slice(0, 4);
  const tagFontSize = isWide ? 22 : 25;
  ctx.font = `700 ${tagFontSize}px ${CJK_FONT}`;
  let pillX = contentX;
  let pillY = cursorY;
  const pillH = isWide ? 48 : 54;
  const pillGap = 14;

  for (const rawTag of tags) {
    const t = `✓ ${rawTag.trim()}`;
    const tw = ctx.measureText(t).width + 38;
    if (pillX + tw > contentX + contentW && pillX > contentX) {
      pillX = contentX;
      pillY += pillH + 14;
    }
    drawRoundRect(ctx, pillX, pillY, tw, pillH, 16);
    ctx.fillStyle = theme.pillBg;
    ctx.fill();
    ctx.fillStyle = theme.pillText;
    ctx.textBaseline = 'middle';
    ctx.fillText(t, pillX + 19, pillY + pillH / 2 + 1);
    pillX += tw + pillGap;
  }

  // 6. Middle resource summary strip (on vertical cards)
  if (!isWide) {
    const infoY = Math.max(pillY + pillH + 46, cardY + cardH - 340);
    const infoH = 132;
    drawRoundRect(ctx, contentX, infoY, contentW, infoH, 24);
    ctx.fillStyle = theme.accentSoft;
    ctx.fill();

    ctx.fillStyle = theme.titleColor;
    ctx.font = `800 28px ${CJK_FONT}`;
    ctx.textBaseline = 'top';
    ctx.fillText(`📦 收录渠道：${config.driveName || '夸克网盘'}（安全纯净版）`, contentX + 28, infoY + 28);

    ctx.fillStyle = theme.subColor;
    ctx.font = `700 24px ${CJK_FONT}`;
    const codeText = config.passcode ? `🔑 专属提取码：${config.passcode}（建议先保存防失效）` : '🔗 点击下方链接一键转存，建议保存至自己网盘';
    ctx.fillText(codeText, contentX + 28, infoY + 76);
  }

  // 7. Bottom CTA Banner
  const footerH = isWide ? 94 : 120;
  const footerY = cardY + cardH - footerH - (isWide ? 36 : 46);
  drawRoundRect(ctx, contentX, footerY, contentW, footerH, 24);
  ctx.fillStyle = theme.footerBg;
  ctx.fill();

  ctx.fillStyle = theme.footerText;
  ctx.font = `800 ${isWide ? 28 : 30}px ${CJK_FONT}`;
  ctx.textBaseline = 'middle';
  const footerText = config.footerCta || '👇 评论区 / 置顶链接直接获取 · 记得先转存再看';
  ctx.fillText(footerText, contentX + 32, footerY + footerH / 2 - (isWide ? 0 : 12));

  if (!isWide) {
    ctx.font = `600 20px ${CJK_FONT}`;
    ctx.globalAlpha = 0.8;
    ctx.fillText('盘了嘛工作台 · 纯净网盘好资源每日更新', contentX + 32, footerY + footerH / 2 + 28);
    ctx.globalAlpha = 1;
  }

  return canvas.toDataURL('image/png');
}
