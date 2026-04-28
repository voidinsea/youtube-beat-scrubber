// background.js
let captureTabId = null;
let isCapturing = false;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "START_CAPTURE") {
    handleStart(msg.tabId).then(sendResponse);
    return true;
  }
  if (msg.type === "STOP_CAPTURE") {
    handleStop().then(sendResponse);
    return true;
  }
  if (msg.type === "GET_STATUS") {
    sendResponse({ active: isCapturing, tabId: captureTabId });
    return false;
  }
  if (msg.type === "SETTINGS_UPDATE") {
    // Always try to forward — use captureTabId OR find the active YT tab
    const targetTab = captureTabId;
    if (targetTab) {
      chrome.tabs.sendMessage(targetTab, msg).catch(() => {});
    }
    return false;
  }
  if (msg.type === "GET_LEVEL") {
    if (captureTabId) {
      chrome.tabs.sendMessage(captureTabId, msg, (resp) => {
        sendResponse(resp || { volume: 0, running: false });
      });
      return true;
    } else {
      sendResponse({ volume: 0, running: false });
      return false;
    }
  }
});

async function handleStart(tabId) {
  // Stop any existing capture first
  if (isCapturing && captureTabId) {
    await chrome.tabs.sendMessage(captureTabId, { type: "STOP_AUDIO" }).catch(() => {});
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
    });

    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tabId,
      consumerTabId: tabId,
    });

    await chrome.tabs.sendMessage(tabId, {
      type: "START_AUDIO",
      streamId,
    });

    captureTabId = tabId;
    isCapturing = true;

    const saved = await chrome.storage.local.get("settings");
    if (saved.settings) {
      chrome.tabs.sendMessage(tabId, {
        type: "SETTINGS_UPDATE",
        settings: saved.settings,
      }).catch(() => {});
    }

    return { ok: true };
  } catch (err) {
    console.error("Capture failed:", err);
    return { ok: false, error: err.message };
  }
}

async function handleStop() {
  const tabToStop = captureTabId;
  // Clear state AFTER sending stop
  if (tabToStop) {
    await chrome.tabs.sendMessage(tabToStop, { type: "STOP_AUDIO" }).catch(() => {});
  }
  captureTabId = null;
  isCapturing = false;
  return { ok: true };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === captureTabId) {
    captureTabId = null;
    isCapturing = false;
  }
});
