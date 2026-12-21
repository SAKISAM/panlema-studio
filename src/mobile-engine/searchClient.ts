import type { DriveType, ResourceCatalogItem } from '@shared/types';
import { nativeHttpRequest } from './nativeBridge';
import { getMobileStore } from './storage';
import { detectDriveFromUrl, genId, parseLinksFromText } from './utils';

const EXAM_CATEGORIES = new Set(['考试资料', '考研资料', '考公', '考证', '考研/考公/考证']);

const DEFAULT_UA =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

async function fetchPiozLiveMobile(keyword: string): Promise<{ items: ResourceCatalogItem[]; note: string }> {
  if (!keyword) return { items: [], note: '' };
  const candidates = [
    `https://www.pioz.cn/?s=${encodeURIComponent(keyword)}`,
    `https://www.pioz.cn/search?q=${encodeURIComponent(keyword)}`,
  ];

  for (const url of candidates) {
    try {
      const res = await nativeHttpRequest({
        url,
        method: 'GET',
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
        timeoutMs: 6000,
      });
      if (!res.ok) continue;
      const parsed = parseLinksFromText(res.data || '');
      if (parsed.length > 0) {
        return {
          items: parsed.slice(0, 8).map((p, i) => ({
            id: genId(`pioz_${i}`),
            title: p.label && p.label.length > 3 ? p.label : `${keyword} · KK小站实时结果 #${i + 1}`,
            category: 'KK小站实时',
            driveType: p.driveType,
            shareUrl: p.url,
            passcode: p.passcode,
            sizeLabel: '实时抓链',
            hotScore: 98 - i,
            tags: ['KK小站', '实时结果'],
            description: '来自 KK小站 (pioz.cn) 手机直连实时检索解析的公开网盘链接',
            updatedAt: new Date().toISOString(),
          })),
          note: `已直连 KK小站 (pioz.cn) 实时解析到 ${Math.min(8, parsed.length)} 条网盘链接`,
        };
      }
    } catch {
      // gracefully degrade
    }
  }

  return {
    items: [],
    note: 'KK小站 (pioz.cn) 实时页需浏览器动态加载，已展示本地精选库并提供直达检索入口',
  };
}

export async function searchMobileResources(params: {
  q?: string;
  category?: string;
  drive?: string;
  scene?: string;
}) {
  const store = getMobileStore();
  const rawQ = String(params.q || '').trim();
  const q = rawQ.toLowerCase();
  const category = String(params.category || '').trim();
  const drive = String(params.drive || '').trim();
  const sceneParam = String(params.scene || '').trim();

  const isExamScene =
    sceneParam === 'exam' ||
    EXAM_CATEGORIES.has(category) ||
    (/考研|考公|考证|教资|四六级|公务员|软考|法考|一建|二建|注会|cpa|考试/i.test(rawQ) &&
      sceneParam !== 'general');

  let items: ResourceCatalogItem[] = [...store.resourceCatalog];

  if (category && category !== '全部') {
    if (category === '考试资料') {
      items = items.filter(
        (it) =>
          EXAM_CATEGORIES.has(it.category) ||
          /考研|考公|考证|真题|讲义|408/i.test(it.title + it.description)
      );
    } else if (category === '影视/短剧') {
      items = items.filter((it) => ['4K电影', '热门剧集', '纪录片'].includes(it.category));
    } else {
      items = items.filter((it) => it.category === category);
    }
  }

  if (drive && drive !== 'all') {
    items = items.filter((it) => it.driveType === drive);
  }

  if (q) {
    items = items.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        it.description.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q))
    );
  }

  const configured = Array.isArray(store.settings.pansouSources) ? store.settings.pansouSources : [];
  const examSource = configured.find((s) => s.url.includes('examcalenders.com')) || {
    id: 'ps_exam_calendar',
    name: '考试日历 · 考试资料源',
    url: 'https://www.examcalenders.com/calendar',
    enabled: true,
    scene: 'exam' as const,
  };
  const generalSource = configured.find((s) => s.url.includes('pioz.cn')) || {
    id: 'ps_kk_pioz',
    name: 'KK小站 · 全网综合盘搜',
    url: 'https://www.pioz.cn/',
    enabled: true,
    scene: 'general' as const,
  };

  let externalNote = '';
  if (rawQ && !isExamScene && generalSource.enabled) {
    const live = await fetchPiozLiveMobile(rawQ);
    if (live.items.length > 0) items.unshift(...live.items);
    externalNote = live.note;
  }

  if (q && store.settings.pansouApiUrl && store.settings.pansouApiUrl.startsWith('http')) {
    try {
      const sep = store.settings.pansouApiUrl.includes('?') ? '&' : '?';
      const extRes = await nativeHttpRequest({
        url: `${store.settings.pansouApiUrl}${sep}kw=${encodeURIComponent(q)}`,
        method: 'GET',
        timeoutMs: 6000,
      });
      if (extRes.ok) {
        const extJson = JSON.parse(extRes.data || '{}');
        const extList: any[] = extJson?.data?.merged_by_type
          ? Object.values(extJson.data.merged_by_type).flat()
          : Array.isArray(extJson?.data)
          ? extJson.data
          : [];
        for (const extItem of extList.slice(0, 10)) {
          if (extItem?.url) {
            const dt: DriveType = detectDriveFromUrl(extItem.url) || 'quark';
            items.unshift({
              id: genId('ext'),
              title: String(extItem.note || extItem.title || rawQ),
              category: '外部盘搜',
              driveType: dt,
              shareUrl: String(extItem.url),
              passcode: String(extItem.password || extItem.passcode || ''),
              sizeLabel: '在线资源',
              hotScore: 95,
              tags: ['自定义盘搜'],
              description: '来自自定义盘搜接口的实时结果',
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
    } catch {
      externalNote = externalNote || '自定义盘搜接口暂不可达，已展示内置精选库';
    }
  }

  const piozDirectUrl = rawQ ? `https://www.pioz.cn/?s=${encodeURIComponent(rawQ)}` : 'https://www.pioz.cn/';
  const activeScene: 'exam' | 'general' = isExamScene ? 'exam' : 'general';

  return {
    items,
    total: items.length,
    categories: ['全部', '考试资料', '影视/短剧', 'AI工具', '4K电影', '考研资料', '设计素材', '纪录片', '编程课程', '办公效率', '剪辑素材'],
    externalNote,
    activeScene,
    recommendedSource: isExamScene
      ? {
          id: examSource.id,
          name: examSource.name,
          url: examSource.url,
          directSearchUrl: examSource.url,
          scene: 'exam' as const,
          badge: '默认考试资料源',
        }
      : {
          id: generalSource.id,
          name: generalSource.name,
          url: generalSource.url,
          directSearchUrl: piozDirectUrl,
          scene: 'general' as const,
          badge: '默认综合资源源',
        },
    defaultSources: {
      exam: { name: examSource.name, url: examSource.url },
      general: { name: generalSource.name, url: generalSource.url, directSearchUrl: piozDirectUrl },
    },
  };
}
