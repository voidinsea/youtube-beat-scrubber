// content.js — runs IN the YouTube page

(() => {
  // Kill any previous instance (YouTube SPA re-navigation)
  if (window.__bsCleanup) window.__bsCleanup();

  // ---- State ----
  let audioCtx = null;
  let analyser = null;
  let stream = null;
  let running = false;
  let loopGen = 0; // generation counter — old loops check this and die
  let smoothedVolume = 0;
  let lastJumpTime = 0;

  // ---- Settings ----
  let S = {
    speedMin: 0.5,
    speedMax: 4.0,
    jumpIntervalSlow: 600,
    jumpIntervalFast: 50,
    jumpDistMin: 1,
    jumpDistMax: 15,
    volumeFloor: 0.04,
    smoothing: 0.15,
    speedEnabled: true,
    jumpEnabled: true,
    forwardBias: 0.65,
  };

  // ---- UI overlays ----
  // Remove any leftover overlays from previous injection
  document.querySelectorAll("[data-bs-overlay]").forEach(el => el.remove());

  const hud = document.createElement("div");
  hud.setAttribute("data-bs-overlay", "hud");
  hud.style.cssText = `
    position:fixed; bottom:80px; right:16px; z-index:999999;
    pointer-events:none; font-family:'SF Mono',Menlo,Consolas,monospace;
    font-size:13px; font-weight:700; color:#fff;
    background:rgba(0,0,0,0.65); backdrop-filter:blur(8px);
    padding:8px 14px; border-radius:8px;
    border:1px solid rgba(255,61,106,0.3);
    display:flex; gap:14px; align-items:center;
    opacity:0; transition:opacity 0.3s;
  `;
  document.documentElement.appendChild(hud);

  let hudTimer;
  function showHud(parts) {
    hud.innerHTML = parts.filter(Boolean).join("");
    hud.style.opacity = "1";
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => { hud.style.opacity = "0"; }, 1000);
  }

  const flashEl = document.createElement("div");
  flashEl.setAttribute("data-bs-overlay", "flash");
  flashEl.style.cssText = `
    position:fixed; inset:0; z-index:999998;
    pointer-events:none; opacity:0; transition:opacity 0.05s ease-out;
  `;
  document.documentElement.appendChild(flashEl);

  function doFlash(fwd) {
    flashEl.style.background = fwd
      ? "radial-gradient(ellipse at center, rgba(61,255,143,0.12) 0%, transparent 65%)"
      : "radial-gradient(ellipse at center, rgba(255,61,106,0.15) 0%, transparent 65%)";
    flashEl.style.opacity = "1";
    setTimeout(() => { flashEl.style.opacity = "0"; }, 90);
  }

  function getVideo() { return document.querySelector("video"); }

  // ---- Message handler ----
  function onMessage(msg, sender, sendResponse) {
    if (msg.type === "START_AUDIO") {
      startAudio(msg.streamId);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "STOP_AUDIO") {
      stopAudio();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "SETTINGS_UPDATE" && msg.settings) {
      Object.assign(S, msg.settings);
      console.log("[BS] Settings updated:", S.jumpEnabled, S.speedEnabled);
      return false;
    }
    if (msg.type === "GET_LEVEL") {
      sendResponse({ volume: smoothedVolume, running });
      return false;
    }
  }
  chrome.runtime.onMessage.addListener(onMessage);

  // ---- Start capture ----
  async function startAudio(streamId) {
    // Stop any existing capture first
    if (running) stopAudio();

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: streamId,
          },
        },
      });

      audioCtx = new AudioContext();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.5;

      const src = audioCtx.createMediaStreamSource(stream);
      src.connect(analyser);

      running = true;
      smoothedVolume = 0;
      lastJumpTime = 0;

      // Start loop with new generation
      const gen = ++loopGen;
      requestAnimationFrame((t) => loop(t, gen));
      console.log("[BS] Audio capture started ✓ (gen " + gen + ")");
    } catch (err) {
      console.error("[BS] Audio capture failed:", err);
    }
  }

  // ---- Stop ----
  function stopAudio() {
    running = false;
    loopGen++; // kill any running loop
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    analyser = null;
    const v = getVideo();
    if (v) try { v.playbackRate = 1; } catch (e) {}
    hud.style.opacity = "0";
    console.log("[BS] Stopped");
  }

  // ---- Main loop ----
  function loop(t, gen) {
    // Die if generation changed (stopAudio or new startAudio was called)
    if (gen !== loopGen || !running || !analyser) return;
    requestAnimationFrame((t2) => loop(t2, gen));

    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(buf);

    // RMS volume 0–1
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i] / 255;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);

    smoothedVolume += (rms - smoothedVolume) * S.smoothing;
    const vol = smoothedVolume;

    const norm = Math.max(0, Math.min(1,
      (vol - S.volumeFloor) / (1 - S.volumeFloor)
    ));

    const video = getVideo();
    if (!video) return;

    // ---- Speed (only if enabled) ----
    if (S.speedEnabled) {
      const speed = S.speedMin + norm * (S.speedMax - S.speedMin);
      const clamped = Math.max(0.0625, Math.min(16, speed));
      try { video.playbackRate = clamped; } catch (e) {}
    } else {
      // Reset to normal speed when disabled
      try { video.playbackRate = 1; } catch (e) {}
    }

    // ---- Jumps (only if enabled) ----
    if (S.jumpEnabled && norm > 0) {
      const interval = S.jumpIntervalSlow
        - norm * (S.jumpIntervalSlow - S.jumpIntervalFast);
      const elapsed = t - lastJumpTime;

      if (elapsed >= interval) {
        lastJumpTime = t;

        const dist = S.jumpDistMin + norm * (S.jumpDistMax - S.jumpDistMin);
        const dir = Math.random() < S.forwardBias ? 1 : -1;
        const jump = dist * dir;
        const dur = video.duration || Infinity;
        video.currentTime = Math.max(0, Math.min(dur - 0.5, video.currentTime + jump));

        doFlash(dir > 0);
        const sign = jump >= 0 ? "+" : "";
        showHud([
          S.speedEnabled ? `<span style="color:#3dff8f">${video.playbackRate.toFixed(1)}×</span>` : null,
          `<span style="color:#ff3d6a">${sign}${Math.abs(jump).toFixed(1)}s</span>`,
        ]);
      }
    }
  }

  // ---- Z-key rapid flash (works independently of audio capture) ----
  let zHeld = false;
  let zTimeout = null;

  function zFlashLoop() {
    if (!zHeld) return;
    const video = getVideo();
    if (!video) return;

    const dist = 1 + Math.random() * 14;
    const dir = Math.random() < 0.65 ? 1 : -1;
    const jump = dist * dir;
    const dur = video.duration || Infinity;
    video.currentTime = Math.max(0, Math.min(dur - 0.5, video.currentTime + jump));

    doFlash(dir > 0);
    const sign = jump >= 0 ? "+" : "";
    showHud([
      `<span style="color:#ffd43d">⚡ Z</span>`,
      `<span style="color:#ff3d6a">${sign}${Math.abs(jump).toFixed(1)}s</span>`,
    ]);

    zTimeout = setTimeout(zFlashLoop, 1 + Math.random() * 79);
  }

  function onKeyDown(e) {
    if (e.key === "z" && !e.repeat && !zHeld) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
      zHeld = true;
      zFlashLoop();
    }
  }
  function onKeyUp(e) {
    if (e.key === "z" && zHeld) {
      zHeld = false;
      clearTimeout(zTimeout);
      zTimeout = null;
    }
  }

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  // ---- Global cleanup function (called if script is re-injected) ----
  window.__bsCleanup = () => {
    stopAudio();
    zHeld = false;
    clearTimeout(zTimeout);
    chrome.runtime.onMessage.removeListener(onMessage);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    document.querySelectorAll("[data-bs-overlay]").forEach(el => el.remove());
    console.log("[BS] Cleaned up previous instance");
  };

  window.addEventListener("beforeunload", () => {
    if (running) stopAudio();
  });
})();
