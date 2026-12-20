// 盘了嘛助手 (Panleme Assistant) Content Script
// 1. Current webpage cloud drive link sniffer (Quark/Baidu/Alipan/Xunlei/UC/189/CMCC/115)
// 2. 7-platform publishing editor auto-fill + floating ready guide bar

(() => {
  if (window.__PANLEME_ASSISTANT_CONTENT_LOADED__) return;
  window.__PANLEME_ASSISTANT_CONTENT_LOADED__ = true;

  const DRIVE_PATTERNS = [
    { type: 'quark', name: '夸克网盘', regex: /https?:\/\/pan\.quark\.cn\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'baidu', name: '百度网盘', regex: /https?:\/\/(?:pan|yun)\.baidu\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'alipan', name: '阿里云盘', regex: /https?:\/\/(?:www\.)?(?:alipan|aliyundrive)\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'xunlei', name: '迅雷云盘', regex: /https?:\/\/pan\.xunlei\.com\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'uc', name: 'UC网盘', regex: /https?:\/\/drive\.uc\.cn\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'cloud189', name: '天翼云盘', regex: /https?:\/\/cloud\.189\.cn\/(?:t|web\/share)\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
    { type: 'cmcc', name: '移动云盘', regex: /https?:\/\/(?:yun\.139\.com|caiyun\.139\.com)\/[^\s"'<>）)]+/gi },
    { type: 'pan115', name: '115网盘', regex: /https?:\/\/(?:115\.com|115cdn\.com|anxia\.com)\/s\/[A-Za-z0-9_-]+(?:\?[^\s"'<>）)]*)?/gi },
  ];

  function extractPasscodeNear(snippet, url) {
    try {
      const parsed = new URL(url);
      const qPwd = parsed.searchParams.get('pwd') || parsed.searchParams.get('password');
      if (qPwd) return qPwd.trim();
    } catch {
      // ignore
    }
    const m = snippet.match(/(?:提取码|访问码|密码|口令|pwd)\s*[：:=]?\s*([A-Za-z0-9]{4,8})/i);
    return m ? m[1] : '';
  }

  function sniffPageLinks() {
    const seen = new Map();
    const bodyText = (document.body && document.body.innerText) || '';

    // 1. Scan visible text with surrounding context for passcodes
    for (const dp of DRIVE_PATTERNS) {
      dp.regex.lastIndex = 0;
      let match;
      while ((match = dp.regex.exec(bodyText)) !== null) {
        const rawUrl = match[0].replace(/[.,;，。；!！]+$/, '');
        const cleanKey = rawUrl.split('?')[0];
        const ctxStart = Math.max(0, match.index - 45);
        const ctxEnd = Math.min(bodyText.length, match.index + rawUrl.length + 45);
        const snippet = bodyText.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ').trim();
        const passcode = extractPasscodeNear(snippet, rawUrl);

        if (!seen.has(cleanKey)) {
          seen.set(cleanKey, {
            driveType: dp.type,
            driveName: dp.name,
            url: rawUrl,
            passcode,
            label: snippet.slice(0, 60) || document.title || dp.name,
          });
        } else if (passcode && !seen.get(cleanKey).passcode) {
          seen.get(cleanKey).passcode = passcode;
        }
      }
    }

    // 2. Scan anchor href attributes
    const anchors = document.querySelectorAll('a[href]');
    for (const a of anchors) {
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('http')) continue;
      for (const dp of DRIVE_PATTERNS) {
        dp.regex.lastIndex = 0;
        const m = dp.regex.exec(href);
        if (m) {
          const rawUrl = m[0];
          const cleanKey = rawUrl.split('?')[0];
          const surrounding = ((a.parentElement && a.parentElement.innerText) || a.innerText || '').replace(/\s+/g, ' ').trim();
          const passcode = extractPasscodeNear(surrounding, rawUrl);
          if (!seen.has(cleanKey)) {
            seen.set(cleanKey, {
              driveType: dp.type,
              driveName: dp.name,
              url: rawUrl,
              passcode,
              label: (a.innerText || surrounding || document.title || dp.name).slice(0, 60),
            });
          } else if (passcode && !seen.get(cleanKey).passcode) {
            seen.get(cleanKey).passcode = passcode;
          }
        }
      }
    }

    return {
      pageTitle: document.title || '',
      pageUrl: window.location.href,
      links: Array.from(seen.values()),
    };
  }

  function setNativeInputValue(el, value) {
    if (!el) return false;
    el.focus();
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      const proto = tag === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el.isContentEditable) {
      el.innerHTML = value
        .split('\n')
        .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>'))
        .join('');
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }));
      return true;
    }
    return false;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function queryFirst(selectors) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) return el;
      } catch {
        // ignore invalid selector
      }
    }
    return null;
  }

  async function copyToClipboardSafe(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        return true;
      } catch {
        return false;
      }
    }
  }

  function getPlatformSelectors(platformId) {
    switch (platformId) {
      case 'mp':
        return {
          title: ['#title', 'input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
          body: ['.ProseMirror', '#edui1_contentplaceholder', '[contenteditable="true"]'],
        };
      case 'zhihu':
        return {
          title: ['.WriteIndex-titleInput textarea', 'textarea[placeholder*="标题"]', 'input[placeholder*="标题"]'],
          body: ['.public-DraftEditor-content', '.ProseMirror', '[contenteditable="true"]'],
        };
      case 'weibo':
        return {
          title: [],
          body: ['textarea[placeholder*="新鲜事"]', 'textarea[class*="Form_input"]', 'textarea', '[contenteditable="true"]'],
        };
      case 'baiduTieba':
        return {
          title: ['input[name="title"]', 'input[placeholder*="标题"]'],
          body: ['#ueditor_replace', '.edui-body-container', '[contenteditable="true"]', 'textarea'],
        };
      case 'bilibili':
        return {
          title: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
          body: ['.ql-editor', '.ProseMirror', '[contenteditable="true"]', 'textarea'],
        };
      case 'xiaohongshu':
        return {
          title: ['input[placeholder*="标题"]', '.c-input_inner'],
          body: ['#post-textarea', '.ql-editor', '.ProseMirror', '[contenteditable="true"]'],
        };
      case 'xiuluo':
      default:
        return {
          title: ['#subject', 'input[name="subject"]', 'input[placeholder*="标题"]'],
          body: ['#message', 'textarea[name="message"]', '.ProseMirror', '[contenteditable="true"]', 'textarea'],
        };
    }
  }

  function showFloatingGuideBar({ platformName, title, content, filledTitle, filledBody }) {
    const existing = document.getElementById('panleme-sync-guide-bar');
    if (existing) existing.remove();

    const bar = document.createElement('div');
    bar.id = 'panleme-sync-guide-bar';
    bar.setAttribute(
      'style',
      [
        'position:fixed',
        'top:14px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:2147483647',
        'background:linear-gradient(135deg,#1254cc,#1769f5,#1e3a8a)',
        'color:#fff',
        'padding:10px 16px',
        'border-radius:14px',
        'box-shadow:0 10px 30px rgba(23,105,245,0.35)',
        'font-family:"PingFang SC","Microsoft YaHei",-apple-system,BlinkMacSystemFont,sans-serif',
        'font-size:13px',
        'display:flex',
        'align-items:center',
        'gap:10px',
        'max-width:92vw',
        'flex-wrap:wrap',
      ].join(';')
    );

    const statusText =
      filledTitle || filledBody
        ? `✅ 盘了嘛助手已为【${platformName}】准备好内容并自动填表（可随时点右侧复制或 Ctrl+V 粘贴并发布）`
        : `⚡ 盘了嘛助手内容已准备好（点击右侧按钮或直接 Ctrl+V 粘贴到【${platformName}】并发布）`;

    const label = document.createElement('span');
    label.textContent = statusText;
    label.style.fontWeight = '700';

    const btnStyle =
      'background:rgba(255,255,255,0.18);color:#fff;border:1px solid rgba(255,255,255,0.32);border-radius:9px;padding:5px 10px;font-size:12px;font-weight:700;cursor:pointer;';

    const copyTitleBtn = document.createElement('button');
    copyTitleBtn.type = 'button';
    copyTitleBtn.textContent = '📋 复制标题';
    copyTitleBtn.setAttribute('style', btnStyle);
    copyTitleBtn.onclick = async () => {
      await copyToClipboardSafe(title);
      copyTitleBtn.textContent = '✅ 已复制标题';
      setTimeout(() => (copyTitleBtn.textContent = '📋 复制标题'), 1800);
    };

    const copyBodyBtn = document.createElement('button');
    copyBodyBtn.type = 'button';
    copyBodyBtn.textContent = '📋 复制正文';
    copyBodyBtn.setAttribute('style', btnStyle);
    copyBodyBtn.onclick = async () => {
      await copyToClipboardSafe(content);
      copyBodyBtn.textContent = '✅ 已复制正文';
      setTimeout(() => (copyBodyBtn.textContent = '📋 复制正文'), 1800);
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute(
      'style',
      'background:transparent;color:rgba(255,255,255,0.85);border:none;font-size:15px;font-weight:700;cursor:pointer;padding:2px 6px;'
    );
    closeBtn.onclick = () => bar.remove();

    bar.append(label, copyTitleBtn, copyBodyBtn, closeBtn);
    document.body.appendChild(bar);
  }

  async function fillPlatformEditor(payload) {
    const { platformId, platformName, title = '', content = '' } = payload || {};
    const selectors = getPlatformSelectors(platformId);
    let filledTitle = false;
    let filledBody = false;

    if (title && selectors.title.length > 0) {
      const titleEl = queryFirst(selectors.title);
      if (titleEl) filledTitle = setNativeInputValue(titleEl, title);
    }

    const bodyText = platformId === 'weibo' && title ? `${title}\n\n${content}` : content;
    if (bodyText && selectors.body.length > 0) {
      const bodyEl = queryFirst(selectors.body);
      if (bodyEl) {
        filledBody = setNativeInputValue(bodyEl, bodyText);
      } else if (platformId === 'mp') {
        const iframe = document.querySelector('#edui1_iframeholder iframe');
        if (iframe && iframe.contentDocument && iframe.contentDocument.body) {
          iframe.contentDocument.body.innerHTML = bodyText
            .split('\n')
            .map((l) => `<p>${escapeHtml(l)}</p>`)
            .join('');
          filledBody = true;
        }
      }
    }

    await copyToClipboardSafe(title && !filledTitle ? `${title}\n\n${content}` : content);
    showFloatingGuideBar({
      platformName: platformName || '当前平台',
      title,
      content: bodyText,
      filledTitle,
      filledBody,
    });

    return { ok: true, filledTitle, filledBody };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PANLEME_PING') {
      sendResponse({ ok: true });
      return false;
    }
    if (msg?.type === 'SNIFF_PAGE_LINKS') {
      sendResponse(sniffPageLinks());
      return false;
    }
    if (msg?.type === 'FILL_PLATFORM_EDITOR') {
      fillPlatformEditor(msg.payload).then(sendResponse);
      return true;
    }
    return false;
  });
})();
