// 盘了嘛助手 (Panlema Assistant) Content Script
// 1. Current webpage cloud drive link sniffer (Quark/Baidu/Alipan/Xunlei/UC/189/CMCC/115)
// 2. 22-platform publishing editor smart fill (rich-text / Markdown / short-post) + clipboard fallback toast bar

(() => {
  if (window.__PANLEMA_ASSISTANT_CONTENT_LOADED__) return;
  window.__PANLEMA_ASSISTANT_CONTENT_LOADED__ = true;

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
          const surrounding = ((a.parentElement && a.parentElement.innerText) || a.innerText || '')
            .replace(/\s+/g, ' ')
            .trim();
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

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function plainTextToHtml(text) {
    return String(text || '')
      .split('\n')
      .map((line) => (line.trim() ? `<p>${escapeHtml(line)}</p>` : '<p><br></p>'))
      .join('');
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || el.tagName === 'TEXTAREA';
  }

  function queryFirst(selectors) {
    if (!Array.isArray(selectors)) return null;
    for (const sel of selectors) {
      try {
        const candidates = document.querySelectorAll(sel);
        for (const el of candidates) {
          if (isElementVisible(el)) return el;
        }
        if (candidates.length > 0) return candidates[0];
      } catch {
        // ignore invalid selector
      }
    }
    return null;
  }

  // React / Vue / Native input & textarea value writer
  function setNativeFormValue(el, value) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;

    el.focus();
    const proto = tag === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  // Write into contenteditable (ProseMirror / Tiptap / Quill / Draft.js / CKEditor / generic)
  function setContentEditableValue(el, text, editorType) {
    if (!el || !el.isContentEditable) return false;
    el.focus();

    // Select all existing placeholder content safely
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      // ignore selection error
    }

    // Try synthetic paste event first for Draft.js / ProseMirror / CodeMirror 6 which track internal state
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      if (editorType === 'rich-text') {
        dt.setData('text/html', plainTextToHtml(text));
      }
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      const notCancelled = el.dispatchEvent(pasteEvent);
      if (!notCancelled && (el.innerText || '').trim().length >= Math.min(8, text.trim().length)) {
        return true;
      }
    } catch {
      // ClipboardEvent constructor may be restricted in some contexts
    }

    // Try execCommand insertText (keeps React/Draft/ProseMirror mutation observers happy)
    try {
      if (document.execCommand && document.execCommand('insertText', false, text)) {
        if ((el.innerText || '').trim().length >= Math.min(8, text.trim().length)) {
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
      }
    } catch {
      // fall through
    }

    // Direct HTML/text fallback
    if (editorType === 'markdown') {
      el.textContent = text;
    } else {
      el.innerHTML = plainTextToHtml(text);
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // Write into CodeMirror 5 / CodeMirror 6 / Monaco / Rich-text / Textarea
  function setEditorBodyValue(el, text, editorType) {
    if (!el) return false;

    // 1. CodeMirror 5 instance
    const cmWrap = el.classList && el.classList.contains('CodeMirror') ? el : el.closest && el.closest('.CodeMirror');
    if (cmWrap && cmWrap.CodeMirror && typeof cmWrap.CodeMirror.setValue === 'function') {
      try {
        cmWrap.CodeMirror.focus();
        cmWrap.CodeMirror.setValue(text);
        if (typeof cmWrap.CodeMirror.save === 'function') cmWrap.CodeMirror.save();
        return true;
      } catch {
        // continue to fallback
      }
    }

    // 2. CodeMirror 6 (.cm-content)
    const cm6 = el.matches && el.matches('.cm-content') ? el : el.querySelector && el.querySelector('.cm-content');
    if (cm6 && cm6.isContentEditable) {
      return setContentEditableValue(cm6, text, 'markdown');
    }

    // 3. Monaco Editor
    const monacoWrap = el.closest && el.closest('.monaco-editor');
    if (monacoWrap) {
      const ta = monacoWrap.querySelector('textarea');
      if (ta && setNativeFormValue(ta, text)) return true;
    }

    // 4. Native textarea / input
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return setNativeFormValue(el, text);
    }

    // 5. ContentEditable (ProseMirror / Quill / Draft / CKEditor / MediumEditor)
    if (el.isContentEditable) {
      return setContentEditableValue(el, text, editorType);
    }

    // 6. Nested editable inside wrapper
    const nestedEditable = el.querySelector && el.querySelector('[contenteditable="true"], textarea');
    if (nestedEditable) {
      return setEditorBodyValue(nestedEditable, text, editorType);
    }

    return false;
  }

  function tryFillIframeEditors(iframeSelectors, text) {
    if (!Array.isArray(iframeSelectors)) return false;
    for (const sel of iframeSelectors) {
      try {
        const iframe = document.querySelector(sel);
        if (iframe && iframe.contentDocument && iframe.contentDocument.body) {
          const doc = iframe.contentDocument;
          doc.body.focus();
          doc.body.innerHTML = plainTextToHtml(text);
          doc.body.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
      } catch {
        // cross-origin iframe or not ready
      }
    }
    return false;
  }

  async function copyToClipboardSafe(text, richHtml = '') {
    try {
      if (richHtml && typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
        const item = new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([richHtml], { type: 'text/html' }),
        });
        await navigator.clipboard.write([item]);
        return true;
      }
    } catch {
      // fall back to writeText
    }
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

  function resolvePlatformSpec(payload) {
    const syncData = globalThis.PANLEMA_SYNC_DATA;
    const platforms = Array.isArray(syncData?.platforms) ? syncData.platforms : [];
    const byId = payload?.platformId ? platforms.find((p) => p.id === payload.platformId) : null;

    if (byId) return byId;
    if (payload?.selectors) {
      return {
        id: payload.platformId || 'generic',
        name: payload.platformName || '当前平台',
        editorType: payload.editorType || 'rich-text',
        fallbackHint: payload.fallbackHint || '',
        selectors: payload.selectors,
      };
    }
    return {
      id: payload?.platformId || 'generic',
      name: payload?.platformName || '当前平台',
      editorType: payload?.editorType || 'rich-text',
      fallbackHint: payload?.fallbackHint || '',
      selectors: {
        title: ['input[placeholder*="标题"]', 'textarea[placeholder*="标题"]'],
        body: ['.ProseMirror', '.ql-editor', '.CodeMirror', '[contenteditable="true"]', 'textarea'],
        iframeBody: ['#ueditor_0', 'iframe[id*="ueditor"]', 'iframe.tox-edit-area__iframe'],
      },
    };
  }

  function attemptFillOnce(spec, title, content) {
    const selectors = spec.selectors || { title: [], body: [], iframeBody: [] };
    let filledTitle = false;
    let filledBody = false;

    const titleSelectors = Array.isArray(selectors.title) ? selectors.title : [];
    const bodySelectors = Array.isArray(selectors.body) ? selectors.body : [];
    const iframeSelectors = Array.isArray(selectors.iframeBody) ? selectors.iframeBody : [];

    if (title && titleSelectors.length > 0) {
      const titleEl = queryFirst(titleSelectors);
      if (titleEl) {
        filledTitle =
          titleEl.tagName === 'INPUT' || titleEl.tagName === 'TEXTAREA'
            ? setNativeFormValue(titleEl, title)
            : setContentEditableValue(titleEl, title, 'short-post');
      }
    }

    const mergeTitleIntoBody = titleSelectors.length === 0 && Boolean(title);
    const bodyText = mergeTitleIntoBody ? `${title}\n\n${content}` : content;

    if (bodyText) {
      if (bodySelectors.length > 0) {
        const bodyEl = queryFirst(bodySelectors);
        if (bodyEl) {
          filledBody = setEditorBodyValue(bodyEl, bodyText, spec.editorType || 'rich-text');
        }
      }
      if (!filledBody && iframeSelectors.length > 0) {
        filledBody = tryFillIframeEditors(iframeSelectors, bodyText);
      }
    }

    return { filledTitle, filledBody, bodyText };
  }

  function showFloatingGuideBar({ platformName, title, content, filledTitle, filledBody, fallbackHint, onRetry }) {
    const existing = document.getElementById('panlema-sync-guide-bar');
    if (existing) existing.remove();

    const bar = document.createElement('div');
    bar.id = 'panlema-sync-guide-bar';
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
        'padding:11px 16px',
        'border-radius:14px',
        'box-shadow:0 12px 32px rgba(18,84,204,0.38)',
        'font-family:"PingFang SC","Microsoft YaHei",-apple-system,BlinkMacSystemFont,sans-serif',
        'font-size:13px',
        'display:flex',
        'flex-direction:column',
        'gap:6px',
        'max-width:92vw',
      ].join(';')
    );

    const topRow = document.createElement('div');
    topRow.setAttribute('style', 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;');

    const statusText =
      filledTitle && filledBody
        ? `✅ 盘了嘛助手已为【${platformName}】填入标题与正文（内容也已复制到剪贴板，核对后直接点发布）`
        : filledTitle || filledBody
          ? `⚡ 盘了嘛助手已填入部分内容，完整正文已自动复制，按 Ctrl+V / Cmd+V 即可粘贴到【${platformName}】`
          : `📋 内容已自动复制，按 Ctrl+V / Cmd+V 即可粘贴到【${platformName}】`;

    const label = document.createElement('span');
    label.textContent = statusText;
    label.style.fontWeight = '700';

    const btnStyle =
      'background:rgba(255,255,255,0.18);color:#fff;border:1px solid rgba(255,255,255,0.34);border-radius:9px;padding:4px 10px;font-size:12px;font-weight:700;cursor:pointer;';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.textContent = '🔄 重新填充';
    retryBtn.setAttribute('style', btnStyle);
    retryBtn.onclick = async () => {
      if (typeof onRetry === 'function') {
        retryBtn.textContent = '⏳ 填充中...';
        await onRetry();
      }
    };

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
      await copyToClipboardSafe(content, plainTextToHtml(content));
      copyBodyBtn.textContent = '✅ 已复制正文';
      setTimeout(() => (copyBodyBtn.textContent = '📋 复制正文'), 1800);
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute(
      'style',
      'background:transparent;color:rgba(255,255,255,0.85);border:none;font-size:15px;font-weight:700;cursor:pointer;padding:2px 6px;margin-left:auto;'
    );
    closeBtn.onclick = () => bar.remove();

    topRow.append(label, retryBtn, copyTitleBtn, copyBodyBtn, closeBtn);
    bar.appendChild(topRow);

    if (!filledBody && fallbackHint) {
      const hintRow = document.createElement('div');
      hintRow.textContent = `💡 提示：${fallbackHint}`;
      hintRow.setAttribute('style', 'font-size:12px;color:rgba(255,255,255,0.92);line-height:1.4;');
      bar.appendChild(hintRow);
    }

    document.body.appendChild(bar);
  }

  async function fillPlatformEditor(payload) {
    const spec = resolvePlatformSpec(payload);
    const title = String(payload?.title || '');
    const content = String(payload?.content || '');
    const platformName = payload?.platformName || spec.name || '当前平台';

    // Retry briefly for async SPA editors (React/Vue/CodeMirror/DraftJS)
    let result = { filledTitle: false, filledBody: false, bodyText: content };
    for (let attempt = 0; attempt < 4; attempt++) {
      result = attemptFillOnce(spec, title, content);
      if (result.filledBody && (!title || result.filledTitle || (spec.selectors?.title || []).length === 0)) {
        break;
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    const clipboardPlain = title && !result.filledTitle && (spec.selectors?.title || []).length > 0
      ? `${title}\n\n${result.bodyText}`
      : result.bodyText;
    const clipboardHtml = spec.editorType === 'rich-text' ? plainTextToHtml(clipboardPlain) : '';

    await copyToClipboardSafe(clipboardPlain, clipboardHtml);

    showFloatingGuideBar({
      platformName,
      title,
      content: result.bodyText,
      filledTitle: result.filledTitle,
      filledBody: result.filledBody,
      fallbackHint: payload?.fallbackHint || spec.fallbackHint || '内容已自动复制，按 Ctrl+V / Cmd+V 即可粘贴',
      onRetry: () => fillPlatformEditor(payload),
    });

    return {
      ok: true,
      platformId: spec.id,
      filledTitle: result.filledTitle,
      filledBody: result.filledBody,
      clipboardCopied: true,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PANLEMA_PING') {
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
