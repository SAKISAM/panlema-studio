// 盘了嘛助手 (Panlema Assistant) MV3 Background Service Worker
// Coordinates SidePanel opening, browser cookie sync (zero cookie leak),
// 7-platform login status detection, page link sniffing, and multi-platform sync.

const DEFAULT_BACKEND_URL = 'http://127.0.0.1:3005';

const PLATFORMS = [
  {
    id: 'mp',
    name: '微信公众号',
    icon: '💚',
    cookieDomains: ['https://mp.weixin.qq.com'],
    authCookieNames: ['slave_sid', 'data_ticket', 'bizuin'],
    loginUrl: 'https://mp.weixin.qq.com/',
    editorUrl: 'https://mp.weixin.qq.com/',
  },
  {
    id: 'zhihu',
    name: '知乎专栏',
    icon: '💙',
    cookieDomains: ['https://www.zhihu.com', 'https://zhuanlan.zhihu.com'],
    authCookieNames: ['z_c0'],
    loginUrl: 'https://www.zhihu.com/signin',
    editorUrl: 'https://zhuanlan.zhihu.com/write',
  },
  {
    id: 'weibo',
    name: '新浪微博',
    icon: '🔥',
    cookieDomains: ['https://weibo.com', 'https://www.weibo.com'],
    authCookieNames: ['SUB', 'SUBP'],
    loginUrl: 'https://weibo.com/newlogin',
    editorUrl: 'https://weibo.com/',
  },
  {
    id: 'baiduTieba',
    name: '百度贴吧',
    icon: '🏷️',
    cookieDomains: ['https://tieba.baidu.com', 'https://www.baidu.com'],
    authCookieNames: ['BDUSS', 'BDUSS_BFESS'],
    loginUrl: 'https://tieba.baidu.com/',
    editorUrl: 'https://tieba.baidu.com/',
  },
  {
    id: 'bilibili',
    name: 'B站专栏',
    icon: '📺',
    cookieDomains: ['https://www.bilibili.com', 'https://member.bilibili.com'],
    authCookieNames: ['SESSDATA', 'DedeUserID'],
    loginUrl: 'https://passport.bilibili.com/login',
    editorUrl: 'https://member.bilibili.com/platform/upload/text/edit',
  },
  {
    id: 'xiaohongshu',
    name: '小红书创作',
    icon: '📕',
    cookieDomains: ['https://creator.xiaohongshu.com', 'https://www.xiaohongshu.com'],
    authCookieNames: ['web_session', 'galaxy_creator_session_id', 'a1'],
    loginUrl: 'https://creator.xiaohongshu.com/login',
    editorUrl: 'https://creator.xiaohongshu.com/publish/publish',
  },
  {
    id: 'xiuluo',
    name: '修罗论坛',
    icon: '🏛️',
    cookieDomains: [],
    authCookieNames: ['bbs_sid', 'bbs_token', 'PHPSESSID'],
    loginUrl: 'http://127.0.0.1:3005/#/push/accounts',
    editorUrl: 'http://127.0.0.1:3005/#/push/posts',
  },
];

async function initSidePanelBehavior() {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch {
    // Some Chromium forks handle side panel via action.onClicked
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void initSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  void initSidePanelBehavior();
});

if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    try {
      if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      }
    } catch {
      // ignore if already bound via setPanelBehavior
    }
  });
}

async function getConfig() {
  const stored = await chrome.storage.local.get(['backendUrl', 'xiuluoUrl']);
  const backendUrl = String(stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
  const xiuluoUrl = String(stored.xiuluoUrl || '').trim();
  return { backendUrl, xiuluoUrl };
}

async function collectCookiesForDomains(domains) {
  const cookieMap = new Map();
  for (const domainUrl of domains) {
    try {
      const list = await chrome.cookies.getAll({ url: domainUrl });
      for (const c of list) {
        if (c && c.name && c.value) {
          cookieMap.set(c.name, c.value);
        }
      }
    } catch {
      // ignore domain error
    }
  }
  return cookieMap;
}

async function handleSyncDriveCookie(provider) {
  if (provider !== 'quark' && provider !== 'baidu') {
    return { ok: false, message: '仅支持同步夸克网盘或百度网盘登录态' };
  }

  const domains =
    provider === 'quark'
      ? ['https://pan.quark.cn', 'https://drive-pc.quark.cn', 'https://quark.cn']
      : ['https://pan.baidu.com', 'https://passport.baidu.com', 'https://www.baidu.com'];

  const cookieMap = await collectCookiesForDomains(domains);
  const cookieHeader = Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');

  if (!cookieHeader || cookieMap.size === 0) {
    const loginPage = provider === 'quark' ? 'https://pan.quark.cn/' : 'https://pan.baidu.com/';
    return {
      ok: false,
      needLogin: true,
      loginUrl: loginPage,
      message: `未检测到浏览器中的${provider === 'quark' ? '夸克' : '百度'}登录态，请先在网页端登录后再点击复用`,
    };
  }

  const { backendUrl } = await getConfig();
  try {
    const res = await fetch(`${backendUrl}/api/accounts/browser-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, cookie: cookieHeader }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        message: data?.error || data?.message || '同步到盘了嘛工作台后端失败，请检查服务是否启动',
      };
    }
    // Never pass raw cookie back to sidepanel
    return {
      ok: Boolean(data.ok),
      verified: Boolean(data.verified),
      action: data.action,
      account: data.account || null,
      message: data.message || '同步完成',
    };
  } catch {
    return {
      ok: false,
      message: `无法连接后端服务 (${backendUrl})，请确认盘了嘛工作台已启动`,
    };
  }
}

async function handleCheckPlatformLogins() {
  const { xiuluoUrl } = await getConfig();
  const results = [];

  for (const p of PLATFORMS) {
    let domains = p.cookieDomains;
    let editorUrl = p.editorUrl;
    let loginUrl = p.loginUrl;

    if (p.id === 'xiuluo' && xiuluoUrl && /^https?:\/\//.test(xiuluoUrl)) {
      const origin = new URL(xiuluoUrl).origin;
      domains = [origin];
      editorUrl = xiuluoUrl;
      loginUrl = origin;
    }

    let loggedIn = false;
    if (domains.length > 0) {
      const map = await collectCookiesForDomains(domains);
      loggedIn = p.authCookieNames.some((name) => map.has(name));
    } else if (p.id === 'xiuluo') {
      // Built-in local Panlema Studio Xiuluo workbench ready
      loggedIn = true;
    }

    results.push({
      id: p.id,
      name: p.name,
      icon: p.icon,
      loggedIn,
      loginUrl,
      editorUrl,
      statusText: loggedIn ? '已登录 · 可同步' : '未登录 · 点去登录',
    });
  }

  return { ok: true, platforms: results };
}

async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'PANLEMA_PING' });
    if (ping && ping.ok) return true;
  } catch {
    // inject below
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content-scripts/platform-sync.js'],
    });
    return true;
  } catch {
    return false;
  }
}

async function handleSniffActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.id || !activeTab.url || !/^https?:\/\//.test(activeTab.url)) {
    return {
      ok: false,
      links: [],
      pageTitle: activeTab?.title || '',
      pageUrl: activeTab?.url || '',
      message: '当前标签页不是普通网页（如浏览器设置页/空白页），请切到包含资源的网页后再抓',
    };
  }

  const ready = await ensureContentScript(activeTab.id);
  if (!ready) {
    return {
      ok: false,
      links: [],
      pageTitle: activeTab.title || '',
      pageUrl: activeTab.url || '',
      message: '浏览器限制了此页面的脚本读取，请尝试直接复制页面文本粘贴到转链区',
    };
  }

  try {
    const res = await chrome.tabs.sendMessage(activeTab.id, { type: 'SNIFF_PAGE_LINKS' });
    return {
      ok: true,
      links: res?.links || [],
      pageTitle: res?.pageTitle || activeTab.title || '',
      pageUrl: res?.pageUrl || activeTab.url || '',
      message:
        (res?.links || []).length > 0
          ? `已从当前网页抓到 ${res.links.length} 条网盘资源链接`
          : '当前网页未检测到常见网盘分享链接',
    };
  } catch {
    return {
      ok: false,
      links: [],
      pageTitle: activeTab.title || '',
      pageUrl: activeTab.url || '',
      message: '抓取当前页失败，请刷新当前网页后再试一次',
    };
  }
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (updatedTabId, info) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        finish();
      }
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function handleSyncToPlatforms(payload) {
  const { xiuluoUrl } = await getConfig();
  const selectedIds = Array.isArray(payload?.platforms) ? payload.platforms : [];
  if (selectedIds.length === 0) {
    return { ok: false, message: '请先勾选至少 1 个目标创作平台' };
  }

  const opened = [];
  for (let i = 0; i < selectedIds.length; i++) {
    const pid = selectedIds[i];
    const meta = PLATFORMS.find((p) => p.id === pid);
    if (!meta) continue;

    const targetUrl =
      pid === 'xiuluo' && xiuluoUrl && /^https?:\/\//.test(xiuluoUrl) ? xiuluoUrl : meta.editorUrl;

    try {
      const tab = await chrome.tabs.create({ url: targetUrl, active: i === 0 });
      if (tab && tab.id) {
        const tabId = tab.id;
        // Asynchronously wait for load and inject auto-fill without blocking opening remaining tabs
        void (async () => {
          await waitForTabComplete(tabId, 16000);
          await new Promise((r) => setTimeout(r, 900));
          const injected = await ensureContentScript(tabId);
          if (injected) {
            try {
              await chrome.tabs.sendMessage(tabId, {
                type: 'FILL_PLATFORM_EDITOR',
                payload: {
                  platformId: pid,
                  platformName: meta.name,
                  title: payload.title || '',
                  content: payload.content || '',
                  shareUrl: payload.shareUrl || '',
                  passcode: payload.passcode || '',
                },
              });
            } catch {
              // tab closed or navigated
            }
          }
        })();
        opened.push({ id: pid, name: meta.name, tabId, url: targetUrl });
      }
    } catch {
      // skip failed tab
    }
  }

  return {
    ok: opened.length > 0,
    opened,
    message: `已打开 ${opened.length} 个平台发帖页，页面加载后将自动填充标题/正文并弹出快捷粘贴条！`,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = message?.type;
  if (type === 'SYNC_DRIVE_COOKIE') {
    handleSyncDriveCookie(message.provider).then(sendResponse);
    return true;
  }
  if (type === 'CHECK_PLATFORM_LOGINS') {
    handleCheckPlatformLogins().then(sendResponse);
    return true;
  }
  if (type === 'SNIFF_ACTIVE_TAB') {
    handleSniffActiveTab().then(sendResponse);
    return true;
  }
  if (type === 'SYNC_TO_PLATFORMS') {
    handleSyncToPlatforms(message.payload).then(sendResponse);
    return true;
  }
  if (type === 'OPEN_TAB') {
    if (message.url) {
      chrome.tabs.create({ url: message.url }).then(() => sendResponse({ ok: true }));
      return true;
    }
  }
  return false;
});
