/**
 * Centinel Fin AI – ParentGuard
 * Background Service Worker (Manifest V3)
 *
 * Responsibilities:
 * - Coordinates state between extension popup and content scripts
 * - Persists authentication tokens and configuration in chrome.storage.local
 * - Relays API requests to Spring Boot backend (http://localhost:8080) to avoid HTTPS->HTTP mixed-content blocks on external stores
 */

const EXTENSION_BUILD_ID = "pg-universal-v3.4";

const DEFAULT_CONFIG = {
  apiBaseUrl: "http://localhost:8080",
  version: "1.0.0",
  buildId: EXTENSION_BUILD_ID
};

// High-DOM non-commerce hosts skipped for auto-injection unless navigating to a payment/checkout path
const NON_COMMERCE_EXCLUDED_HOSTS = new Set([
  "youtube.com",
  "youtu.be",
  "music.youtube.com",
  "twitch.tv",
  "docs.google.com",
  "mail.google.com",
  "drive.google.com",
  "meet.google.com",
  "calendar.google.com",
  "classroom.google.com",
  "github.com",
  "gitlab.com",
  "chatgpt.com",
  "claude.ai",
  "gemini.google.com",
  "perplexity.ai",
  "stackoverflow.com",
  "wikipedia.org",
  "reddit.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "discord.com",
  "slack.com",
  "web.whatsapp.com",
  "figma.com",
  "notion.so",
  "canva.com"
]);

const PAYMENT_PATH_OVERRIDE_RX =
  /\/(checkout|checkouts|paid_memberships|subscriptions|billing|pay|payment|payments|purchase|cart|shopping-cart|shoppingcart|upgrade|plans)(\/|$|\?)/i;

function isNonCommerceUrl(urlString) {
  if (!urlString || (!urlString.startsWith("http://") && !urlString.startsWith("https://"))) {
    return true;
  }
  try {
    const parsed = new URL(urlString);
    const host = (parsed.hostname || "").toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    const pathname = parsed.pathname || "";

    // Always skip our own local Next.js Parent Portal (localhost:3000)
    if ((host === "localhost" || host === "127.0.0.1") && parsed.port === "3000") {
      return true;
    }

    // Payment-Path Safety Override: never skip checkout/paid-membership/billing paths
    if (PAYMENT_PATH_OVERRIDE_RX.test(pathname)) {
      return false;
    }

    if (NON_COMMERCE_EXCLUDED_HOSTS.has(host)) {
      return true;
    }
    for (const excluded of NON_COMMERCE_EXCLUDED_HOSTS) {
      if (host.endsWith("." + excluded)) {
        return true;
      }
    }
  } catch (_) {}
  return false;
}

const AI_EXTRACTION_CACHE_TTL_MS = 5 * 60 * 1000;
const AI_EXTRACTION_CACHE_MAX_ENTRIES = 50;
const AI_EXTRACTION_TIMEOUT_MS = 8000;

const aiExtractionCache = new Map();
const inFlightAiRequests = new Map();

async function computeAiRequestKey(payload) {
  const material = [
    String(payload.hostname || "").trim().toLowerCase(),
    String(payload.pageModeHint || "").trim().toUpperCase(),
    String(payload.currencyHint || "").trim().toUpperCase(),
    String(payload.pageTitle || "").trim(),
    String(payload.visibleSnapshot || "").trim()
  ].join("|");

  try {
    if (typeof crypto !== "undefined" && crypto.subtle && typeof TextEncoder !== "undefined") {
      const encoded = new TextEncoder().encode(material);
      const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch (_) {}

  // Lightweight deterministic fallback hash
  let hash = 2166136261;
  for (let i = 0; i < material.length; i++) {
    hash ^= material.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16)}_${material.length}`;
}

function getCachedAiExtraction(cacheKey) {
  const entry = aiExtractionCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    aiExtractionCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

function setCachedAiExtraction(cacheKey, data) {
  if (aiExtractionCache.size >= AI_EXTRACTION_CACHE_MAX_ENTRIES) {
    const oldestKey = aiExtractionCache.keys().next().value;
    if (oldestKey !== undefined) {
      aiExtractionCache.delete(oldestKey);
    }
  }
  aiExtractionCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + AI_EXTRACTION_CACHE_TTL_MS
  });
}

async function relayCommerceAiExtraction(payload, forceRefresh = false) {
  if (
    !payload ||
    !payload.url ||
    !payload.hostname ||
    !payload.visibleSnapshot ||
    !String(payload.visibleSnapshot).trim()
  ) {
    return {
      success: false,
      status: 400,
      errorCode: "INVALID_PAYLOAD",
      error: "Missing required snapshot fields."
    };
  }

  const stored = await chrome.storage.local.get(["childToken", "apiBaseUrl"]);
  if (!stored || !stored.childToken) {
    return {
      success: false,
      status: 401,
      errorCode: "NOT_AUTHENTICATED",
      error: "Please sign in to ParentGuard for AI verification."
    };
  }

  const baseUrl = String(stored.apiBaseUrl || DEFAULT_CONFIG.apiBaseUrl).replace(/\/+$/, "");
  const cleanPayload = {
    url: String(payload.url).trim(),
    hostname: String(payload.hostname).trim(),
    pageTitle: payload.pageTitle ? String(payload.pageTitle).trim().slice(0, 200) : "",
    pageModeHint: payload.pageModeHint ? String(payload.pageModeHint).trim().toUpperCase() : "UNKNOWN",
    currencyHint: payload.currencyHint ? String(payload.currencyHint).trim().toUpperCase() : null,
    visibleSnapshot: String(payload.visibleSnapshot).trim().slice(0, 2500)
  };

  const cacheKey = await computeAiRequestKey(cleanPayload);

  if (!forceRefresh) {
    const cached = getCachedAiExtraction(cacheKey);
    if (cached) {
      return { success: true, data: { ...cached, cached: true } };
    }
  }

  if (inFlightAiRequests.has(cacheKey)) {
    return inFlightAiRequests.get(cacheKey);
  }

  const requestPromise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), AI_EXTRACTION_TIMEOUT_MS);

    try {
      const res = await fetch(`${baseUrl}/api/v1/ai/extract-commerce-context`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${stored.childToken}`
        },
        body: JSON.stringify(cleanPayload),
        signal: controller.signal
      });

      if (!res.ok) {
        let message = `HTTP ${res.status}`;
        try {
          const errBody = await res.json();
          if (errBody && errBody.message) message = errBody.message;
        } catch (_) {}

        let errorCode = "SERVER_ERROR";
        if (res.status === 401) errorCode = "UNAUTHORIZED";
        else if (res.status === 429) errorCode = "RATE_LIMITED";
        else if (res.status === 503) errorCode = "AI_UNAVAILABLE";
        else if (res.status === 400) errorCode = "BAD_REQUEST";

        return { success: false, status: res.status, errorCode, error: message };
      }

      const data = await res.json();
      if (!data || typeof data.grandTotal !== "number" || isNaN(data.grandTotal) || data.grandTotal < 0.01) {
        return {
          success: false,
          status: 502,
          errorCode: "INVALID_AI_RESPONSE",
          error: "AI extraction returned an invalid total."
        };
      }

      setCachedAiExtraction(cacheKey, data);
      return { success: true, data };
    } catch (err) {
      const isAbort = err && err.name === "AbortError";
      return {
        success: false,
        errorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
        error: isAbort ? "AI verification timed out." : (err && err.message ? err.message : "Network error")
      };
    } finally {
      clearTimeout(timeoutId);
      inFlightAiRequests.delete(cacheKey);
    }
  })();

  inFlightAiRequests.set(cacheKey, requestPromise);
  return requestPromise;
}

// Helper: Ensure content script and CSS are injected into a tab
async function ensureContentScriptInTab(tabId, url) {
  if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) return;
  if (isNonCommerceUrl(url)) return;

  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: "PING" }).catch(() => null);
    if (ping && (ping.status === "PONG" || ping.status === "OK")) {
      // Content script is already active in this tab
      return;
    }

    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["overlay.css"]
    }).catch(() => {});

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["crypto-verifier.js", "content.js"]
    });
    console.log("[Centinel Fin AI] Auto-injected ParentGuard into tab:", tabId, url);
  } catch (err) {
    // Tab closed or restricted internal page (e.g. chrome://)
  }
}

// Lifecycle: Installation and setup
chrome.runtime.onInstalled.addListener(async (details) => {
  console.log("[Centinel Fin AI] Extension installed/reloaded. Reason:", details.reason);

  const current = await chrome.storage.local.get(["apiBaseUrl", "childToken"]);
  if (!current.apiBaseUrl) {
    await chrome.storage.local.set({ apiBaseUrl: DEFAULT_CONFIG.apiBaseUrl });
  }
  console.log("[Centinel Fin AI] Service worker initialized with API:", current.apiBaseUrl || DEFAULT_CONFIG.apiBaseUrl);

  // If a reload was triggered from the popup header or build-sync, refresh that active tab cleanly
  try {
    const pending = await chrome.storage.local.get(["pendingReloadTabId"]);
    if (pending && pending.pendingReloadTabId) {
      const targetTabId = pending.pendingReloadTabId;
      await chrome.storage.local.remove(["pendingReloadTabId"]);
      chrome.tabs.reload(targetTabId).catch(() => {});
    }
  } catch (_) {}

  // Proactive auto-injection into all existing open web tabs upon installation or developer reload
  try {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    for (const tab of tabs) {
      if (tab.id && tab.url) {
        ensureContentScriptInTab(tab.id, tab.url);
      }
    }
  } catch (err) {
    console.debug("[Centinel Fin AI] Auto-injection on install skipped:", err);
  }
});

// Tab Navigation / URL Update listener: Auto-injects only on non-excluded commerce-eligible pages
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete") {
    if (tab && tab.url && !isNonCommerceUrl(tab.url)) {
      ensureContentScriptInTab(tabId, tab.url);
    }
  }
});

// Message listener for popup and content script communication
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "PING") {
    sendResponse({ status: "OK", buildId: EXTENSION_BUILD_ID, timestamp: Date.now() });
    return false;
  }

  if (message.type === "GET_CONFIG") {
    chrome.storage.local.get(["apiBaseUrl", "childToken", "childEmail"]).then((data) => {
      sendResponse({
        apiBaseUrl: data.apiBaseUrl || DEFAULT_CONFIG.apiBaseUrl,
        hasToken: Boolean(data.childToken),
        childEmail: data.childEmail || null
      });
    });
    return true;
  }

  if (message.type === "SET_AUTH") {
    chrome.storage.local.set({
      childToken: message.token,
      childEmail: message.email || null
    }).then(() => {
      sendResponse({ success: true });
    }).catch((err) => {
      sendResponse({ success: false, error: err.message });
    });
    return true;
  }

  if (message.type === "CLEAR_AUTH") {
    chrome.storage.local.remove(["childToken", "childEmail"]).then(() => {
      sendResponse({ success: true });
    });
    return true;
  }

  // Relay: Fetch RSA-2048 Public Key from Spring Boot backend
  if (message.type === "FETCH_PUBLIC_KEY") {
    (async () => {
      try {
        const res = await fetch(`${DEFAULT_CONFIG.apiBaseUrl}/api/v1/security/public-key`);
        if (!res.ok) {
          throw new Error(`Public key fetch failed (HTTP ${res.status})`);
        }
        const data = await res.json();
        sendResponse({ success: true, data });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // Relay: Fetch Child's Purchase Requests from Spring Boot backend
  if (message.type === "FETCH_MY_REQUESTS") {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(["childToken"]);
        if (!stored.childToken) {
          sendResponse({ success: false, error: "NOT_AUTHENTICATED" });
          return;
        }
        const res = await fetch(`${DEFAULT_CONFIG.apiBaseUrl}/api/v1/purchase-requests/me`, {
          method: "GET",
          headers: {
            "Authorization": `Bearer ${stored.childToken}`
          }
        });
        if (!res.ok) {
          sendResponse({ success: false, status: res.status, error: `HTTP ${res.status}` });
          return;
        }
        const requests = await res.json();
        sendResponse({ success: true, data: requests });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // Relay: Layer 3 Gemini Structured Commerce Extraction (when Layer 2 returns LOW confidence)
  if (message.type === "EXTRACT_COMMERCE_AI") {
    (async () => {
      try {
        const result = await relayCommerceAiExtraction(message.payload, Boolean(message.forceRefresh));
        sendResponse(result);
      } catch (err) {
        sendResponse({
          success: false,
          errorCode: "RELAY_ERROR",
          error: err && err.message ? err.message : "Unexpected relay error"
        });
      }
    })();
    return true;
  }

  return false;
});
