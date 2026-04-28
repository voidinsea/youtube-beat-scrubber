// popup.js
const $ = s => document.querySelector(s);
let active = false;
let poll = null;

// Restore state
chrome.runtime.sendMessage({ type: "GET_STATUS" }, r => {
  if (r?.active) { setUI(true); startPoll(); }
});
chrome.storage.local.get("settings", d => {
  if (!d.settings) return;
  const s = d.settings;
  if (s.speedMin != null) $("#sMin").value = s.speedMin;
  if (s.speedMax != null) $("#sMax").value = s.speedMax;
  if (s.jumpDistMax != null) $("#jDist").value = s.jumpDistMax;
  if (s.jumpIntervalFast != null) $("#jFast").value = s.jumpIntervalFast;
  if (s.jumpIntervalSlow != null) $("#jSlow").value = s.jumpIntervalSlow;
  if (s.volumeFloor != null) $("#floor").value = s.volumeFloor;
  if (s.forwardBias != null) $("#bias").value = s.forwardBias;
  if (s.smoothing != null) $("#smooth").value = s.smoothing;
  if (s.speedEnabled === false) $("#tglSpeed").classList.remove("on");
  if (s.jumpEnabled === false) $("#tglJump").classList.remove("on");
  refreshLabels();
});

// Start / Stop
$("#mainBtn").addEventListener("click", async () => {
  if (active) {
    chrome.runtime.sendMessage({ type: "STOP_CAPTURE" });
    setUI(false); stopPoll();
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.includes("youtube.com")) { $("#statTxt").textContent = "NOT YOUTUBE"; return; }
    const r = await chrome.runtime.sendMessage({ type: "START_CAPTURE", tabId: tab.id });
    if (r?.ok) { setUI(true); startPoll(); broadcast(); }
    else { $("#statTxt").textContent = r?.error || "FAILED"; }
  }
});

function setUI(on) {
  active = on;
  $("#dot").classList.toggle("on", on);
  $("#statTxt").textContent = on ? "LISTENING" : "IDLE";
  $("#mainBtn").textContent = on ? "■  STOP" : "▶  START";
  $("#mainBtn").className = on ? "btn halt" : "btn go";
}

// Poll volume from content script (via background relay)
function startPoll() {
  stopPoll();
  poll = setInterval(() => {
    chrome.runtime.sendMessage({ type: "GET_LEVEL" }, r => {
      if (!r) return;
      const pct = Math.round((r.volume || 0) * 100);
      $("#meter").style.width = `${Math.min(100, pct * 2.5)}%`;
      $("#volNum").textContent = `vol ${pct}%`;
    });
  }, 100);
}
function stopPoll() { if (poll) { clearInterval(poll); poll = null; } }

// Toggles
document.querySelectorAll(".tgl").forEach(t => {
  t.addEventListener("click", () => { t.classList.toggle("on"); broadcast(); });
});

// Sliders
["sMin","sMax","jDist","jFast","jSlow","floor","bias","smooth"].forEach(id => {
  $("#" + id).addEventListener("input", () => { refreshLabels(); broadcast(); });
});

function refreshLabels() {
  $("#sMinV").textContent = `${parseFloat($("#sMin").value).toFixed(1)}×`;
  $("#sMaxV").textContent = `${parseFloat($("#sMax").value).toFixed(1)}×`;
  $("#jDistV").textContent = `${$("#jDist").value}s`;
  $("#jFastV").textContent = `${$("#jFast").value}ms`;
  $("#jSlowV").textContent = `${$("#jSlow").value}ms`;
  $("#floorV").textContent = `${Math.round(parseFloat($("#floor").value) * 100)}%`;
  $("#biasV").textContent = `${Math.round(parseFloat($("#bias").value) * 100)}%`;
  $("#smoothV").textContent = `${Math.round(parseFloat($("#smooth").value) * 100)}%`;
}
refreshLabels();

function broadcast() {
  const s = {
    speedMin: parseFloat($("#sMin").value),
    speedMax: parseFloat($("#sMax").value),
    jumpDistMin: 1,
    jumpDistMax: parseInt($("#jDist").value),
    jumpIntervalFast: parseInt($("#jFast").value),
    jumpIntervalSlow: parseInt($("#jSlow").value),
    volumeFloor: parseFloat($("#floor").value),
    forwardBias: parseFloat($("#bias").value),
    smoothing: parseFloat($("#smooth").value),
    speedEnabled: $("#tglSpeed").classList.contains("on"),
    jumpEnabled: $("#tglJump").classList.contains("on"),
  };
  chrome.runtime.sendMessage({ type: "SETTINGS_UPDATE", settings: s });
  chrome.storage.local.set({ settings: s });
}
