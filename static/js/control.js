(() => {
  // State
  let lang = "ar";
  let settings = {};
  let presentations = [];
  let activePresId = null;
  let items = [];
  let previewItemId = null;
  let previewPage = 1;
  let liveState = {
    mode: "standby",
    live_item: null,
    live_page: 1,
    video_status: { playing: false, current_time: 0, duration: 0, muted: false },
  };
  let editingPresId = null;
  let editingSlideId = null;
  let editingWebId = null;
  let dragItemId = null;
  let lastLiveRenderKey = "";
  let navTarget = "preview"; // "preview" | "live"

  // DOM refs
  const presSelect = document.getElementById("pres-select");
  const segmentsList = document.getElementById("segments-list");
  const segmentsCount = document.getElementById("segments-count");
  const previewViewport = document.getElementById("preview-viewport");
  const previewControls = document.getElementById("preview-controls");
  const previewHeaderActions = document.getElementById("preview-header-actions");
  const liveViewport = document.getElementById("live-viewport");
  const liveControls = document.getElementById("live-controls");
  const liveItemName = document.getElementById("live-item-name");
  const notesInput = document.getElementById("notes-input");
  const notesStatus = document.getElementById("notes-status");
  const btnGoLive = document.getElementById("btn-go-live");
  const btnNextLive = document.getElementById("btn-next-live");
  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("file-input");
  const uploadToast = document.getElementById("upload-toast");
  const displaysPopover = document.getElementById("displays-popover");
  const previewCard = document.getElementById("preview-card");
  const liveCard = document.getElementById("live-card");
  const btnNavPreview = document.getElementById("btn-nav-preview");
  const btnNavLive = document.getElementById("btn-nav-live");

  function t(key) {
    return (window.I18N[lang] && window.I18N[lang][key]) || window.I18N.en[key] || key;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function parseSlide(item) {
    try {
      return JSON.parse(item.content_text || "{}");
    } catch {
      return { heading: item.title || "", body: item.content_text || "" };
    }
  }

  function parseWeb(item) {
    try {
      return JSON.parse(item.content_text || "{}");
    } catch {
      return { url: (item.content_text || "").trim() };
    }
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function applyLanguage(newLang) {
    lang = newLang === "en" ? "en" : "ar";
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });

    renderSegments();
    renderPreview();
    renderLiveMonitor(true);
    renderNavTarget();
  }

  function renderNavTarget() {
    const isPrev = navTarget === "preview";
    previewCard?.classList.toggle("nav-active", isPrev);
    liveCard?.classList.toggle("nav-active", !isPrev);
    if (btnNavPreview) {
      btnNavPreview.classList.toggle("is-active", isPrev);
      btnNavPreview.textContent = isPrev ? t("navTargetActive") : t("navTargetSelect");
    }
    if (btnNavLive) {
      btnNavLive.classList.toggle("is-active", !isPrev);
      btnNavLive.textContent = !isPrev ? t("navTargetActive") : t("navTargetSelect");
    }
  }

  function setNavTarget(target) {
    navTarget = target === "live" ? "live" : "preview";
    renderNavTarget();
  }

  previewCard?.addEventListener("click", () => setNavTarget("preview"));
  liveCard?.addEventListener("click", () => setNavTarget("live"));
  btnNavPreview?.addEventListener("click", (e) => {
    e.stopPropagation();
    setNavTarget("preview");
  });
  btnNavLive?.addEventListener("click", (e) => {
    e.stopPropagation();
    setNavTarget("live");
  });

  function typeLabel(type) {
    if (type === "image") return t("typeImage");
    if (type === "video") return t("typeVideo");
    if (type === "pdf") return t("typePdf");
    if (type === "pptx") return t("typePptx");
    if (type === "web") return t("typeWeb");
    return t("typeText");
  }

  const ICONS = {
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
    video: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 9l5 3-5 3V9z"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/>',
    pptx: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4M7 12l3-3 3 2 4-4"/>',
    text: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
    up: '<path d="M18 15l-6-6-6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    snowflake: '<path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
    restart: '<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>',
    mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
    unmute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
    prev: '<path d="M15 18l-6-6 6-6"/>',
    next: '<path d="M9 18l6-6-6-6"/>',
    eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
    globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
    externalLink: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  };

  function icon(name) {
    return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  }

  function typeIcon(type) {
    if (type === "image") return icon("image");
    if (type === "video") return icon("video");
    if (type === "pdf") return icon("pdf");
    if (type === "pptx") return icon("pptx");
    if (type === "web") return icon("globe");
    return icon("text");
  }

  function getPreviewItem() {
    return items.find((i) => i.id === previewItemId) || null;
  }

  // ---- Presentations ----
  async function loadPresentations(selectId = null) {
    presentations = await api("/api/presentations");
    presSelect.innerHTML = presentations
      .map((p) => `<option value="${p.id}">${escapeHtml(p.title)} (${p.item_count})</option>`)
      .join("");

    if (presentations.length === 0) {
      activePresId = null;
      items = [];
      renderSegments();
      renderPreview();
      return;
    }

    const targetId = selectId || activePresId;
    const found = presentations.find((p) => p.id === targetId);
    activePresId = found ? found.id : presentations[0].id;
    presSelect.value = String(activePresId);
    await loadItems();
  }

  async function loadItems() {
    if (!activePresId) {
      items = [];
      renderSegments();
      renderPreview();
      return;
    }
    items = await api(`/api/presentations/${activePresId}/items`);
    if (previewItemId && !items.some((i) => i.id === previewItemId)) {
      previewItemId = null;
      previewPage = 1;
    }
    if (!previewItemId && items.length > 0) {
      previewItemId = items[0].id;
      previewPage = 1;
    }
    renderSegments();
    renderPreview();
  }

  // ---- Segments List ----
  function renderSegments() {
    segmentsCount.textContent = String(items.length);
    if (items.length === 0) {
      segmentsList.innerHTML = `<div class="monitor-empty">${escapeHtml(t("noItems"))}</div>`;
      return;
    }

    const liveId = liveState.live_item ? liveState.live_item.id : null;
    segmentsList.innerHTML = "";

    items.forEach((item, index) => {
      const isPreview = item.id === previewItemId;
      const isLive = item.id === liveId && liveState.mode === "live";

      const card = document.createElement("div");
      card.className = `segment-card ${isPreview ? "is-preview" : ""} ${isLive ? "is-live" : ""}`;
      card.draggable = true;
      card.dataset.id = String(item.id);

      let thumbHtml = typeIcon(item.item_type);
      if (item.item_type === "image") {
        thumbHtml = `<img src="/media/item/${item.id}" alt="" />`;
      } else if (item.item_type === "pdf" || item.item_type === "pptx") {
        thumbHtml = `<img src="/media/item/${item.id}?page=1" alt="" />`;
      }

      const pagesBadge = (item.item_type === "pdf" || item.item_type === "pptx") ? ` • ${item.page_count}p` : "";

      card.innerHTML = `
        <div class="segment-top">
          <div class="segment-thumb">${thumbHtml}</div>
          <div class="segment-info">
            <div class="segment-title">${escapeHtml(item.title)}</div>
            <div class="segment-meta">
              <span>${typeLabel(item.item_type)}${pagesBadge}</span>
              ${isPreview ? `<span class="badge badge-preview">${t("previewBadge")}</span>` : ""}
              ${isLive ? `<span class="badge badge-live"><span class="live-dot"></span> ${t("liveBadge")}</span>` : ""}
            </div>
          </div>
        </div>
        <div class="segment-actions">
          <div class="segment-actions-left">
            <button class="mini-btn" data-act="up" ${index === 0 ? "disabled" : ""} title="${t("moveUp")}">${icon("up")}</button>
            <button class="mini-btn" data-act="down" ${index === items.length - 1 ? "disabled" : ""} title="${t("moveDown")}">${icon("down")}</button>
            ${(item.item_type === "text" || item.item_type === "web") ? `<button class="mini-btn" data-act="edit">${icon("edit")}</button>` : ""}
            <button class="mini-btn" data-act="delete" title="${t("deleteItem")}">${icon("trash")}</button>
          </div>
          <div class="segment-actions-right">
            <button class="mini-btn mini-btn-live" data-act="golive">${t("goLiveBtn")}</button>
          </div>
        </div>
      `;

      // Single click selects into PRIVATE PREVIEW only
      card.addEventListener("click", (e) => {
        const actBtn = e.target.closest("[data-act]");
        if (actBtn) {
          e.stopPropagation();
          handleItemAction(item, index, actBtn.dataset.act);
          return;
        }
        selectPreview(item.id);
      });

      // Double click pushes directly to Live
      card.addEventListener("dblclick", () => {
        selectPreview(item.id);
        pushPreviewToLive();
      });

      // Drag and drop reorder
      card.addEventListener("dragstart", () => {
        dragItemId = item.id;
        card.style.opacity = "0.5";
      });
      card.addEventListener("dragend", () => {
        dragItemId = null;
        card.style.opacity = "1";
      });
      card.addEventListener("dragover", (e) => {
        e.preventDefault();
      });
      card.addEventListener("drop", async (e) => {
        e.preventDefault();
        if (!dragItemId || dragItemId === item.id) return;
        const fromIdx = items.findIndex((x) => x.id === dragItemId);
        const toIdx = items.findIndex((x) => x.id === item.id);
        if (fromIdx < 0 || toIdx < 0) return;
        const copy = [...items];
        const [moved] = copy.splice(fromIdx, 1);
        copy.splice(toIdx, 0, moved);
        items = await api(`/api/presentations/${activePresId}/items/reorder`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ordered_ids: copy.map((x) => x.id) }),
        });
        renderSegments();
      });

      segmentsList.appendChild(card);
    });
  }

  async function handleItemAction(item, index, action) {
    if (action === "golive") {
      selectPreview(item.id);
      await pushPreviewToLive();
      return;
    }
    if (action === "edit") {
      if (item.item_type === "web") {
        openWebModal(item);
      } else {
        openSlideModal(item);
      }
      return;
    }
    if (action === "delete") {
      if (!(await showConfirm(t("confirmDeleteItem")))) return;
      await api(`/api/items/${item.id}`, { method: "DELETE" });
      await loadPresentations(activePresId);
      return;
    }
    if (action === "up" && index > 0) {
      const copy = [...items];
      [copy[index - 1], copy[index]] = [copy[index], copy[index - 1]];
      items = await api(`/api/presentations/${activePresId}/items/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordered_ids: copy.map((x) => x.id) }),
      });
      renderSegments();
    }
    if (action === "down" && index < items.length - 1) {
      const copy = [...items];
      [copy[index + 1], copy[index]] = [copy[index], copy[index + 1]];
      items = await api(`/api/presentations/${activePresId}/items/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ordered_ids: copy.map((x) => x.id) }),
      });
      renderSegments();
    }
  }

  function selectPreview(itemId) {
    previewItemId = itemId;
    previewPage = 1;
    renderSegments();
    renderPreview();
  }

  function swapViewportImage(viewport, src, alt, extraHtml = "") {
    const token = String(Number(viewport.dataset.imgToken || "0") + 1);
    viewport.dataset.imgToken = token;
    const existingImg = viewport.querySelector(":scope > img");
    if (!existingImg) {
      viewport.innerHTML = `<div class="viewport-loading">${escapeHtml(t("loadingPage"))}</div>`;
    }
    const preload = new Image();
    const apply = () => {
      if (viewport.dataset.imgToken !== token) return;
      if (existingImg && !extraHtml) {
        existingImg.src = src;
        existingImg.alt = alt || "";
      } else {
        viewport.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt || "")}" />${extraHtml}`;
      }
    };
    preload.onload = () => {
      if (typeof preload.decode === "function") {
        preload.decode().catch(() => {}).finally(apply);
      } else {
        apply();
      }
    };
    preload.onerror = apply;
    preload.src = src;
  }

  // ---- Render Private Preview ----
  function renderPreview() {
    const item = getPreviewItem();
    previewHeaderActions.innerHTML = "";
    previewControls.innerHTML = "";
    previewViewport.dataset.imgToken = String(Number(previewViewport.dataset.imgToken || "0") + 1);

    if (!item) {
      previewViewport.innerHTML = `<div class="monitor-empty">${escapeHtml(t("nothingPreviewed"))}</div>`;
      notesInput.value = "";
      notesInput.disabled = true;
      btnGoLive.disabled = true;
      btnNextLive.disabled = true;
      return;
    }

    notesInput.disabled = false;
    notesInput.value = item.notes || "";
    notesStatus.textContent = "";
    btnGoLive.disabled = false;
    const idx = items.findIndex((i) => i.id === item.id);
    btnNextLive.disabled = idx < 0 || idx >= items.length - 1;

    if (item.item_type === "text") {
      const editBtn = document.createElement("button");
      editBtn.className = "btn btn-sm";
      editBtn.innerHTML = `${icon("edit")} ${escapeHtml(t("editSlide"))}`;
      editBtn.onclick = () => openSlideModal(item);
      previewHeaderActions.appendChild(editBtn);

      const cfg = parseSlide(item);
      previewViewport.innerHTML = `
        <div class="text-slide-view align-${cfg.align || "center"} scale-${cfg.font_scale || "lg"}"
             style="background:${escapeHtml(cfg.bg_color || "#090D18")};color:${escapeHtml(cfg.text_color || "#F1F3FF")};">
          ${cfg.heading ? `<div class="text-slide-heading">${escapeHtml(cfg.heading)}</div>` : ""}
          ${cfg.body ? `<div class="text-slide-body">${escapeHtml(cfg.body)}</div>` : ""}
        </div>
      `;
    } else if (item.item_type === "image") {
      swapViewportImage(previewViewport, `/media/item/${item.id}`, item.title || "");
    } else if (item.item_type === "pdf" || item.item_type === "pptx") {
      swapViewportImage(previewViewport, `/media/item/${item.id}?page=${previewPage}`, "");
      if (previewPage < item.page_count) {
        new Image().src = `/media/item/${item.id}?page=${previewPage + 1}`;
      }
      if (previewPage > 1) {
        new Image().src = `/media/item/${item.id}?page=${previewPage - 1}`;
      }
      previewControls.innerHTML = `
        <div class="control-group">
          <button id="prev-p-btn" class="btn btn-sm" ${previewPage <= 1 ? "disabled" : ""}>${icon("prev")} ${t("prevItem")}</button>
          <span style="font-size:12px;color:var(--text-muted);">${t("page")} ${previewPage} ${t("of")} ${item.page_count}</span>
          <button id="next-p-btn" class="btn btn-sm" ${previewPage >= item.page_count ? "disabled" : ""}>${t("nextItem")} ${icon("next")}</button>
        </div>
        <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.title)}</span>
      `;
      document.getElementById("prev-p-btn").onclick = () => {
        if (previewPage > 1) {
          previewPage--;
          renderPreview();
        }
      };
      document.getElementById("next-p-btn").onclick = () => {
        if (previewPage < item.page_count) {
          previewPage++;
          renderPreview();
        }
      };
    } else if (item.item_type === "video") {
      previewViewport.innerHTML = `<video src="/media/item/${item.id}" controls muted playsinline style="width:100%;height:100%;"></video>`;
      previewControls.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.title)} (Muted in Preview)</span>`;
    } else if (item.item_type === "web") {
      const cfg = parseWeb(item);
      const url = cfg.url || "";
      const editBtn = document.createElement("button");
      editBtn.className = "btn btn-sm";
      editBtn.innerHTML = `${icon("edit")} ${escapeHtml(t("editSlide"))}`;
      editBtn.onclick = () => openWebModal(item);
      previewHeaderActions.appendChild(editBtn);

      previewViewport.innerHTML = `<iframe id="preview-web-frame" class="web-iframe" src="${escapeHtml(url)}" allow="autoplay; fullscreen; picture-in-picture" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
      previewControls.innerHTML = `
        <div class="control-group">
          <button id="prev-web-reload" class="btn btn-sm">${icon("refresh")} ${escapeHtml(t("reloadWeb"))}</button>
          <a class="btn btn-sm" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${icon("externalLink")} ${escapeHtml(t("openExternalWeb"))}</a>
        </div>
        <span class="web-url-chip" title="${escapeHtml(url)}">${escapeHtml(url)}</span>
      `;
      document.getElementById("prev-web-reload").onclick = () => {
        const frame = document.getElementById("preview-web-frame");
        if (frame) frame.src = url;
      };
    }

    if (item.item_type !== "pdf" && item.item_type !== "pptx" && item.item_type !== "video" && item.item_type !== "web") {
      previewControls.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.title)}</span>`;
    }
  }

  // ---- Push to Live ----
  async function pushPreviewToLive() {
    const item = getPreviewItem();
    if (!item) return;
    liveState = await api("/api/live/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item_id: item.id, page: previewPage }),
    });
    renderSegments();
    renderLiveMonitor(true);
  }

  btnGoLive.addEventListener("click", pushPreviewToLive);

  btnNextLive.addEventListener("click", async () => {
    const idx = items.findIndex((i) => i.id === previewItemId);
    if (idx >= 0 && idx < items.length - 1) {
      selectPreview(items[idx + 1].id);
      await pushPreviewToLive();
    }
  });

  // ---- Live Monitor ----
  function renderLiveMonitor(forceVisual = false) {
    // Update mode buttons
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      const m = btn.dataset.mode;
      btn.className = "btn btn-sm mode-btn";
      if (liveState.mode === m) {
        btn.classList.add(`active-${m}`);
      }
    });

    const item = liveState.live_item;
    liveItemName.textContent = item ? item.title : t("modeStandby");

    const sig = `${liveState.mode}|${item ? item.id + ":" + (item.content_text || "") : "none"}|${liveState.live_page}|${liveState.standby_title}|${liveState.standby_subtitle}`;
    if (forceVisual || sig !== lastLiveRenderKey) {
      lastLiveRenderKey = sig;
      renderLiveViewportVisual();
    }
    renderLiveControlsBar();
  }

  function renderLiveViewportVisual() {
    liveViewport.dataset.imgToken = String(Number(liveViewport.dataset.imgToken || "0") + 1);
    const mode = liveState.mode;
    const item = liveState.live_item;

    if (mode === "blackout") {
      liveViewport.innerHTML = `<div class="mode-overlay blackout"><div style="display:flex;align-items:center;gap:8px;">${icon("eyeOff")} <span>${escapeHtml(t("blackoutActive"))}</span></div></div>`;
      return;
    }

    if (mode === "standby" || !item) {
      liveViewport.innerHTML = `
        <div class="mode-overlay standby">
          <div style="font-size:18px;font-weight:700;margin-bottom:6px;font-family:var(--font-display);color:var(--cyan);">${escapeHtml(liveState.standby_title)}</div>
          <div style="font-size:12px;color:var(--sand);">${escapeHtml(liveState.standby_subtitle)}</div>
        </div>
      `;
      return;
    }

    const freezeBadge = mode === "freeze" ? `<div class="freeze-pill">${icon("snowflake")} ${t("modeFreeze")}</div>` : "";
    if (item.item_type === "image") {
      swapViewportImage(liveViewport, `/media/item/${item.id}`, "", freezeBadge);
      return;
    }
    if (item.item_type === "pdf" || item.item_type === "pptx") {
      swapViewportImage(liveViewport, `/media/item/${item.id}?page=${liveState.live_page}`, "", freezeBadge);
      if (liveState.live_page < item.page_count) {
        new Image().src = `/media/item/${item.id}?page=${liveState.live_page + 1}`;
      }
      return;
    }

    let inner = "";
    if (item.item_type === "text") {
      const cfg = parseSlide(item);
      inner = `
        <div class="text-slide-view align-${cfg.align || "center"} scale-${cfg.font_scale || "lg"}"
             style="background:${escapeHtml(cfg.bg_color || "#090D18")};color:${escapeHtml(cfg.text_color || "#F1F3FF")};">
          ${cfg.heading ? `<div class="text-slide-heading">${escapeHtml(cfg.heading)}</div>` : ""}
          ${cfg.body ? `<div class="text-slide-body">${escapeHtml(cfg.body)}</div>` : ""}
        </div>
      `;
    } else if (item.item_type === "video") {
      inner = `<video src="/media/item/${item.id}" muted preload="metadata" style="width:100%;height:100%;"></video>`;
    } else if (item.item_type === "web") {
      const cfg = parseWeb(item);
      inner = `<iframe id="live-web-frame" class="web-iframe" src="${escapeHtml(cfg.url || "")}" allow="autoplay; fullscreen; picture-in-picture" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
    }

    liveViewport.dataset.imgToken = String(Number(liveViewport.dataset.imgToken || "0") + 1);
    liveViewport.innerHTML = inner + freezeBadge;
  }

  function renderLiveControlsBar() {
    const item = liveState.live_item;
    if (!item || liveState.mode === "standby" || liveState.mode === "blackout") {
      liveControls.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">${escapeHtml(
        liveState.mode === "blackout" ? t("blackoutActive") : t("standbyActive")
      )}</span>`;
      return;
    }

    if (item.item_type === "pdf" || item.item_type === "pptx") {
      liveControls.innerHTML = `
        <div class="control-group">
          <button id="live-prev-p" class="btn btn-sm" ${liveState.live_page <= 1 ? "disabled" : ""}>${icon("prev")} ${t("prevItem")}</button>
          <span style="font-size:12px;color:var(--text-muted);">${t("page")} ${liveState.live_page} ${t("of")} ${item.page_count}</span>
          <button id="live-next-p" class="btn btn-sm" ${liveState.live_page >= item.page_count ? "disabled" : ""}>${t("nextItem")} ${icon("next")}</button>
        </div>
      `;
      document.getElementById("live-prev-p").onclick = () => changeLivePage(liveState.live_page - 1);
      document.getElementById("live-next-p").onclick = () => changeLivePage(liveState.live_page + 1);
      return;
    }

    if (item.item_type === "video") {
      const vs = liveState.video_status || {};
      const dur = vs.duration || 0;
      const cur = vs.current_time || 0;
      liveControls.innerHTML = `
        <div class="control-group" style="width:100%;">
          <button id="vid-play-btn" class="btn btn-primary btn-sm">${vs.playing ? icon("pause") + " " + t("pause") : icon("play") + " " + t("play")}</button>
          <button id="vid-restart-btn" class="btn btn-sm">${icon("restart")} ${t("restart")}</button>
          <button id="vid-mute-btn" class="btn btn-sm">${vs.muted ? icon("mute") + " " + t("unmute") : icon("unmute") + " " + t("mute")}</button>
          <input id="vid-seek-bar" class="video-seek" type="range" min="0" max="${dur > 0 ? dur : 100}" step="0.2" value="${cur}" />
          <span style="font-size:11px;color:var(--text-muted);min-width:74px;text-align:center;">${formatTime(cur)} / ${formatTime(dur)}</span>
        </div>
      `;
      document.getElementById("vid-play-btn").onclick = () => sendVideoCmd(vs.playing ? "pause" : "play");
      document.getElementById("vid-restart-btn").onclick = () => sendVideoCmd("restart");
      document.getElementById("vid-mute-btn").onclick = () => sendVideoCmd(vs.muted ? "unmute" : "mute");
      const seekBar = document.getElementById("vid-seek-bar");
      seekBar.onchange = () => sendVideoCmd("seek", Number(seekBar.value));
      return;
    }

    if (item.item_type === "web") {
      const cfg = parseWeb(item);
      const url = cfg.url || "";
      liveControls.innerHTML = `
        <div class="control-group">
          <button id="live-web-reload" class="btn btn-sm">${icon("refresh")} ${escapeHtml(t("reloadWeb"))}</button>
        </div>
        <span class="web-url-chip" title="${escapeHtml(url)}">${escapeHtml(url)}</span>
      `;
      document.getElementById("live-web-reload").onclick = () => {
        const frame = document.getElementById("live-web-frame");
        if (frame) frame.src = url;
      };
      return;
    }

    liveControls.innerHTML = `<span style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.title)}</span>`;
  }

  async function changeLivePage(page) {
    liveState = await api("/api/live/page", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page }),
    });
    renderLiveMonitor(true);
  }

  async function sendVideoCmd(action, time = 0) {
    await api("/api/live/video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, time }),
    });
  }

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      liveState = await api("/api/live/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: btn.dataset.mode }),
      });
      renderSegments();
      renderLiveMonitor(true);
    });
  });

  // ---- Speaker Notes ----
  document.getElementById("btn-save-notes").addEventListener("click", async () => {
    const item = getPreviewItem();
    if (!item) return;
    const updated = await api(`/api/items/${item.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: notesInput.value }),
    });
    const idx = items.findIndex((i) => i.id === updated.id);
    if (idx >= 0) items[idx] = updated;
    notesStatus.innerHTML = `${icon("check")} ${escapeHtml(t("saved"))}`;
    setTimeout(() => (notesStatus.textContent = ""), 2000);
  });

  // ---- Uploads ----
  function showToast(msg, isError = false) {
    uploadToast.textContent = msg;
    uploadToast.style.color = isError ? "var(--danger)" : "var(--preview-accent)";
    uploadToast.style.background = isError ? "var(--live-bg)" : "var(--preview-bg)";
    uploadToast.classList.add("show");
    setTimeout(() => uploadToast.classList.remove("show"), 3200);
  }

  async function uploadFiles(fileList) {
    if (!activePresId || !fileList || fileList.length === 0) return;
    const formData = new FormData();
    for (const f of fileList) {
      formData.append("files", f);
    }
    showToast(t("uploading"));
    try {
      const res = await fetch(`/api/presentations/${activePresId}/items/upload`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t("uploadFail"));
      await loadPresentations(activePresId);
      if (data.items && data.items.length > 0) {
        selectPreview(data.items[data.items.length - 1].id);
      }
      showToast(t("uploadDone"));
    } catch (err) {
      showToast(err.message || t("uploadFail"), true);
    }
  }

  document.getElementById("btn-add-files").addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    uploadFiles(fileInput.files);
    fileInput.value = "";
  });

  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) {
      uploadFiles(e.dataTransfer.files);
    }
  });

  // ---- Modals ----
  function openModal(id) {
    document.getElementById(id).classList.add("open");
  }
  function closeModal(id) {
    document.getElementById(id).classList.remove("open");
  }
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  function showConfirm(message) {
    return new Promise((resolve) => {
      const msgEl = document.getElementById("confirm-message");
      const okBtn = document.getElementById("btn-confirm-ok");
      const cancelBtn = document.getElementById("btn-confirm-cancel");
      msgEl.textContent = message;
      openModal("modal-confirm");

      const cleanup = (result) => {
        closeModal("modal-confirm");
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        resolve(result);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);
      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
    });
  }

  // Presentation CRUD
  presSelect.addEventListener("change", () => {
    activePresId = Number(presSelect.value);
    previewItemId = null;
    loadItems();
  });

  document.getElementById("btn-new-pres").addEventListener("click", () => {
    editingPresId = null;
    document.getElementById("pres-title-input").value = "";
    document.getElementById("pres-desc-input").value = "";
    openModal("modal-pres");
  });

  document.getElementById("btn-edit-pres").addEventListener("click", () => {
    const p = presentations.find((x) => x.id === activePresId);
    if (!p) return;
    editingPresId = p.id;
    document.getElementById("pres-title-input").value = p.title;
    document.getElementById("pres-desc-input").value = p.description || "";
    openModal("modal-pres");
  });

  document.getElementById("btn-save-pres").addEventListener("click", async () => {
    const title = document.getElementById("pres-title-input").value.trim();
    const description = document.getElementById("pres-desc-input").value.trim();
    if (!title) return;
    if (editingPresId) {
      await api(`/api/presentations/${editingPresId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description }),
      });
      await loadPresentations(editingPresId);
    } else {
      const created = await api("/api/presentations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description }),
      });
      previewItemId = null;
      await loadPresentations(created.id);
    }
    closeModal("modal-pres");
  });

  document.getElementById("btn-del-pres").addEventListener("click", async () => {
    if (!activePresId || !(await showConfirm(t("confirmDeletePres")))) return;
    await api(`/api/presentations/${activePresId}`, { method: "DELETE" });
    previewItemId = null;
    activePresId = null;
    await loadPresentations();
  });

  // Text Slide Modal
  function openSlideModal(item = null) {
    editingSlideId = item ? item.id : null;
    const cfg = item ? parseSlide(item) : {};
    document.getElementById("slide-title-input").value = item ? item.title : "";
    document.getElementById("slide-heading-input").value = cfg.heading || "";
    document.getElementById("slide-body-input").value = cfg.body || "";
    document.getElementById("slide-bg-input").value = cfg.bg_color || "#090D18";
    document.getElementById("slide-color-input").value = cfg.text_color || "#F1F3FF";
    document.getElementById("slide-align-input").value = cfg.align || "center";
    document.getElementById("slide-scale-input").value = cfg.font_scale || "lg";
    openModal("modal-slide");
  }

  document.getElementById("btn-add-text").addEventListener("click", () => openSlideModal(null));

  document.getElementById("btn-save-slide").addEventListener("click", async () => {
    if (!activePresId) return;
    const payload = {
      title: document.getElementById("slide-title-input").value.trim() || document.getElementById("slide-heading-input").value.trim() || "Slide",
      heading: document.getElementById("slide-heading-input").value,
      body: document.getElementById("slide-body-input").value,
      bg_color: document.getElementById("slide-bg-input").value,
      text_color: document.getElementById("slide-color-input").value,
      align: document.getElementById("slide-align-input").value,
      font_scale: document.getElementById("slide-scale-input").value,
    };
    let saved;
    if (editingSlideId) {
      saved = await api(`/api/items/${editingSlideId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } else {
      saved = await api(`/api/presentations/${activePresId}/items/text`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    await loadPresentations(activePresId);
    selectPreview(saved.id);
    closeModal("modal-slide");
  });

  // Web Link Modal
  function openWebModal(item = null) {
    editingWebId = item ? item.id : null;
    const cfg = item ? parseWeb(item) : {};
    document.getElementById("web-title-input").value = item ? item.title : "";
    document.getElementById("web-url-input").value = cfg.url || "";
    document.getElementById("web-modal-err").textContent = "";
    openModal("modal-web");
  }

  document.getElementById("btn-add-web").addEventListener("click", () => openWebModal(null));

  document.getElementById("btn-save-web").addEventListener("click", async () => {
    if (!activePresId) return;
    const title = document.getElementById("web-title-input").value.trim();
    const url = document.getElementById("web-url-input").value.trim();
    const errEl = document.getElementById("web-modal-err");
    errEl.textContent = "";
    try {
      let saved;
      if (editingWebId) {
        saved = await api(`/api/items/${editingWebId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: title || undefined, url }),
        });
      } else {
        saved = await api(`/api/presentations/${activePresId}/items/web`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, url }),
        });
      }
      await loadPresentations(activePresId);
      selectPreview(saved.id);
      closeModal("modal-web");
    } catch (err) {
      errEl.textContent = t("invalidUrl");
    }
  });

  // Settings Modal
  document.getElementById("btn-settings").addEventListener("click", () => {
    document.getElementById("set-transition").value = settings.transition || "fade";
    document.getElementById("set-fit").value = settings.aspect_fit || "contain";
    document.getElementById("set-standby-title").value = settings.standby_title || "";
    document.getElementById("set-standby-subtitle").value = settings.standby_subtitle || "";
    openModal("modal-settings");
  });

  document.getElementById("btn-save-settings").addEventListener("click", async () => {
    settings = await api("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transition: document.getElementById("set-transition").value,
        aspect_fit: document.getElementById("set-fit").value,
        standby_title: document.getElementById("set-standby-title").value,
        standby_subtitle: document.getElementById("set-standby-subtitle").value,
      }),
    });
    closeModal("modal-settings");
  });

  // Language Toggle
  document.getElementById("btn-lang").addEventListener("click", async () => {
    const next = lang === "ar" ? "en" : "ar";
    settings = await api("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: next }),
    });
    applyLanguage(next);
  });

  // Displays Popover
  async function refreshDisplaysPopover() {
    const info = await api("/api/displays");
    if (!info.has_desktop_windows) {
      displaysPopover.innerHTML = `
        <div style="font-size:12px;color:var(--text-muted);line-height:1.5;">${escapeHtml(t("noDesktopNote"))}</div>
        <button id="pop-open-tab" class="btn btn-primary btn-sm">${escapeHtml(t("openOutputTab"))}</button>
      `;
      document.getElementById("pop-open-tab").onclick = () => {
        window.open("/output", "StageDeckOutput", "width=1280,height=720");
      };
      return;
    }

    const screens = info.screens || [];
    const rows = screens
      .map(
        (s) => `
      <div class="screen-row">
        <div>
          <strong>${escapeHtml(t("screen"))} ${s.index + 1}</strong>
          <div style="font-size:11px;color:var(--text-muted);">${s.width}×${s.height} (${s.is_primary ? t("primary") : t("external")})</div>
        </div>
        <div class="control-group">
          <button class="btn btn-sm" data-move="${s.index}" data-fs="0">${t("sendToScreen")}</button>
          <button class="btn btn-primary btn-sm" data-move="${s.index}" data-fs="1">${icon("fullscreen")}</button>
        </div>
      </div>
    `
      )
      .join("");

    const extendBlock =
      screens.length <= 1
        ? `
      <div style="font-size:11.5px;color:var(--sand);line-height:1.6;padding:6px 8px;border-radius:8px;background:rgba(53,198,208,0.12);border:1px solid rgba(53,198,208,0.28);">
        ${escapeHtml(t("singleScreenHint"))}
      </div>
      <button id="pop-extend" class="btn btn-primary btn-sm">${escapeHtml(t("extendDisplays"))}</button>
    `
        : "";

    displaysPopover.innerHTML = `
      ${rows}
      ${extendBlock}
      <div class="control-group" style="justify-content:space-between;padding-top:4px;">
        <button id="pop-toggle-fs" class="btn btn-sm">${escapeHtml(t("toggleFullscreen"))}</button>
        <button id="pop-toggle-vis" class="btn btn-sm">${escapeHtml(info.is_output_visible ? t("hideOutput") : t("showOutput"))}</button>
      </div>
    `;

    const extendBtn = document.getElementById("pop-extend");
    if (extendBtn) {
      extendBtn.onclick = async () => {
        extendBtn.disabled = true;
        await api("/api/displays/extend", { method: "POST" });
        await refreshDisplaysPopover();
      };
    }

    displaysPopover.querySelectorAll("[data-move]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api("/api/displays/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            screen_index: Number(btn.dataset.move),
            fullscreen: btn.dataset.fs === "1",
          }),
        });
        await refreshDisplaysPopover();
      });
    });

    document.getElementById("pop-toggle-fs").onclick = async () => {
      await api("/api/displays/fullscreen", { method: "POST" });
      await refreshDisplaysPopover();
    };
    document.getElementById("pop-toggle-vis").onclick = async () => {
      await api("/api/displays/visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visible: !info.is_output_visible }),
      });
      await refreshDisplaysPopover();
    };
  }

  document.getElementById("btn-displays").addEventListener("click", async (e) => {
    e.stopPropagation();
    const isOpen = displaysPopover.classList.toggle("open");
    if (isOpen) await refreshDisplaysPopover();
  });

  document.addEventListener("click", (e) => {
    if (!displaysPopover.contains(e.target) && e.target.id !== "btn-displays") {
      displaysPopover.classList.remove("open");
    }
  });

  // Keyboard shortcuts (only when not typing in an input/textarea/select)
  document.addEventListener("keydown", async (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === "Enter") {
      e.preventDefault();
      await pushPreviewToLive();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (navTarget === "live") {
        const curId = liveState.live_item?.id;
        const idx = items.findIndex((i) => i.id === curId);
        const nextItem = idx >= 0 && idx < items.length - 1 ? items[idx + 1] : (!curId && items.length ? items[0] : null);
        if (nextItem) {
          liveState = await api("/api/live/push", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item_id: nextItem.id, page: 1 }),
          });
          renderSegments();
          renderLiveMonitor(true);
        }
      } else {
        const idx = items.findIndex((i) => i.id === previewItemId);
        if (idx < items.length - 1) selectPreview(items[idx + 1].id);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (navTarget === "live") {
        const curId = liveState.live_item?.id;
        const idx = items.findIndex((i) => i.id === curId);
        if (idx > 0) {
          liveState = await api("/api/live/push", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item_id: items[idx - 1].id, page: 1 }),
          });
          renderSegments();
          renderLiveMonitor(true);
        }
      } else {
        const idx = items.findIndex((i) => i.id === previewItemId);
        if (idx > 0) selectPreview(items[idx - 1].id);
      }
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "PageDown" || e.key === "PageUp") {
      const delta =
        e.key === "PageDown"
          ? 1
          : e.key === "PageUp"
          ? -1
          : e.key === "ArrowRight"
          ? lang === "ar" ? -1 : 1
          : lang === "ar" ? 1 : -1;

      if (navTarget === "live") {
        const item = liveState.live_item;
        if (item && (item.item_type === "pdf" || item.item_type === "pptx")) {
          e.preventDefault();
          const curP = liveState.live_page || 1;
          const nextP = Math.max(1, Math.min(item.page_count, curP + delta));
          if (nextP !== curP) await changeLivePage(nextP);
        }
      } else {
        const item = getPreviewItem();
        if (item && (item.item_type === "pdf" || item.item_type === "pptx")) {
          e.preventDefault();
          const nextP = Math.max(1, Math.min(item.page_count, previewPage + delta));
          if (nextP !== previewPage) {
            previewPage = nextP;
            renderPreview();
          }
        }
      }
    } else if (e.key.toLowerCase() === "b") {
      const nextMode = liveState.mode === "blackout" ? "live" : "blackout";
      liveState = await api("/api/live/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      renderLiveMonitor(true);
    } else if (e.key.toLowerCase() === "f") {
      const nextMode = liveState.mode === "freeze" ? "live" : "freeze";
      liveState = await api("/api/live/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      renderLiveMonitor(true);
    } else if (e.key.toLowerCase() === "s") {
      const nextMode = liveState.mode === "standby" ? "live" : "standby";
      liveState = await api("/api/live/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      renderLiveMonitor(true);
    }
  });

  // Live SSE sync
  function connectSSE() {
    const es = new EventSource("/api/stream");
    es.addEventListener("state", (e) => {
      try {
        liveState = JSON.parse(e.data);
        renderSegments();
        renderLiveMonitor(false);
      } catch {}
    });
    es.addEventListener("video_status", (e) => {
      try {
        liveState = JSON.parse(e.data);
        renderLiveControlsBar();
      } catch {}
    });
    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 1500);
    };
  }

  // Boot
  async function init() {
    settings = await api("/api/settings");
    liveState = await api("/api/live/state");
    await loadPresentations();
    applyLanguage(settings.language || "ar");
    connectSSE();
  }

  init();
})();
