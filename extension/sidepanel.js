// 盘了嘛助手 (Panlema Assistant) MV3 SidePanel Controller
// Works seamlessly inside Chrome/Edge SidePanel AND in standalone file:// preview mode.

(() => {
  const DEFAULT_BACKEND_URL = 'http://127.0.0.1:3005';
  const IS_EXTENSION = typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);

  const SYNC_DATA = globalThis.PANLEMA_SYNC_DATA || {
    groups: [],
    platforms: [],
    popularIds: [],
    editorTypeLabels: { 'rich-text': '富文本', markdown: 'Markdown', 'short-post': '图文动态' },
  };

  const initialPlatforms = (SYNC_DATA.platforms || []).map((p) => ({
    ...p,
    loggedIn: Boolean(p.popular),
    statusText: p.popular ? '已就绪' : '去登录',
  }));

  const defaultSelected =
    Array.isArray(SYNC_DATA.popularIds) && SYNC_DATA.popularIds.length > 0
      ? SYNC_DATA.popularIds
      : initialPlatforms.slice(0, 8).map((p) => p.id);

  const state = {
    backendUrl: DEFAULT_BACKEND_URL,
    accounts: [],
    groups: Array.isArray(SYNC_DATA.groups) ? SYNC_DATA.groups : [],
    platforms: initialPlatforms,
    selectedPlatforms: new Set(defaultSelected),
    searchQuery: '',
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
      const stored = await chrome.storage.local.get(['backendUrl']);
      state.backendUrl = String(stored.backendUrl || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
    } else {
      try {
        state.backendUrl = (localStorage.getItem('panlema_ext_backend') || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
      } catch {
        // ignore in restricted file:// origins
      }
    }
    const bInput = $('backendUrlInput');
    if (bInput) bInput.value = state.backendUrl;
  }

  async function saveConfig() {
    const bInput = $('backendUrlInput');
    state.backendUrl = String(bInput?.value || DEFAULT_BACKEND_URL).trim().replace(/\/+$/, '');

    if (IS_EXTENSION && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ backendUrl: state.backendUrl });
    } else {
      try {
        localStorage.setItem('panlema_ext_backend', state.backendUrl);
      } catch {
        // ignore
      }
    }
    showToast('服务地址已保存！', 'ok');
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
      opt.textContent = '演示夸克主力号（等待连接工作台）';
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
      setConnBadge(true, '工作台已连通');
      if (showBox && healthBox) {
        healthBox.classList.remove('hidden');
        healthBox.textContent = `✅ 连接成功：${data.app} v${data.version} · 已绑定 ${data.accounts} 个网盘账号 · ${data.shares} 条分享`;
      }
      await loadAccounts();
      return true;
    } catch {
      setConnBadge(false, IS_EXTENSION ? '待连工作台' : '预览模式');
      renderAccountOptions();
      if (showBox && healthBox) {
        healthBox.classList.remove('hidden');
        healthBox.textContent = `⚠️ 暂未连接到 ${state.backendUrl}，请确认本地盘了嘛工作台已启动`;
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

  function updateSyncCounters() {
    const count = state.selectedPlatforms.size;
    const total = state.platforms.length;
    const badge = $('selectedCountBadge');
    if (badge) badge.textContent = `已选 ${count}/${total}`;
    const btn = $('syncSelectedBtn');
    if (btn) btn.textContent = `🚀 一键同步至已勾选平台 (${count})`;
  }

  function getEditorShortLabel(editorType) {
    if (editorType === 'markdown') return 'MD';
    if (editorType === 'short-post') return '动态';
    return '图文';
  }

  function renderPlatforms() {
    const container = $('platformGrid');
    if (!container) return;
    container.innerHTML = '';

    const q = state.searchQuery.trim().toLowerCase();
    let renderedCount = 0;

    for (const group of state.groups) {
      const groupPlatforms = state.platforms.filter((p) => {
        if (p.group !== group.id) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.shortName || '').toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          group.name.toLowerCase().includes(q)
        );
      });

      if (groupPlatforms.length === 0) continue;
      renderedCount += groupPlatforms.length;

      const selectedInGroup = groupPlatforms.filter((p) => state.selectedPlatforms.has(p.id)).length;
      const allGroupSelected = selectedInGroup === groupPlatforms.length;

      const block = document.createElement('div');
      block.className = 'sp-group-block';
      block.dataset.testid = `ext-group-${group.id}`;

      const head = document.createElement('div');
      head.className = 'sp-group-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'sp-group-title';
      titleWrap.innerHTML = `<span>${group.icon} ${group.name}</span><span class="sp-group-badge">${selectedInGroup}/${groupPlatforms.length}</span>`;

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'sp-group-toggle';
      toggleBtn.dataset.testid = `ext-toggle-group-${group.id}`;
      toggleBtn.textContent = allGroupSelected ? '取消本组' : '勾选本组';
      toggleBtn.addEventListener('click', () => {
        for (const gp of groupPlatforms) {
          if (allGroupSelected) {
            state.selectedPlatforms.delete(gp.id);
          } else {
            state.selectedPlatforms.add(gp.id);
          }
        }
        renderPlatforms();
      });

      head.append(titleWrap, toggleBtn);

      const grid = document.createElement('div');
      grid.className = 'sp-platform-grid';

      for (const p of groupPlatforms) {
        const checked = state.selectedPlatforms.has(p.id);
        const card = document.createElement('div');
        card.className = `sp-platform-item ${checked ? 'checked' : ''}`;
        card.dataset.platformId = p.id;
        card.style.borderLeftColor = p.brandColor || '#1769f5';

        const top = document.createElement('div');
        top.className = 'sp-platform-top';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'sp-platform-name';
        nameSpan.title = p.name;
        nameSpan.textContent = `${p.icon} ${p.shortName || p.name}`;

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = checked;
        checkbox.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (checkbox.checked) {
            state.selectedPlatforms.add(p.id);
          } else {
            state.selectedPlatforms.delete(p.id);
          }
          renderPlatforms();
        });
        top.append(nameSpan, checkbox);

        const sub = document.createElement('div');
        sub.className = 'sp-platform-sub';

        const statusWrap = document.createElement('span');
        statusWrap.innerHTML = `<span class="sp-dot ${p.loggedIn ? 'sp-dot-on' : 'sp-dot-off'}"></span>`;
        if (p.loggedIn) {
          const okText = document.createElement('span');
          okText.textContent = '已登录';
          statusWrap.appendChild(okText);
        } else {
          const loginLink = document.createElement('a');
          loginLink.href = '#';
          loginLink.textContent = '去登录';
          loginLink.style.cssText = 'color:#2563eb;font-weight:700;text-decoration:none;';
          loginLink.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openUrl(p.loginUrl || p.editorUrl);
          });
          statusWrap.appendChild(loginLink);
        }

        const editorTag = document.createElement('span');
        editorTag.className = 'sp-editor-tag';
        editorTag.textContent = getEditorShortLabel(p.editorType);

        sub.append(statusWrap, editorTag);

        card.addEventListener('click', (ev) => {
          if (ev.target && (ev.target.tagName === 'A' || ev.target.tagName === 'INPUT')) return;
          if (state.selectedPlatforms.has(p.id)) {
            state.selectedPlatforms.delete(p.id);
          } else {
            state.selectedPlatforms.add(p.id);
          }
          renderPlatforms();
        });

        card.append(top, sub);
        grid.appendChild(card);
      }

      block.append(head, grid);
      container.appendChild(block);
    }

    if (renderedCount === 0) {
      container.innerHTML = '<div class="sp-empty">未找到匹配的平台，换个关键词试试（如：公众号 / 知乎 / 掘金）</div>';
    }

    updateSyncCounters();
  }

  async function refreshPlatformStatuses() {
    if (!IS_EXTENSION) {
      renderPlatforms();
      return;
    }
    const resp = await sendRuntimeMessage({ type: 'CHECK_PLATFORM_LOGINS' });
    if (resp && resp.ok && Array.isArray(resp.platforms) && resp.platforms.length > 0) {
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
      listEl.innerHTML = '<div class="sp-empty">暂未抓到网盘链接，切换到包含资源的网页再点扫描</div>';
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
      showToast('请在 Chrome / Edge 中加载插件后使用一键关联账号', 'info');
      return;
    }
    if (note) note.textContent = `正在关联浏览器中已登录的${provider === 'quark' ? '夸克' : '百度'}账号...`;
    const resp = await sendRuntimeMessage({ type: 'SYNC_DRIVE_COOKIE', provider });
    if (resp && resp.ok) {
      showToast(resp.message || '账号关联成功！', 'ok');
      if (note) note.textContent = `✅ ${resp.message}`;
      await loadAccounts();
    } else {
      showToast(resp?.message || '关联失败', 'err');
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
        $('transferInput').value = state.sniffedLinks
          .map((l) => `${l.label} ${l.url}${l.passcode ? ` 提取码：${l.passcode}` : ''}`)
          .join('\n');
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
      showToast(err?.message || '无法连接工作台，请确认盘了嘛工作台已运行', 'err');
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
      showToast('请先勾选至少 1 个目标平台', 'err');
      return;
    }
    if (!content && shareUrl) {
      content = `🔥【纯净无广告】${title || '精选好资源'}\n\n🔗 网盘直达：${shareUrl}${passcode ? `\n🔑 提取码：${passcode}` : ''}\n\n💡 建议先转存到自己网盘，防止失效～`;
      $('syncContentInput').value = content;
    }
    if (!title && !content) {
      showToast('请先填写标题或正文内容，或从一键转链自动带入', 'err');
      return;
    }

    if (!IS_EXTENSION) {
      await copyText(`${title}\n\n${content}`, '同步文案');
      showToast(`预览模式：已选中 ${platforms.length} 个平台并复制文案，加载插件后将自动打开各平台创作页！`, 'ok');
      return;
    }

    const resp = await sendRuntimeMessage({
      type: 'SYNC_TO_PLATFORMS',
      payload: { platforms, title, content, shareUrl, passcode },
    });
    if (resp && resp.ok) {
      showToast(resp.message || '已打开选中平台创作页并开始填入内容！', 'ok');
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

    $('platformSearchInput')?.addEventListener('input', (ev) => {
      state.searchQuery = String(ev.target?.value || '');
      renderPlatforms();
    });

    $('selectPopularBtn')?.addEventListener('click', () => {
      state.selectedPlatforms = new Set(SYNC_DATA.popularIds || []);
      renderPlatforms();
      showToast(`已一键勾选 ${state.selectedPlatforms.size} 个常用高频平台`, 'ok');
    });

    $('selectAllBtn')?.addEventListener('click', () => {
      state.selectedPlatforms = new Set(state.platforms.map((p) => p.id));
      renderPlatforms();
      showToast(`已勾选全部 ${state.selectedPlatforms.size} 个平台`, 'ok');
    });

    $('clearAllBtn')?.addEventListener('click', () => {
      state.selectedPlatforms.clear();
      renderPlatforms();
      showToast('已清空勾选平台', 'info');
    });

    $('refreshPlatformsBtn')?.addEventListener('click', () => {
      void refreshPlatformStatuses();
      showToast(`已刷新 ${state.platforms.length} 个主流创作平台登录状态`, 'ok');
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
      showToast(`已将 ${picked.length} 条链接送入一键转链区！`, 'ok');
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
