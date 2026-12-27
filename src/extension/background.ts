import { isValidRuntimeMessage, RuntimeMessage } from "../core/utils/messages";

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "grab-prev") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && tab.url?.startsWith("https://www.youtube.com/")) {
      const msg: RuntimeMessage = { type: "GRAB_PREV" };
      void chrome.tabs.sendMessage(tab.id, msg).catch(() => {
        // Content script not ready yet
      });
    }
    const notify: RuntimeMessage = { type: "SHORTCUT_GRAB_PREV" };
    void chrome.runtime.sendMessage(notify).catch(() => {
      // Side panel closed
    });
  } catch {
    // Ignore transient tab query errors
  }
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Reject external extension senders or malformed message shapes
  if (sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) {
    return false;
  }
  if (!isValidRuntimeMessage(message)) {
    return false;
  }
  // Handle lightweight ping/health checks cleanly; CV & PDF run inside Side Panel workers
  if (message.type === "GET_VIDEO_META") {
    void chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (!tab?.id || !tab.url?.startsWith("https://www.youtube.com/")) {
          sendResponse({ type: "VIDEO_META", meta: null });
          return;
        }
        try {
          const resp = await chrome.tabs.sendMessage(tab.id, { type: "GET_VIDEO_META" });
          sendResponse(resp ?? { type: "VIDEO_META", meta: null });
        } catch {
          sendResponse({ type: "VIDEO_META", meta: null });
        }
      })
      .catch(() => sendResponse({ type: "VIDEO_META", meta: null }));
    return true;
  }
  return false;
});
