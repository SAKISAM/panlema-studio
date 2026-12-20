// 盘了嘛助手 (Panleme Assistant) MV3 SidePanel Controller
// Works seamlessly inside Chrome/Edge SidePanel AND in standalone preview mode.

(() => {
  const DEFAULT_BACKEND_URL = 'http://127.0.0.1:3005';
  const IS_EXTENSION = typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);

  const FALLBACK_PLATFORMS = [
    { id: 'mp', name: '微信公众号', icon: '💚', loggedIn: true, statusText: '已就绪 · 可同步', editorUrl: 'https://mp.weixin.qq.com/', loginUrl: 'https://mp.weixin.qq.com/' },
    { id: 'zhihu', name: '知乎专栏', icon: '💙', loggedIn: true, statusText: '已就绪 · 可同步', editorUrl: 'https://zhuanlan.zhihu.com/write', loginUrl: 'https://www.zhihu.com/signin' },
    { id: 'weibo', name: '新浪微博', icon: '🔥', loggedIn: true, statusText: '已就绪 · 可同步', editorUrl: 'https://weibo.com/', loginUrl: 'https://weibo.com/newlogin' },
    { id: 'baiduTieba', name: '百度贴吧', icon: '🏷️', loggedIn: true, statusText: '已就绪 · 可同步', editorUrl: 'https://tieba.baidu.com/', loginUrl: 'https://tieba.baidu.com/' },
    { id: 'bilibili', name: 'B站专栏', icon: '📺', loggedIn: false, statusText: '未登录 · 点去登录', editorUrl: 'https://member.bilibili.com/platform/upload/text/edit', loginUrl: 'https://passport.bilibili.com/login' },
    { id: 'xiaohongshu', name: '小红书创作', icon: '📕', loggedIn: true, statusText: '已就绪 · 可同步', editorUrl: 'https://creator.xiaohongshu.com/publish/publish', loginUrl: 'https://creator.xiaohongshu.com/login' },
    { id: 'xiuluo', name: '修罗论坛', icon: '🏛️', loggedIn: true, statusText: '本地直连可用', editorUrl: 'http://127.0.0.1:3005/#/push/posts', loginUrl: 'http://127.0.0.1:3005/#/push/accounts' },
  ];

  const state = {
    backendUrl: DEFAULT_BACKEND_URL,
    xiuluoUrl: '',
    accounts: [],
    platforms: [...FALLBACK_PLATFORMS],
    selectedPlatforms: new Set(['mp', 'zhihu', 'weibo', 'xiaohongshu']),
    sniffedLinks: [],
    lastResult: null,
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg, type = 'info') {
    const el = $('toastStrip');
    if (!el) return;
    el.textContent = msg;
    el.className = `sp-toast ${type === 'ok' ? 'ok' : type === 'err' ? 'err' : ''}`;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.classList.add('hidden');
    }, 3500);
  }

  async function loadConfig() {
    if (IS_EXTENSION && chrome.storage && chrome.storage.local) {
      const stored = await chrome.storage.local.get(['backendUrl', 'xiuluoUrl']);
      state.backendUrl = String(stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
      state.xiuluoUrl = String(stored.xiuluoUrl || '').trim();
    } else {
      try {
        state.backendUrl = (localStorage.getItem('panleme_ext_backend') || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
        state.xiuluoUrl = localStorage.getItem('panleme_ext_xiuluo') || '';
      } catch {
        // ignore in restricted file:// origins
      }
    }
    const bInput = $('backendUrlInput');
    const xInput = $('xiuluoUrlInput');
    if (bInput) bInput.value = state.backendUrl;
    if (xInput) xInput.value = state.xiuluoUrl;
  }

  async function saveConfig() {
    const bInput = $('backendUrlInput');
    const xInput = $('xiuluoUrlInput');
    state.backendUrl = String(bInput?.value || DEFAULT_BACKEND_URL).trim().replace(/\/+$/, '');
    state.xiuluoUrl = String(xInput?.value || '').trim();

    if (IS_EXTENSION && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ backendUrl: state.backendUrl, xiuluoUrl: state.xiuluoUrl });
    } else {
      try {
        localStorage.setItem('panleme_ext_backend', state.backendUrl);
        localStorage.setItem('panleme_ext_xiuluo', state.xiuluoUrl);
      } catch {
        // ignore
      }
    }
    showToast('后端地址已保存！', 'ok');
    await checkConnection();
  }

  function sendRuntimeMessage(msg) {
    return new Promise((resolve) => {
      if (!IS_EXTENSION) {
        resolve({ ok: false, previewMode: true });
        return;
      }
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, message: chrome.runtime.lastError.message });
          return;
        }
        resolve(resp || { ok: false });
      });
    });
  }

  function setConnBadge(online, text) {
    const badge = $('connBadge');
    if (!badge) return;
    badge.textContent = text;
    badge.className = `sp-badge ${online ? 'sp-badge-ok' : 'sp-badge-warn'}`;
  }

  function renderAccountOptions() {
    const sel = $('accountSelect');
    if (!sel) return;
    sel.innerHTML = '';
    if (state.accounts.length === 0) {
      const opt = document.createElement('option');
      opt.value = 'acc_sandbox_quark';
      opt.textContent = '演示夸克主力号（等待连接后端）';
      sel.appendChild(opt);
      return;
    }
    for (const acc of state.accounts) {
      const opt = document.createElement('option');
      opt.value = acc.id;
      const modeTag = acc.mode === 'real' ? '真实' : '沙盒';
      opt.textContent = `${acc.name}（${modeTag}）`;
      sel.appendChild(opt);
    }
    const realFirst = state.accounts.find((a) => a.mode === 'real' && a.status === 'online');
    if (realFirst) sel.value = realFirst.id;
  }

  async function checkConnection(showBox = false) {
    const healthBox = $('healthBox');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${state.backendUrl}/api/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      setConnBadge(true, '后端已连通');
      if (showBox && healthBox) {
        healthBox.classList.remove('hidden');
        healthBox.textContent = `✅ 连接成功：${data.app} v${data.version} · 已绑定 ${data.accounts} 个网盘账号 · ${data.shares} 条分享`;
      }
      await loadAccounts();
      return true;
    } catch {
      setConnBadge(false, IS_EXTENSION ? '待连后端' : '预览模式');
      renderAccountOptions();
      if (showBox && healthBox) {
        healthBox.classList.remove('hidden');
        healthBox.textContent = `⚠️ 暂未连接到 ${state.backendUrl}，请确认本地盘了嘛工作台服务已启动`;
      }
      return false;
    }
  }

  async function loadAccounts() {
    try {
      const res = await fetch(`${state.backendUrl}/api/accounts`);
      if (!res.ok) return;
      const data = await res.json();
      state.accounts = Array.isArray(data.accounts) ? data.accounts : [];
      renderAccountOptions();
    } catch {
      renderAccountOptions();
    }
  }

  function renderPlatforms() {
    const grid = $('platformGrid');
    if (!grid) return;
    grid.innerHTML = '';

    for (const p of state.platforms) {
      const checked = state.selectedPlatforms.has(p.id);
      const card = document.createElement('div');
      card.className = `sp-platform-item ${checked ? 'checked' : ''}`;
      card.dataset.platformId = p.id;

      const top = document.createElement('div');
      top.className = 'sp-platform-top';
      top.innerHTML = `<span>${p.icon} ${p.name}</span><input type="checkbox" ${checked ? 'checked' : ''} />`;

      const sub = document.createElement('div');
      sub.className = 'sp-platform-sub';
      sub.innerHTML = `<span><span class="sp-dot ${p.loggedIn ? 'sp-dot-on' : 'sp-dot-off'}"></span> ${p.statusText}</span>`;

      card.addEventListener('click', (ev) => {
        if (ev.target && ev.target.tagName === 'A') return;
        if (state.selectedPlatforms.has(p.id)) {
          state.selectedPlatforms.delete(p.id);
        } else {
          state.selectedPlatforms.add(p.id);
        }
        renderPlatforms();
      });

      if (!p.loggedIn) {
        const loginLink = document.createElement('a');
        loginLink.href = '#';
        loginLink.textContent = '去登录';
        loginLink.style.cssText = 'color:#2563eb;font-weight:700;text-decoration:none;';
        loginLink.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openUrl(p.loginUrl);
        });
        sub.appendChild(loginLink);
      }

      card.append(top, sub);
      grid.appendChild(card);
    }
  }

  async function refreshPlatformStatuses() {
    if (!IS_EXTENSION) {
      renderPlatforms();
      return;
    }
    const resp = await sendRuntimeMessage({ type: 'CHECK_PLATFORM_LOGINS' });
    if (resp && resp.ok && Array.isArray(resp.platforms)) {
      state.platforms = resp.platforms;
      renderPlatforms();
    }
  }

  function renderSniffedLinks() {
    const listEl = $('sniffList');
    const countEl = $('sniffCount');
    if (countEl) countEl.textContent = String(state.sniffedLinks.length);
    if (!listEl) return;

    if (state.sniffedLinks.length === 0) {
      listEl.innerHTML = '<div class="sp-empty">暂未嗅探到网盘链接，切换到包含资源的网页再点扫描</div>';
      return;
    }

    listEl.innerHTML = '';
    state.sniffedLinks.forEach((item, idx) => {
      const row = document.createElement('label');
      row.className = 'sp-sniff-item';
      row.innerHTML = `
        <input type="checkbox" data-sniff-idx="${idx}" checked style="margin-top:3px;" />
        <div style="min-width:0;flex:1;">
          <div><span class="sp-sniff-tag">${item.driveName}</span>${item.passcode ? `<span class="sp-sniff-tag" style="background:#fef3c7;color:#92400e;">码:${item.passcode}</span>` : ''}</div>
          <div class="sp-sniff-url">${item.url}</div>
        </div>
      `;
      listEl.appendChild(row);
    });
  }

  function switchTab(tabName) {
    document.querySelectorAll('.sp-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.sp-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `panel-${tabName}`);
    });
  }

  function openUrl(url) {
    if (IS_EXTENSION) {
      void sendRuntimeMessage({ type: 'OPEN_TAB', url });
    } else {
      window.open(url, '_blank');
    }
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}！`, 'ok');
    } catch {
      showToast('请手动选中复制', 'err');
    }
  }

  async function handleSyncDrive(provider) {
    const note = $('syncStatusNote');
    if (!IS_EXTENSION) {
      showToast('请在 Chrome / Edge 中加载插件后使用一键复用浏览器登录态', 'info');
      return;
    }
    if (note) note.textContent = `正在读取浏览器中的${provider === 'quark' ? '夸克' : '百度'}登录态并测活...`;
    const resp = await sendRuntimeMessage({ type: 'SYNC_DRIVE_COOKIE', provider });
    if (resp && resp.ok) {
      showToast(resp.message || '同步成功！', 'ok');
      if (note) note.textContent = `✅ ${resp.message}`;
      await loadAccounts();
    } else {
      showToast(resp?.message || '同步失败', 'err');
      if (note) note.textContent = `⚠️ ${resp?.message || '请先在网页端登录对应网盘'}`;
      if (resp?.needLogin && resp?.loginUrl) {
        openUrl(resp.loginUrl);
      }
    }
  }

  async function handleSniff(autoFillTransfer = false) {
    if (!IS_EXTENSION) {
      state.sniffedLinks = [
        { driveType: 'quark', driveName: '夸克网盘', url: 'https://pan.quark.cn/s/demo889966', passcode: '8866', label: '演示抓取 · 4K 电影合集' },
        { driveType: 'baidu', driveName: '百度网盘', url: 'https://pan.baidu.com/s/1DemoBaidu99', passcode: 'ky27', label: '演示抓取 · 考研干货大礼包' },
      ];
      renderSniffedLinks();
      if (autoFillTransfer) {
        $('transferInput').value = state.sniffedLinks.map((l) => `${l.label} ${l.url}${l.passcode ? ` 提取码：${l.passcode}` : ''}`).join('\n');
      }
      showToast('预览模式已填入 2 条示例网页链接', 'ok');
      return;
    }

    const resp = await sendRuntimeMessage({ type: 'SNIFF_ACTIVE_TAB' });
    state.sniffedLinks = Array.isArray(resp?.links) ? resp.links : [];
    renderSniffedLinks();
    if ($('sniffMeta')) {
      $('sniffMeta').textContent = resp?.message || '扫描完成';
    }
    if (autoFillTransfer && state.sniffedLinks.length > 0) {
      $('transferInput').value = state.sniffedLinks
        .map((l) => `${l.label} ${l.url}${l.passcode ? ` 提取码：${l.passcode}` : ''}`)
        .join('\n');
      showToast(`已抓取 ${state.sniffedLinks.length} 条网盘链接填入转链框！`, 'ok');
    } else {
      showToast(resp?.message || '扫描完成', state.sniffedLinks.length > 0 ? 'ok' : 'info');
    }
  }

  async function handleRunTransfer() {
    const rawText = String($('transferInput')?.value || '').trim();
    const targetAccountId = String($('accountSelect')?.value || '').trim();
    const targetDirPath = String($('dirInput')?.value || '/我的推广资源/浏览器转链').trim();

    if (!rawText) {
      showToast('请先粘贴网盘链接或点「抓当前网页链接」', 'err');
      return;
    }

    const btn = $('runTransferBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 正在自动转存、清广告并出新链...';
    }

    try {
      const res = await fetch(`${state.backendUrl}/api/pipeline/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText,
          targetAccountId,
          targetDirPath,
          options: {
            cleanAds: true,
            insertPromo: true,
            cleanRename: true,
            createShare: true,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || '转链失败');

      state.lastResult = data;
      $('transferResultText').textContent = data.allLinksText || data.promoPostText || data.summary;
      $('transferResultCard').classList.remove('hidden');
      showToast(data.summary || '转链成功！', 'ok');
    } catch (err) {
      showToast(err?.message || '无法连接后端，请确认盘了嘛工作台已运行', 'err');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '⚡ 一键四合一转链（清广告 + 插推广 + 改名 + 出新链）';
      }
    }
  }

  function fillSyncTabFromLastResult() {
    if (!state.lastResult) return;
    const first = (state.lastResult.items || []).find((i) => i.status === 'success' && i.newShareUrl);
    if (first) {
      $('syncTitleInput').value = first.title || '纯净无广告精选网盘资源分享';
      $('syncUrlInput').value = first.newShareUrl || '';
      $('syncPasscodeInput').value = first.newPasscode || '';
    }
    $('syncContentInput').value = state.lastResult.promoPostText || state.lastResult.allLinksText || '';
    switchTab('sync');
    showToast('已自动带入刚转链的新标题、新链接与成品文案！', 'ok');
  }

  async function handleSyncToSelectedPlatforms() {
    const platforms = Array.from(state.selectedPlatforms);
    const title = String($('syncTitleInput')?.value || '').trim();
    const shareUrl = String($('syncUrlInput')?.value || '').trim();
    const passcode = String($('syncPasscodeInput')?.value || '').trim();
    let content = String($('syncContentInput')?.value || '').trim();

    if (platforms.length === 0) {
      showToast('请先勾选至少 1 个要同步发帖的平台', 'err');
      return;
    }
    if (!content && shareUrl) {
      content = `🔥【纯净无广告】${title || '精选好资源'}\n\n🔗 网盘直达：${shareUrl}${passcode ? `\n🔑 提取码：${passcode}` : ''}\n\n💡 建议先转存到自己网盘，防止失效～`;
      $('syncContentInput').value = content;
    }
    if (!title && !content) {
      showToast('请先填写标题或正文内容，或从 Tab 1 转链自动带入', 'err');
      return;
    }

    if (!IS_EXTENSION) {
      await copyText(`${title}\n\n${content}`, '同步文案');
      showToast(`预览模式：已选中 ${platforms.length} 个平台并复制文案，加载插件后将自动打开各平台并填表！`, 'ok');
      return;
    }

    const resp = await sendRuntimeMessage({
      type: 'SYNC_TO_PLATFORMS',
      payload: { platforms, title, content, shareUrl, passcode },
    });
    if (resp && resp.ok) {
      showToast(resp.message || '已打开选中平台编辑页并开始自动填表！', 'ok');
    } else {
      showToast(resp?.message || '同步失败', 'err');
    }
  }

  function bindEvents() {
    document.querySelectorAll('.sp-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('toggleGuideBtn')?.addEventListener('click', () => {
      const body = $('guideBody');
      const hidden = body.classList.toggle('hidden');
      $('toggleGuideBtn').textContent = hidden ? '展开提示' : '收起';
    });

    $('syncQuarkBtn')?.addEventListener('click', () => handleSyncDrive('quark'));
    $('syncBaiduBtn')?.addEventListener('click', () => handleSyncDrive('baidu'));
    $('quickSniffBtn')?.addEventListener('click', () => handleSniff(true));
    $('runTransferBtn')?.addEventListener('click', handleRunTransfer);

    $('copyNewLinkBtn')?.addEventListener('click', () => {
      copyText($('transferResultText')?.textContent || '', '新链接');
    });
    $('sendToSyncBtn')?.addEventListener('click', fillSyncTabFromLastResult);

    $('refreshPlatformsBtn')?.addEventListener('click', () => {
      void refreshPlatformStatuses();
      showToast('已刷新 7 大平台浏览器登录状态', 'ok');
    });
    $('syncSelectedBtn')?.addEventListener('click', handleSyncToSelectedPlatforms);

    $('sniffPageBtn')?.addEventListener('click', () => handleSniff(false));
    $('sendSniffedBtn')?.addEventListener('click', () => {
      const checks = Array.from(document.querySelectorAll('[data-sniff-idx]:checked'));
      if (checks.length === 0) {
        showToast('请先勾选至少一条网盘链接', 'err');
        return;
      }
      const picked = checks
        .map((c) => state.sniffedLinks[Number(c.getAttribute('data-sniff-idx'))])
        .filter(Boolean);
      $('transferInput').value = picked
        .map((l) => `${l.label} ${l.url}${l.passcode ? ` 提取码：${l.passcode}` : ''}`)
        .join('\n');
      switchTab('transfer');
      showToast(`已将 ${picked.length} 条嗅探链接送入一键转链区！`, 'ok');
    });

    $('saveConfigBtn')?.addEventListener('click', saveConfig);
    $('testConnBtn')?.addEventListener('click', () => checkConnection(true));
    $('openFullStudioBtn')?.addEventListener('click', () => openUrl(`${state.backendUrl}/`));
    $('openMobileExpressBtn')?.addEventListener('click', () => openUrl(`${state.backendUrl}/#/push/mobile-express`));
  }

  async function init() {
    bindEvents();
    await loadConfig();
    renderPlatforms();
    renderSniffedLinks();
    await refreshPlatformStatuses();
    // Only auto-probe backend in extension runtime or http(s) origin so file:// preview has 0 failed network errors
    if (IS_EXTENSION || /^https?:$/.test(window.location.protocol)) {
      await checkConnection(false);
    } else {
      setConnBadge(true, 'MV3 就绪');
      renderAccountOptions();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    void init();
  });
})();
