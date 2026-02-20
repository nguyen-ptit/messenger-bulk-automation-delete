// ==UserScript==
// @name         Messenger Bulk Delete Final
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Xóa tin nhắn Messenger (của mình và người khác)
// @author       Junie
// @match        https://www.messenger.com/*
// @match        https://www.facebook.com/messages/*
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const CONFIG = {
    DELAY_HOVER: 1500,
    DELAY_AFTER_MORE: 1200,
    DELAY_AFTER_THUHOI: 1500,
    DELAY_AFTER_RADIO: 800,
    DELAY_AFTER_CONFIRM: 2000,
    DELAY_BETWEEN_MESSAGES: 3000,
    MAX_RETRIES: 3,
    POLL_INTERVAL: 150,
    POLL_TIMEOUT: 5000,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function log(msg, type = "info") {
    const c = { info: "#4FC3F7", success: "#81C784", warn: "#FFB74D", error: "#E57373" };
    console.log(`%c[MBD] ${msg}`, `color:${c[type] || c.info};font-weight:bold`);
  }

  // =============================================================
  // REACT HELPERS
  // =============================================================

  function getReactProps(el) {
    const k = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return k ? el[k] : null;
  }

  function getReactFiber(el) {
    const k = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    return k ? el[k] : null;
  }

  function directReactClick(element) {
    if (!element) return false;
    let el = element;
    for (let d = 0; d < 10 && el; d++) {
      const props = getReactProps(el);
      if (props?.onClick) {
        debugLog(`  Calling onClick on <${el.tagName.toLowerCase()}> with label: "${el.getAttribute('aria-label') || ''}"`);
        return callHandler(el, props.onClick);
      }
      el = el.parentElement;
    }
    // Fallback: native click
    debugLog(`  Fallback to native click on <${element.tagName.toLowerCase()}>`);
    element.click();
    return true;
  }

  function fullEventClick(element) {
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const opts = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, button: 0,
    };
    element.dispatchEvent(new PointerEvent("pointerdown", { ...opts, pointerId: 1, pointerType: "mouse", buttons: 1 }));
    element.dispatchEvent(new MouseEvent("mousedown", { ...opts, buttons: 1 }));
    element.focus?.();
    element.dispatchEvent(new PointerEvent("pointerup", { ...opts, pointerId: 1, pointerType: "mouse", buttons: 0 }));
    element.dispatchEvent(new MouseEvent("mouseup", { ...opts, buttons: 0 }));
    element.dispatchEvent(new MouseEvent("click", { ...opts, buttons: 0 }));
  }

  function callHandler(element, handler) {
    const rect = element.getBoundingClientRect();
    try {
      handler({
        type: "click",
        target: element,
        currentTarget: element,
        bubbles: true,
        cancelable: true,
        defaultPrevented: false,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        button: 0,
        nativeEvent: new MouseEvent("click", { bubbles: true }),
        preventDefault() {},
        stopPropagation() {},
        persist() {},
        isDefaultPrevented: () => false,
        isPropagationStopped: () => false,
      });
      return true;
    } catch (e) {
      debugLog(`handler error: ${e.message}`);
      return false;
    }
  }

  function clickRadioWrapper(divWrapper) {
    const props = getReactProps(divWrapper);
    if (!props) return false;

    const rect = divWrapper.getBoundingClientRect();
    const fakeEvent = {
      type: "click",
      target: divWrapper,
      currentTarget: divWrapper,
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      button: 0,
      nativeEvent: new MouseEvent("click", { bubbles: true }),
      preventDefault() {},
      stopPropagation() {},
      persist() {},
      isDefaultPrevented: () => false,
      isPropagationStopped: () => false,
    };

    try {
      if (props.onMouseDown) props.onMouseDown({ ...fakeEvent, type: "mousedown" });
      if (props.onMouseUp) props.onMouseUp({ ...fakeEvent, type: "mouseup" });
      if (props.onClick) props.onClick(fakeEvent);
      if (props.onFocus) props.onFocus({ ...fakeEvent, type: "focus" });
      return true;
    } catch (e) {
      debugLog(`clickRadioWrapper error: ${e.message}`);
      return false;
    }
  }

  // =============================================================
  // EVENT SIMULATION
  // =============================================================

  // Trước khi click, force remove aria-hidden trên tất cả ancestors
  function ensureVisible(element) {
    let el = element;
    while (el && el !== document.body) {
      if (el.getAttribute("aria-hidden") === "true") {
        el.removeAttribute("aria-hidden");
        if (el.style.display === "none") el.style.removeProperty("display");
      }
      el = el.parentElement;
    }
  }

  function hoverAndCatchMoreButton(msgElement) {
    return new Promise((resolve) => {
      const newButtons = [];
      const moreLabels = ["Xem thêm", "More", "Thêm", "More options"];
      const observer = new MutationObserver((mutations) => {
        mutations.forEach((m) => {
          if (m.type === "attributes" && m.target.nodeType === 1) {
            // Khi aria-hidden/style/class thay đổi, kiểm tra lại element và children
            const els = [m.target, ...m.target.querySelectorAll('[aria-label]')];
            els.forEach((el) => {
              const label = el.getAttribute("aria-label");
              if (!moreLabels.includes(label)) return;
              const rect = el.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                newButtons.push({ element: el, rect });
              }
            });
            return;
          }
          m.addedNodes.forEach((node) => {
            if (node.nodeType !== 1) return;
            const els = [node, ...(node.querySelectorAll?.("*") || [])];
            els.forEach((el) => {
              const label = el.getAttribute?.("aria-label");
              if (moreLabels.includes(label)) {
                const rect = el.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                  newButtons.push({ element: el, rect });
                }
              }
            });
          });
        });
      });

      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-hidden", "style", "class"] });

      msgElement.scrollIntoView({ block: "center", behavior: "instant" });
      setTimeout(() => {
        const rect = msgElement.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const opts = {
          bubbles: true, cancelable: true, composed: true, view: window,
          clientX: x, clientY: y, button: 0, buttons: 0,
          pointerId: 1, pointerType: "mouse",
        };

        const targets = [msgElement];
        msgElement.querySelectorAll("*").forEach((c, i) => {
          if (i < 30) targets.push(c);
        });

        for (const t of targets) {
          t.dispatchEvent(new PointerEvent("pointerover", opts));
          t.dispatchEvent(new PointerEvent("pointerenter", { ...opts, bubbles: false }));
          t.dispatchEvent(new MouseEvent("mouseover", opts));
          t.dispatchEvent(new MouseEvent("mouseenter", { ...opts, bubbles: false }));
        }

        // Mouse move nhiều điểm
        for (let i = 0; i < 5; i++) {
          msgElement.dispatchEvent(new PointerEvent("pointermove", { ...opts, clientX: x + i * 3, clientY: y + i }));
          msgElement.dispatchEvent(new MouseEvent("mousemove", { ...opts, clientX: x + i * 3, clientY: y + i }));
        }

        // Thử trigger React hover handlers
        for (const t of targets) {
          const props = getReactProps(t);
          if (props?.onMouseEnter) try {
            props.onMouseEnter({ type: "mouseenter", target: t, currentTarget: t, preventDefault() {}, stopPropagation() {}, persist() {} });
          } catch (e) {}
          if (props?.onPointerEnter) try {
            props.onPointerEnter({ type: "pointerenter", target: t, currentTarget: t, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", preventDefault() {}, stopPropagation() {}, persist() {} });
          } catch (e) {}
        }
      }, 200);

      setTimeout(() => {
        observer.disconnect();

        // Fallback: tìm nút "Xem thêm" đã có sẵn trong DOM (tin nhắn ảnh)
        // Nút có thể đã tồn tại nhưng bị aria-hidden, sau hover thì hiện ra
        if (newButtons.length === 0) {
          const chatScope = document.querySelector('[role="main"]') || document.body;
          chatScope.querySelectorAll('[aria-label]').forEach(el => {
            const label = el.getAttribute("aria-label");
            if (!moreLabels.includes(label)) return;
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              newButtons.push({ element: el, rect });
            }
          });

          // Nếu vẫn không thấy visible, tìm nút bị aria-hidden gần tin nhắn
          if (newButtons.length === 0) {
            const searchScope = msgElement.closest('[role="row"]') || msgElement;
            searchScope.querySelectorAll('[aria-label]').forEach(el => {
              const label = el.getAttribute("aria-label");
              if (!moreLabels.includes(label)) return;
              // Chấp nhận cả nút bị ẩn - sẽ thử force show
              newButtons.push({ element: el, rect: el.getBoundingClientRect() });
            });
          }
        }

        if (newButtons.length === 0) { resolve(null); return; }

        const msgRect = msgElement.getBoundingClientRect();
        const msgCenterY = msgRect.top + msgRect.height / 2;
        newButtons.sort((a, b) =>
          Math.abs(a.rect.top + a.rect.height / 2 - msgCenterY) -
          Math.abs(b.rect.top + b.rect.height / 2 - msgCenterY)
        );

        resolve(newButtons[0].element);
      }, CONFIG.DELAY_HOVER);
    });
  }

  // =============================================================
  // POLLING & UTILS
  // =============================================================

  function waitForElement(finderFn, timeout = CONFIG.POLL_TIMEOUT) {
    return new Promise((resolve) => {
      const imm = finderFn();
      if (imm) return resolve(imm);
      const start = Date.now();
      const t = setInterval(() => {
        const el = finderFn();
        if (el) { clearInterval(t); resolve(el); }
        else if (Date.now() - start > timeout) { clearInterval(t); resolve(null); }
      }, CONFIG.POLL_INTERVAL);
    });
  }

  function findMenuItemByText(keywords) {
    for (const item of document.querySelectorAll('[role="menuitem"]')) {
      const text = (item.textContent || "").trim();
      if (keywords.some((kw) => text === kw)) return item;
    }
    for (const item of document.querySelectorAll('[role="option"]')) {
      const text = (item.textContent || "").trim();
      if (keywords.some((kw) => text === kw)) return item;
    }
    for (const el of document.querySelectorAll("span, div")) {
      const text = (el.textContent || "").trim();
      if (!keywords.some((kw) => text === kw)) continue;
      if (el.querySelector("span, div")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) continue;
      return el.closest('[role="menuitem"]') || el.closest('[role="option"]') ||
             el.closest('[role="button"]') || el;
    }
    return null;
  }

  // =============================================================
  // TEXT EXTRACTION
  // =============================================================

  const TIMESTAMP_REGEX = /^(\d{1,2}:\d{2}\s*(SA|CH|AM|PM)?|\d{1,2}\s*(SA|CH|AM|PM)|Yesterday|Hôm qua|Hôm nay|Today|T[2-7]|Th[ứ]?\s*\d|Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|\d{1,2}\/\d{1,2}|\d{1,2} th[áa]ng).*$/i;

  function isTimestamp(text) {
    const t = text.trim();
    if (t.length > 50) return false;
    if (TIMESTAMP_REGEX.test(t)) return true;
    if (/^\d{1,2}:\d{2}$/.test(t)) return true;
    if (/^\d+\s*(phút|giờ|giây|ngày|tuần|tháng|năm)/i.test(t)) return true;
    if (/^(vừa xong|just now)/i.test(t)) return true;
    return false;
  }

  function isJunk(text) {
    const t = text.trim();
    if (/^[\n\s·•.]+$/.test(t)) return true;
    if (/^\d+$/.test(t) && t.length <= 2) return true;
    if (t === "Bạn:" || t === "You:") return true;
    return false;
  }

  function extractMessageText(row) {
    const seen = new Set();
    const parts = [];
    row.querySelectorAll('[dir="auto"]').forEach((el) => {
      if (el.closest('[role="button"]')) return;
      if (el.closest("button")) return;
      if (el.closest('[role="toolbar"]')) return;
      const text = el.innerText?.trim();
      if (!text) return;
      if (isTimestamp(text)) return;
      if (isJunk(text)) return;
      if (el.querySelector('[dir="auto"]')) return;
      if (seen.has(text)) return;
      seen.add(text);
      parts.push(text);
    });
    return parts.join(" ").trim();
  }

  // =============================================================
  // SCAN
  // =============================================================

  let scannedMessages = [];

  function scanMessages() {
    scannedMessages = [];
    
    // Tìm vùng chứa tin nhắn đang mở (tránh sidebar)
    const mainChatArea = document.querySelector('[role="main"]') || 
                       document.querySelector('[aria-label="Messages"]') || 
                       document.querySelector('[aria-label="Tin nhắn"]') ||
                       document.body;

    mainChatArea.querySelectorAll('[role="row"]').forEach((row, index) => {
      // Bỏ qua tin nhắn hệ thống nếu cần, nhưng ở đây quét hết các row có nội dung
      let text = extractMessageText(row);
      if (!text && row.querySelector("video")) text = "🎥 [Video]";
      if (!text && row.querySelector('img[src*="scontent"]')) text = "📷 [Hình ảnh]";
      if (!text && row.querySelector("img")) text = "📷 [Hình ảnh/Sticker]";
      if (!text) return;

      const own = isOwnMessage(row);
      scannedMessages.push({
        index, element: row,
        text: text.length > 100 ? text.substring(0, 100) + "..." : text,
        selected: false, deleted: false,
        own: own
      });
    });
    renderList();
    setStatus(`${scannedMessages.length} tin nhắn.`);
  }

  function isOwnMessage(row) {
    let alignment = "unknown";
    let el = row;
    for (let d = 0; d < 5; d++) {
      if (!el) break;
      const cs = window.getComputedStyle(el);
      if (cs.justifyContent === "flex-end") {
        alignment = "flex-end";
        break;
      }
      for (const c of el.children) {
        if (window.getComputedStyle(c).justifyContent === "flex-end") {
          alignment = "flex-end (child)";
          break;
        }
      }
      if (alignment !== "unknown") break;
      el = el.firstElementChild;
    }

    const rect = row.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const mainArea = document.querySelector('[role="main"]');
    const mainRect = mainArea ? mainArea.getBoundingClientRect() : { left: 0, width: window.innerWidth };
    const chatCenterX = mainRect.left + mainRect.width / 2;

    const isRightAligned = (alignment !== "unknown");
    const isRightPositioned = (rect.width > 0 && rect.width < window.innerWidth * 0.85 && centerX > chatCenterX);

    return isRightAligned || isRightPositioned;
  }

  // =============================================================
  // UI
  // =============================================================

  function createUI() {
    const existing = document.getElementById("mbd-panel");
    if (existing) existing.remove();
    
    // Create Bubble Icon
    const existingBubble = document.getElementById("mbd-bubble");
    if (existingBubble) existingBubble.remove();
    
    const bubble = document.createElement("div");
    bubble.id = "mbd-bubble";
    bubble.innerHTML = "🗑️";
    bubble.style = "position:fixed;bottom:20px;right:20px;z-index:99999;background:#89b4fa;color:#1e1e2e;width:50px;height:50px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:24px;box-shadow:0 4px 12px rgba(0,0,0,0.3);transition:transform 0.2s";
    bubble.onmouseover = () => bubble.style.transform = "scale(1.1)";
    bubble.onmouseout = () => bubble.style.transform = "scale(1)";
    document.body.appendChild(bubble);

    const panel = document.createElement("div");
    panel.id = "mbd-panel";
    panel.style.display = "none"; // Mặc định ẩn
    panel.innerHTML = `
      <style>
        #mbd-panel{position:fixed;bottom:80px;right:20px;z-index:99999;background:#1e1e2e;color:#cdd6f4;border-radius:12px;padding:16px;width:380px;font-family:'Segoe UI',sans-serif;box-shadow:0 8px 32px rgba(0,0,0,0.5);border:1px solid #45475a;max-height:80vh;display:flex;flex-direction:column}
        #mbd-panel h3{margin:0 0 10px;font-size:15px;color:#89b4fa;display:flex;align-items:center;gap:8px}
        #mbd-panel .mbd-list{flex:1;overflow-y:auto;max-height:400px;border:1px solid #313244;border-radius:8px;margin-bottom:12px}
        #mbd-panel .mbd-item{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-bottom:1px solid #313244;cursor:pointer;transition:background .15s}
        #mbd-panel .mbd-item:hover{background:#313244}
        #mbd-panel .mbd-item:last-child{border-bottom:none}
        #mbd-panel .mbd-item input[type="checkbox"]{margin-top:3px;accent-color:#f38ba8;width:16px;height:16px;cursor:pointer}
        #mbd-panel .mbd-text{font-size:13px;line-height:1.4;word-break:break-word;flex:1}
        #mbd-panel .mbd-own{color:#89b4fa;font-size:10px;font-weight:bold;margin-right:4px}
        #mbd-panel .mbd-other{color:#f38ba8;font-size:10px;font-weight:bold;margin-right:4px}
        #mbd-panel .mbd-actions{display:flex;gap:8px}
        #mbd-panel .mbd-btn{flex:1;padding:9px;border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;transition:opacity .2s}
        #mbd-panel .mbd-btn:hover{opacity:.85}
        #mbd-panel .mbd-btn:disabled{opacity:.4;cursor:not-allowed}
        #mbd-panel .mbd-btn-danger{background:#f38ba8;color:#1e1e2e}
        #mbd-panel .mbd-btn-secondary{background:#45475a;color:#cdd6f4}
        #mbd-panel .mbd-btn-scan{background:#89b4fa;color:#1e1e2e}
        #mbd-panel .mbd-status{font-size:12px;color:#a6adc8;text-align:center;margin-top:6px;min-height:18px}
        #mbd-panel .mbd-header-actions{display:flex;gap:6px;margin-bottom:10px}
        #mbd-panel .mbd-count{background:#f38ba8;color:#1e1e2e;border-radius:12px;padding:1px 8px;font-size:12px;font-weight:bold}
        #mbd-panel .mbd-deleted{text-decoration:line-through;opacity:.5}
        #mbd-panel .mbd-progress{height:4px;background:#313244;border-radius:2px;margin-bottom:8px;overflow:hidden}
        #mbd-panel .mbd-progress-bar{height:100%;background:#89b4fa;border-radius:2px;transition:width .3s;width:0%}
        #mbd-panel .mbd-debug{font-size:11px;color:#a6adc8;margin-top:4px;max-height:150px;overflow-y:auto;border:1px solid #313244;border-radius:4px;padding:6px 8px;display:none;white-space:pre-wrap;background:#181825}
      </style>
      <h3>🗑️ Messenger Tools Final <span id="mbd-count" class="mbd-count" style="display:none">0</span></h3>
      <div class="mbd-header-actions">
        <button class="mbd-btn mbd-btn-scan" id="mbd-scan">🔍 Quét</button>
        <button class="mbd-btn mbd-btn-secondary" id="mbd-select-all">☑️ Chọn hết</button>
        <button class="mbd-btn mbd-btn-secondary" id="mbd-toggle-debug" style="flex:0.5">🐛</button>
      </div>
      <div class="mbd-progress" id="mbd-progress" style="display:none">
        <div class="mbd-progress-bar" id="mbd-progress-bar"></div>
      </div>
      <div class="mbd-list" id="mbd-list">
        <div style="padding:20px;text-align:center;color:#6c7086;">Nhấn "Quét" để bắt đầu.</div>
      </div>
      <div class="mbd-actions">
        <button class="mbd-btn mbd-btn-danger" id="mbd-delete" disabled>🗑️ Xóa (0)</button>
        <button class="mbd-btn mbd-btn-secondary" id="mbd-close">✖ Ẩn</button>
      </div>
      <div class="mbd-status" id="mbd-status"></div>
      <div class="mbd-debug" id="mbd-debug"></div>
    `;
    document.body.appendChild(panel);

    bubble.addEventListener("click", () => {
      panel.style.display = panel.style.display === "none" ? "flex" : "none";
    });

    document.getElementById("mbd-scan").addEventListener("click", scanMessages);
    document.getElementById("mbd-select-all").addEventListener("click", toggleSelectAll);
    document.getElementById("mbd-delete").addEventListener("click", deleteSelected);
    document.getElementById("mbd-close").addEventListener("click", () => {
      panel.style.display = "none";
    });
    document.getElementById("mbd-toggle-debug").addEventListener("click", () => {
      const d = document.getElementById("mbd-debug");
      d.style.display = d.style.display === "none" ? "block" : "none";
    });
  }

  function debugLog(msg) {
    const d = document.getElementById("mbd-debug");
    if (d) { d.textContent += msg + "\n"; d.scrollTop = d.scrollHeight; }
    log("  " + msg, "info");
  }
  function setStatus(msg) { const el = document.getElementById("mbd-status"); if (el) el.textContent = msg; }
  function setProgress(cur, total) {
    const b = document.getElementById("mbd-progress-bar");
    const c = document.getElementById("mbd-progress");
    if (b && c) { c.style.display = "block"; b.style.width = `${(cur / total) * 100}%`; }
  }
  function renderList() {
    const list = document.getElementById("mbd-list");
    if (!scannedMessages.length) { list.innerHTML = '<div style="padding:20px;text-align:center;color:#6c7086;">Không tìm thấy.</div>'; return; }
    list.innerHTML = scannedMessages.map((m, i) => `
      <label class="mbd-item"><input type="checkbox" ${m.selected ? "checked" : ""} ${m.deleted ? "disabled" : ""} data-idx="${i}">
      <span class="mbd-text ${m.deleted ? "mbd-deleted" : ""}">
        <span class="${m.own ? 'mbd-own' : 'mbd-other'}">[${m.own ? 'MÌNH' : 'HỌ'}]</span>
        ${m.deleted ? "✅ " : ""}${escapeHtml(m.text)}
      </span></label>`).join("");
    list.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener("change", (e) => { scannedMessages[parseInt(e.target.dataset.idx)].selected = e.target.checked; updateDeleteButton(); });
    });
    updateDeleteButton();
  }
  function escapeHtml(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
  function updateDeleteButton() {
    const c = scannedMessages.filter((m) => m.selected && !m.deleted).length;
    document.getElementById("mbd-delete").textContent = `🗑️ Xóa (${c})`;
    document.getElementById("mbd-delete").disabled = c === 0;
    const badge = document.getElementById("mbd-count"); badge.textContent = c; badge.style.display = c > 0 ? "inline" : "none";
  }
  function toggleSelectAll() {
    const a = scannedMessages.filter((m) => !m.deleted);
    const all = a.every((m) => m.selected);
    a.forEach((m) => (m.selected = !all));
    renderList();
  }

  // =============================================================
  // DELETE FLOW
  // =============================================================

  async function deleteSelected() {
    const toDelete = scannedMessages.filter((m) => m.selected && !m.deleted);
    if (!toDelete.length) return;
    if (!confirm(`Xóa ${toDelete.length} tin nhắn?\n⚠️ Hành động này sẽ gỡ tin nhắn ở phía bạn!`)) return;
    document.getElementById("mbd-delete").disabled = true;
    document.getElementById("mbd-scan").disabled = true;
    let ok = 0, fail = 0;
    for (let i = 0; i < toDelete.length; i++) {
      const msg = toDelete[i];
      setStatus(`⏳ ${i + 1}/${toDelete.length}: "${msg.text.substring(0, 30)}..."`);
      setProgress(i, toDelete.length);
      const success = await deleteSingleMessage(msg.element, msg.own);
      if (success) { ok++; msg.deleted = true; msg.selected = false; } else { fail++; }
      renderList();
      if (i < toDelete.length - 1) await sleep(CONFIG.DELAY_BETWEEN_MESSAGES);
    }
    setProgress(toDelete.length, toDelete.length);
    setStatus(`✅ ${ok} ok${fail ? `, ❌ ${fail} fail` : ""}`);
    document.getElementById("mbd-scan").disabled = false;
    updateDeleteButton();
  }

  async function deleteSingleMessage(msgElement, isOwn) {
    for (let attempt = 1; attempt <= CONFIG.MAX_RETRIES; attempt++) {
      try {
        debugLog(`\n--- Lần ${attempt} ---`);

        // Đóng dialog cũ nếu còn mở
        const oldDialog = document.querySelector('[role="dialog"]');
        if (oldDialog) {
          debugLog("Đóng dialog cũ...");
          const closeBtn = oldDialog.querySelector('[aria-label="Đóng"], [aria-label="Close"]');
          if (closeBtn) directReactClick(closeBtn);
          await sleep(800);
        }

        // BƯỚC 1: Hover + bắt nút "Xem thêm"
        msgElement.scrollIntoView({ behavior: "instant", block: "center" });
        await sleep(300);

        const moreBtn = await hoverAndCatchMoreButton(msgElement);
        if (!moreBtn) {
          debugLog("❌ Không bắt được nút Xem thêm");
          if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
          return false;
        }

        debugLog(`✅ Found "Xem thêm"`);

        // BƯỚC 2: Ensure visible + Click "Xem thêm"
        ensureVisible(moreBtn);
        directReactClick(moreBtn);
        await sleep(CONFIG.DELAY_AFTER_MORE);

        // Kiểm tra menu đã mở chưa
        let menuItems = document.querySelectorAll('[role="menuitem"], [role="option"]');
        if (menuItems.length === 0) {
           debugLog("⚠️ Menu chưa mở, thử click native + full sequence...");
           moreBtn.click();
           fullEventClick(moreBtn);
           await sleep(CONFIG.DELAY_AFTER_MORE);
           menuItems = document.querySelectorAll('[role="menuitem"], [role="option"]');
        }

        // BƯỚC 3: Tìm + click "Gỡ" / "Thu hồi"
        // Ưu tiên keywords theo loại tin nhắn
        const allRemoveKeywords = ["Thu hồi", "Unsend", "Remove", "Gỡ", "Gỡ tin nhắn", "Remove message", "Xóa tin nhắn", "Xóa"];
        const removeKeywords = (isOwn === false)
          ? ["Gỡ", "Gỡ tin nhắn", "Remove", "Remove message", ...allRemoveKeywords.filter(k => !["Gỡ", "Gỡ tin nhắn", "Remove", "Remove message"].includes(k))]
          : allRemoveKeywords;
        const thuhoiBtn = await waitForElement(() => findMenuItemByText(removeKeywords));

        if (!thuhoiBtn) {
          debugLog('❌ Menu "Gỡ" không thấy. Các item hiện có:');
          document.querySelectorAll('[role="menuitem"], [role="option"]').forEach((item, idx) => {
             debugLog(`  [${idx}]: ${item.textContent?.trim()}`);
          });
          document.body.click(); // Close menu
          if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
          return false;
        }

        debugLog(`✅ Found "Gỡ" menu item`);
        directReactClick(thuhoiBtn);
        await sleep(CONFIG.DELAY_AFTER_THUHOI);

        // BƯỚC 4: Dialog → Xử lý radio (nơi chọn "Gỡ ở phía bạn" hoặc "Thu hồi với mọi người")
        const dialog = await waitForElement(() => document.querySelector('[role="dialog"]'));
        if (!dialog) {
          debugLog("❌ Dialog không mở sau khi click 'Gỡ'");
          // Thử click lại bằng full sequence
          fullEventClick(thuhoiBtn);
          await sleep(CONFIG.DELAY_AFTER_THUHOI);
          if (!document.querySelector('[role="dialog"]')) {
             document.body.click();
             if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
             return false;
          }
        }

        debugLog("✅ Dialog opened");

        // Tìm lựa chọn radio (thường cho tin nhắn của mình)
        const radioKeywords = ["Thu hồi với bạn", "Remove for you", "Gỡ ở phía bạn", "Gỡ tin nhắn ở phía bạn", "Xóa ở phía tôi"];
        const radioWrapper = await waitForElement(() => {
          const d = document.querySelector('[role="dialog"]');
          if (!d) return null;
          const allDivs = d.querySelectorAll("div");
          for (const div of allDivs) {
            const text = (div.textContent || "").trim();
            if (!radioKeywords.some(kw => text.includes(kw))) continue;
            
            const props = getReactProps(div);
            if (props?.onClick) return div;
          }
          return null;
        }, 1500); 

        if (radioWrapper) {
          debugLog("✅ Chọn option radio...");
          clickRadioWrapper(radioWrapper);
          await sleep(CONFIG.DELAY_AFTER_RADIO);
        }

        // BƯỚC 5: Click nút "Gỡ" / "Remove" xác nhận trong Dialog
        const confirmKeywords = ["Gỡ", "Remove"];
        const confirmBtn = await waitForElement(() => {
          const d = document.querySelector('[role="dialog"]');
          if (!d) return null;
          const btns = d.querySelectorAll('[role="button"]');
          for (const btn of btns) {
            const text = (btn.textContent || "").trim();
            const label = (btn.getAttribute("aria-label") || "").trim();
            const isMatch = confirmKeywords.some(kw => text === kw || label === kw);
            if (!isMatch) continue;

            const isDisabled = btn.getAttribute("aria-disabled") === "true";
            if (isDisabled) {
               debugLog("  Found confirm button but it is DISABLED");
               continue;
            }

            const props = getReactProps(btn);
            if (props?.onClick) return btn;
          }
          return null;
        });

        if (!confirmBtn) {
          debugLog('❌ Không tìm thấy nút confirm ENABLED');
          const closeBtn = document.querySelector('[role="dialog"] [aria-label="Đóng"], [role="dialog"] [aria-label="Close"]');
          if (closeBtn) directReactClick(closeBtn);
          if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
          return false;
        }

        // BƯỚC 6: Click confirm cuối cùng
        debugLog("✅ Clicking Confirm...");
        directReactClick(confirmBtn);
        await sleep(CONFIG.DELAY_AFTER_CONFIRM);

        // VERIFY: Dialog phải biến mất
        const finalDialog = document.querySelector('[role="dialog"]');
        if (!finalDialog) {
          debugLog("🎉 THÀNH CÔNG!");
          return true;
        } else {
           debugLog("⚠️ Dialog vẫn còn, thử click native confirm...");
           confirmBtn.click();
           fullEventClick(confirmBtn);
           await sleep(CONFIG.DELAY_AFTER_CONFIRM);
           if (!document.querySelector('[role="dialog"]')) {
              debugLog("🎉 THÀNH CÔNG (sau fallback)!");
              return true;
           }
        }

        if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
        return false;

      } catch (err) {
        debugLog(`ERROR: ${err.message}`);
        const closeBtn = document.querySelector('[role="dialog"] [aria-label="Đóng"]');
        if (closeBtn) directReactClick(closeBtn);
        await sleep(500);
        if (attempt < CONFIG.MAX_RETRIES) { await sleep(1000); continue; }
        return false;
      }
    }
    return false;
  }

  // ——— START ———
  if (!location.hostname.includes("messenger.com") && !location.hostname.includes("facebook.com")) {
    alert("⚠️ Chỉ chạy trên messenger.com / facebook.com"); return;
  }
  createUI();
  log("🚀 vFinal ready!", "success");
})();
