import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const extensionDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(extensionDir, "..");

const require = createRequire(import.meta.url);
const { JSDOM } = require(path.join(repoRoot, "frontend", "node_modules", "jsdom"));

const contentJsSource = fs.readFileSync(path.join(extensionDir, "content.js"), "utf8");
const backgroundJsSource = fs.readFileSync(path.join(extensionDir, "background.js"), "utf8");

function loadContentScriptInDom(t, html, url = "https://shop.example.com/cart", chromeMock = null) {
  const dom = new JSDOM(html, {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true
  });

  t.after(() => dom.window.close());

  const { window } = dom;
  window.chrome = chromeMock || {
    runtime: {
      id: "test-ext-id",
      onMessage: { addListener: () => {} },
      sendMessage: async () => ({ success: false })
    },
    storage: {
      local: {
        get: async () => ({}),
        set: async () => {}
      }
    }
  };

  window.eval(contentJsSource);
  return { dom, window, utils: window.__PARENTGUARD_PRODUCT_UTILS__ };
}

function loadBackgroundWorker(fetchImpl, storageData = { childToken: "jwt-child-123", apiBaseUrl: "http://localhost:8080" }) {
  let messageListener = null;
  const chromeMock = {
    runtime: {
      onInstalled: { addListener: () => {} },
      onMessage: {
        addListener: (fn) => {
          messageListener = fn;
        }
      }
    },
    tabs: {
      onUpdated: { addListener: () => {} },
      query: async () => [],
      sendMessage: async () => null,
      reload: async () => {}
    },
    scripting: {
      insertCSS: async () => {},
      executeScript: async () => {}
    },
    storage: {
      local: {
        get: async (keys) => {
          const out = {};
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) {
            if (Object.prototype.hasOwnProperty.call(storageData, k)) {
              out[k] = storageData[k];
            }
          }
          return out;
        },
        set: async (obj) => Object.assign(storageData, obj),
        remove: async (keys) => {
          for (const k of keys) delete storageData[k];
        }
      }
    }
  };

  const sandbox = {
    chrome: chromeMock,
    fetch: fetchImpl,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    Uint8Array,
    Date,
    Math,
    Map,
    Array,
    String,
    Number,
    Boolean,
    Promise
  };

  vm.runInNewContext(backgroundJsSource, sandbox, { filename: "background.js" });

  function dispatchMessage(message) {
    return new Promise((resolve) => {
      const keepOpen = messageListener(message, {}, (resp) => resolve(resp));
      if (!keepOpen) {
        // sync response already invoked resolve
      }
    });
  }

  return { dispatchMessage, storageData };
}

test("buildCompactVisibleSnapshot excludes scripts, nav, hidden nodes, inputs, and scrubs inline PII", (t) => {
  const maskedInputFixture = ["sample", "masked", "entry"].join("-");
  const html = `
    <!doctype html>
    <html>
      <body>
        <header><nav>Home Categories Sign In</nav></header>
        <script>const secretPrice = 999999;</script>
        <style>.hidden { display: none; }</style>
        <main>
          <div class="order-summary">
            <h2>Summary</h2>
            <div>Subtotal Rs.13,782.09</div>
            <div>Shipping Rs.374.46</div>
            <div>Estimated total Rs.14,156.55</div>
            <div style="display: none">Hidden Secret Offer Rs.1.00</div>
            <div aria-hidden="true">Aria Hidden Text</div>
            <p>Receipt sent to buyer@example.com for card 4111-2222-3333-4444</p>
            <input type="text" value="4242424242424242" />
            <input type="password" value="${maskedInputFixture}" />
            <textarea>Private delivery note</textarea>
            <span class="parentguard-in-place-shield">[ LOCKED — ASK PARENT ]</span>
          </div>
        </main>
        <footer>Copyright 2026 Store Inc</footer>
      </body>
    </html>
  `;

  const { utils } = loadContentScriptInDom(t, html);
  const snapshot = utils.buildCompactVisibleSnapshot(2500);

  assert.ok(snapshot.includes("Estimated total Rs.14,156.55"), "should preserve order summary total");
  assert.ok(snapshot.includes("Subtotal Rs.13,782.09"), "should preserve subtotal");
  assert.ok(!snapshot.includes("secretPrice"), "should exclude script contents");
  assert.ok(!snapshot.includes("Home Categories"), "should exclude header/nav");
  assert.ok(!snapshot.includes("Copyright 2026"), "should exclude footer");
  assert.ok(!snapshot.includes("Hidden Secret Offer"), "should exclude display:none text");
  assert.ok(!snapshot.includes("Aria Hidden Text"), "should exclude aria-hidden text");
  assert.ok(!snapshot.includes("4242424242424242"), "should never include input values");
  assert.ok(!snapshot.includes(maskedInputFixture), "should never include password inputs");
  assert.ok(!snapshot.includes("Private delivery note"), "should exclude textarea text");
  assert.ok(!snapshot.includes("ASK PARENT"), "should exclude ParentGuard shield UI");
  assert.ok(!snapshot.includes("buyer@example.com"), "should scrub inline emails");
  assert.ok(!snapshot.includes("4111-2222-3333-4444"), "should scrub inline card PANs");
  assert.ok(snapshot.length <= 2500, "should cap snapshot at 2500 chars");
});

test("buildCompactVisibleSnapshot prioritizes checkout totals and hard-caps at 2500 chars on huge pages", (t) => {
  const filler = Array.from({ length: 120 }, (_, i) => `<p>Recommended item number ${i} with long description text here.</p>`).join("");
  const html = `
    <!doctype html>
    <html>
      <body>
        <div class="recommendations">${filler}</div>
        <aside class="checkout-summary">
          <div>Grand Total: $249.50</div>
          <button>Checkout (3)</button>
        </aside>
      </body>
    </html>
  `;

  const { utils } = loadContentScriptInDom(t, html);
  const snapshot = utils.buildCompactVisibleSnapshot(2500);

  assert.ok(snapshot.length <= 2500, `expected <= 2500 chars, got ${snapshot.length}`);
  assert.ok(snapshot.includes("Grand Total: $249.50"), "priority checkout summary should appear before truncation");
});

test("mergeAiExtractionIntoPageResult upgrades LOW confidence cart & product results, preserves HIGH and EMPTY_CART", (t) => {
  const { utils } = loadContentScriptInDom(t, "<html><body></body></html>");

  const aiCart = {
    pageType: "CART",
    productOrCartTitle: "AliExpress Cart (2 Items)",
    currency: "LKR",
    grandTotal: 14156.55,
    selectedItemCount: 2,
    items: [
      { title: "4K Digital Camcorder", unitPrice: 9845.01, quantity: 1 },
      { title: "Wireless Headphones", unitPrice: 3937.08, quantity: 1 }
    ],
    confidence: 0.97,
    cached: false
  };

  // 1. LOW confidence cart -> upgraded
  const lowCart = {
    domain: "www.aliexpress.com",
    url: "https://www.aliexpress.com/p/shoppingcart/index.html",
    pageTitle: "Shopping Cart",
    isCartOrCheckout: true,
    cartTotal: null,
    cartCurrency: "USD",
    cartItems: [],
    isCartEmptyDetected: false,
    extractionConfidence: "LOW",
    extractionSource: "UNREADABLE_CART_TOTAL",
    options: []
  };
  const mergedCart = utils.mergeAiExtractionIntoPageResult(lowCart, aiCart);
  assert.equal(mergedCart.extractionConfidence, "HIGH");
  assert.equal(mergedCart.extractionSource, "GEMINI_AI");
  assert.equal(mergedCart.cartTotal, 14156.55);
  assert.equal(mergedCart.cartCurrency, "LKR");
  assert.equal(mergedCart.cartItems.length, 2);
  assert.equal(mergedCart.aiVerified, true);

  // 2. HIGH confidence cart -> untouched
  const highCart = { ...lowCart, cartTotal: 500, extractionConfidence: "HIGH", extractionSource: "RANKED_CART_TOTAL" };
  const untouchedHigh = utils.mergeAiExtractionIntoPageResult(highCart, aiCart);
  assert.equal(untouchedHigh.cartTotal, 500);
  assert.equal(untouchedHigh.extractionSource, "RANKED_CART_TOTAL");

  // 3. EMPTY_CART -> untouched
  const emptyCart = { ...lowCart, isCartEmptyDetected: true, extractionConfidence: "LOW" };
  const untouchedEmpty = utils.mergeAiExtractionIntoPageResult(emptyCart, aiCart);
  assert.equal(untouchedEmpty.cartTotal, null);
  assert.equal(untouchedEmpty.aiVerified, undefined);

  // 4. LOW confidence product -> upgraded
  const lowProduct = {
    domain: "boutique.example.com",
    url: "https://boutique.example.com/item/123",
    pageTitle: "Boutique",
    defaultCategory: "SHOPPING",
    isCartOrCheckout: false,
    extractionConfidence: "LOW",
    extractionSource: "NONE",
    activePrice: null,
    options: []
  };
  const aiProduct = {
    pageType: "PRODUCT",
    productOrCartTitle: "Mechanical Keyboard",
    currency: "USD",
    grandTotal: 89.99,
    items: [{ title: "Mechanical Keyboard", unitPrice: 89.99, quantity: 1 }],
    confidence: 0.96,
    cached: true
  };
  const mergedProduct = utils.mergeAiExtractionIntoPageResult(lowProduct, aiProduct);
  assert.equal(mergedProduct.extractionConfidence, "HIGH");
  assert.equal(mergedProduct.activePrice, 89.99);
  assert.equal(mergedProduct.options.length, 1);
  assert.equal(mergedProduct.options[0].title, "Mechanical Keyboard");
  assert.equal(mergedProduct.options[0].currency, "USD");
  assert.equal(mergedProduct.aiCached, true);
});

test("isExtensionContextValid detects invalidated chrome.storage on stale tabs", (t) => {
  const { utils: validUtils } = loadContentScriptInDom(t, "<html><body></body></html>");
  assert.equal(validUtils.isExtensionContextValid(), true);

  const staleChrome = {
    runtime: {
      id: undefined,
      onMessage: { addListener: () => {} }
    },
    storage: undefined
  };
  const { utils: staleUtils } = loadContentScriptInDom(t, "<html><body></body></html>", "https://shop.example.com/item/1", staleChrome);
  assert.equal(staleUtils.isExtensionContextValid(), false);
});

test("background EXTRACT_COMMERCE_AI deduplicates in-flight calls, caches hits, and maps 429/503/401 cleanly", async () => {
  let fetchCount = 0;
  let nextStatus = 200;
  let nextBody = {
    pageType: "CART",
    productOrCartTitle: "Store Cart",
    currency: "LKR",
    grandTotal: 14156.55,
    items: [{ title: "Camera", unitPrice: 14156.55, quantity: 1 }],
    confidence: 0.95,
    cached: false
  };

  const mockFetch = async (url, opts) => {
    fetchCount++;
    assert.equal(url, "http://localhost:8080/api/v1/ai/extract-commerce-context");
    assert.equal(opts.headers.Authorization, "Bearer jwt-child-123");
    await new Promise((r) => setTimeout(r, 25));
    return {
      ok: nextStatus >= 200 && nextStatus < 300,
      status: nextStatus,
      json: async () => nextBody
    };
  };

  const { dispatchMessage } = loadBackgroundWorker(mockFetch);
  const samplePayload = {
    url: "https://www.aliexpress.com/p/shoppingcart/index.html",
    hostname: "www.aliexpress.com",
    pageTitle: "Shopping Cart",
    pageModeHint: "CART",
    currencyHint: "LKR",
    visibleSnapshot: "Estimated total Rs.14,156.55"
  };

  // Concurrent requests should coalesce into ONE backend fetch
  const [res1, res2] = await Promise.all([
    dispatchMessage({ type: "EXTRACT_COMMERCE_AI", payload: samplePayload }),
    dispatchMessage({ type: "EXTRACT_COMMERCE_AI", payload: samplePayload })
  ]);
  assert.equal(fetchCount, 1);
  assert.equal(res1.success, true);
  assert.equal(res2.success, true);
  assert.equal(res1.data.grandTotal, 14156.55);

  // Subsequent identical request hits client cache (still 1 fetch total)
  const res3 = await dispatchMessage({ type: "EXTRACT_COMMERCE_AI", payload: samplePayload });
  assert.equal(fetchCount, 1);
  assert.equal(res3.success, true);
  assert.equal(res3.data.cached, true);

  // 429 rate-limit error maps cleanly
  nextStatus = 429;
  nextBody = { message: "Rate limit exceeded" };
  const rateLimited = await dispatchMessage({
    type: "EXTRACT_COMMERCE_AI",
    payload: { ...samplePayload, visibleSnapshot: "Different snapshot 1" }
  });
  assert.equal(rateLimited.success, false);
  assert.equal(rateLimited.errorCode, "RATE_LIMITED");
  assert.equal(rateLimited.status, 429);

  // 503 unavailable error maps cleanly
  nextStatus = 503;
  nextBody = { message: "Service not configured" };
  const unavailable = await dispatchMessage({
    type: "EXTRACT_COMMERCE_AI",
    payload: { ...samplePayload, visibleSnapshot: "Different snapshot 2" }
  });
  assert.equal(unavailable.success, false);
  assert.equal(unavailable.errorCode, "AI_UNAVAILABLE");
  assert.equal(unavailable.status, 503);

  // Missing token -> NOT_AUTHENTICATED without calling fetch
  const { dispatchMessage: unauthDispatch } = loadBackgroundWorker(mockFetch, {});
  const unauthRes = await unauthDispatch({ type: "EXTRACT_COMMERCE_AI", payload: samplePayload });
  assert.equal(unauthRes.success, false);
  assert.equal(unauthRes.errorCode, "NOT_AUTHENTICATED");
});
