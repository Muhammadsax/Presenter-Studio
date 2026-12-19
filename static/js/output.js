(() => {
  const layerA = document.getElementById("layer-a");
  const layerB = document.getElementById("layer-b");
  let activeLayer = layerA;
  let standbyLayer = layerB;

  let currentState = null;
  let lastRenderSignature = "";
  let lastHandledVideoSeq = 0;
  let renderToken = 0;
  let activeVideoEl = null;
  let activeVideoItemId = null;
  let statusTimer = null;
  let cursorTimer = null;

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function parseTextSlide(item) {
    try {
      return JSON.parse(item.content_text || "{}");
    } catch {
      return { heading: item.title || "", body: item.content_text || "" };
    }
  }

  function buildSlideElement(state) {
    const mode = state.mode;
    const fitClass = state.aspect_fit === "cover" ? "fit-cover" : "";

    if (mode === "blackout") {
      const div = document.createElement("div");
      div.className = "blackout-screen";
      return { node: div, fitClass };
    }

    if (mode === "standby" || !state.live_item) {
      const div = document.createElement("div");
      div.className = "standby-screen";
      div.innerHTML = `<h1>${escapeHtml(state.standby_title)}</h1><p>${escapeHtml(state.standby_subtitle)}</p>`;
      return { node: div, fitClass };
    }

    const item = state.live_item;
    if (item.item_type === "image") {
      const img = document.createElement("img");
      img.src = `/media/item/${item.id}`;
      img.alt = item.title || "";
      return { node: img, fitClass };
    }

    if (item.item_type === "pdf" || item.item_type === "pptx") {
      const p = state.live_page || 1;
      const img = document.createElement("img");
      img.src = `/media/item/${item.id}?page=${p}`;
      img.alt = `${item.title || ""} - ${p}`;
      if (p < (item.page_count || 1)) {
        new Image().src = `/media/item/${item.id}?page=${p + 1}`;
      }
      return { node: img, fitClass };
    }

    if (item.item_type === "text") {
      const cfg = parseTextSlide(item);
      const div = document.createElement("div");
      const align = cfg.align || "center";
      const scale = cfg.font_scale || "lg";
      div.className = `text-slide-view align-${align} scale-${scale}`;
      div.style.background = cfg.bg_color || "#123747";
      div.style.color = cfg.text_color || "#FFF7EE";
      div.innerHTML = `
        ${cfg.heading ? `<div class="text-slide-heading">${escapeHtml(cfg.heading)}</div>` : ""}
        ${cfg.body ? `<div class="text-slide-body">${escapeHtml(cfg.body)}</div>` : ""}
      `;
      return { node: div, fitClass };
    }

    if (item.item_type === "web") {
      let url = "";
      try {
        url = JSON.parse(item.content_text || "{}").url || "";
      } catch {
        url = (item.content_text || "").trim();
      }
      const iframe = document.createElement("iframe");
      iframe.className = "web-iframe";
      iframe.src = url;
      iframe.allow = "autoplay; fullscreen; picture-in-picture";
      iframe.referrerPolicy = "no-referrer-when-downgrade";
      return { node: iframe, fitClass };
    }

    if (item.item_type === "video") {
      const video = document.createElement("video");
      video.src = `/media/item/${item.id}`;
      video.playsInline = true;
      video.preload = "auto";
      video.controls = false;
      bindVideoListeners(video);
      activeVideoEl = video;
      activeVideoItemId = item.id;
      return { node: video, fitClass };
    }

    const fallback = document.createElement("div");
    fallback.className = "blackout-screen";
    return { node: fallback, fitClass };
  }

  function postVideoStatus() {
    if (!activeVideoEl) return;
    fetch("/api/live/video_status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        playing: !activeVideoEl.paused && !activeVideoEl.ended,
        current_time: activeVideoEl.currentTime || 0,
        duration: Number.isFinite(activeVideoEl.duration) ? activeVideoEl.duration : 0,
        muted: activeVideoEl.muted,
      }),
    }).catch(() => {});
  }

  function bindVideoListeners(video) {
    video.addEventListener("loadedmetadata", postVideoStatus);
    video.addEventListener("play", postVideoStatus);
    video.addEventListener("pause", postVideoStatus);
    video.addEventListener("ended", postVideoStatus);
    video.addEventListener("volumechange", postVideoStatus);
    video.addEventListener("seeked", postVideoStatus);
  }

  function executeVideoCommand(cmd) {
    if (!cmd || cmd.seq <= lastHandledVideoSeq) return;
    lastHandledVideoSeq = cmd.seq;
    if (!activeVideoEl) return;

    if (cmd.action === "play") {
      activeVideoEl.play().catch(() => {});
    } else if (cmd.action === "pause") {
      activeVideoEl.pause();
    } else if (cmd.action === "restart") {
      activeVideoEl.currentTime = 0;
      activeVideoEl.play().catch(() => {});
    } else if (cmd.action === "seek") {
      activeVideoEl.currentTime = Number(cmd.time || 0);
    } else if (cmd.action === "mute") {
      activeVideoEl.muted = true;
    } else if (cmd.action === "unmute") {
      activeVideoEl.muted = false;
    }
  }

  function renderState(state) {
    currentState = state;

    if (state.mode === "freeze") {
      if (activeVideoEl && !activeVideoEl.paused) {
        activeVideoEl.pause();
      }
      return;
    }

    const item = state.live_item;
    const itemKey = item
      ? `${item.id}:${item.item_type}:${item.content_text || ""}`
      : "none";
    const sig = `${state.mode}|${itemKey}|${state.live_page}|${state.aspect_fit}|${state.standby_title}|${state.standby_subtitle}`;

    if (sig === lastRenderSignature) {
      executeVideoCommand(state.video_command);
      return;
    }

    // If switching away from video, pause and clear video reference
    const stayingOnSameVideo =
      state.mode === "live" &&
      item &&
      item.item_type === "video" &&
      activeVideoItemId === item.id &&
      activeVideoEl;

    if (stayingOnSameVideo) {
      activeLayer.classList.toggle("fit-cover", state.aspect_fit === "cover");
      lastRenderSignature = sig;
      executeVideoCommand(state.video_command);
      return;
    }

    if (activeVideoEl) {
      activeVideoEl.pause();
      activeVideoEl = null;
      activeVideoItemId = null;
    }

    lastRenderSignature = sig;
    const token = ++renderToken;
    const { node, fitClass } = buildSlideElement(state);
    const useFade = state.transition !== "cut";

    standbyLayer.innerHTML = "";
    standbyLayer.className = `stage-layer ${fitClass} ${useFade ? "fade-transition" : ""}`;
    standbyLayer.style.zIndex = "3";
    activeLayer.style.zIndex = "1";
    activeLayer.classList.toggle("fade-transition", useFade);

    standbyLayer.appendChild(node);

    const commitSwap = () => {
      if (token !== renderToken) return;
      requestAnimationFrame(() => {
        if (token !== renderToken) return;
        const prev = activeLayer;
        standbyLayer.classList.add("visible");
        activeLayer = standbyLayer;
        standbyLayer = prev;
        if (useFade) {
          setTimeout(() => {
            if (prev !== activeLayer) {
              prev.classList.remove("visible");
              prev.style.zIndex = "";
            }
          }, 200);
        } else {
          prev.classList.remove("visible");
          prev.style.zIndex = "";
        }
        executeVideoCommand(state.video_command);
      });
    };

    if (node.tagName === "IMG") {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        commitSwap();
      };
      const safetyTimer = setTimeout(finish, 4000);
      const onReady = () => {
        clearTimeout(safetyTimer);
        if (typeof node.decode === "function") {
          node.decode().catch(() => {}).finally(finish);
        } else {
          finish();
        }
      };
      if (node.complete) {
        onReady();
      } else {
        node.addEventListener("load", onReady, { once: true });
        node.addEventListener("error", () => {
          clearTimeout(safetyTimer);
          finish();
        }, { once: true });
      }
    } else {
      commitSwap();
    }
  }

  function startStream() {
    const es = new EventSource("/api/stream");
    es.addEventListener("state", (e) => {
      try {
        renderState(JSON.parse(e.data));
      } catch {}
    });
    es.addEventListener("video", (e) => {
      try {
        const data = JSON.parse(e.data);
        currentState = data;
        if (data.mode !== "freeze") {
          executeVideoCommand(data.video_command);
        }
      } catch {}
    });
    es.onerror = () => {
      es.close();
      setTimeout(startStream, 1500);
    };
  }

  // Periodic video progress sync while playing
  statusTimer = setInterval(() => {
    if (activeVideoEl && !activeVideoEl.paused) {
      postVideoStatus();
    }
  }, 450);

  // Auto-hide cursor on idle
  function wakeCursor() {
    document.body.classList.remove("hide-cursor");
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => {
      document.body.classList.add("hide-cursor");
    }, 2000);
  }
  document.addEventListener("mousemove", wakeCursor);
  wakeCursor();

  // Double-click toggles fullscreen on Output window
  document.addEventListener("dblclick", () => {
    fetch("/api/displays/fullscreen", { method: "POST" }).catch(() => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
  });

  fetch("/api/live/state")
    .then((r) => r.json())
    .then(renderState)
    .catch(() => {});
  startStream();
})();
