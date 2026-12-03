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

function loadContentScript(t, html, url, options = {}) {
  const dom = new JSDOM(html, {
    url,
    runScripts: "outside-only",
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());

  const { window } = dom;
  if (options.hidden === true) {
    Object.defineProperty(window.document, "hidden", {
      configurable: true,
      get: () => true
    });
  }

  window.chrome = {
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
  window.document.dispatchEvent(new window.Event("DOMContentLoaded"));
  return { dom, window, utils: window.__PARENTGUARD_PRODUCT_UTILS__ };
}

test("isNonCommerceExcludedUrl excludes YouTube/Docs/Gmail/GitHub/localhost:3000 but preserves payment paths & stores", (t) => {
  const { utils } = loadContentScript(t, "<html><body><p>Video</p></body></html>", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

  // Excluded non-commerce pages
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.youtube.com/watch?v=abc123"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.youtube.com/shorts/xyz"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.youtube.com/live/stream1"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://docs.google.com/document/d/123/edit"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://mail.google.com/mail/u/0/#inbox"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://github.com/JanithCB/Centinel-Fin-AI"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("https://chatgpt.com/c/123"), true);
  assert.equal(utils.isNonCommerceExcludedUrl("http://localhost:3000/dashboard/approvals"), true);

  // Payment-path safety override on excluded hosts -> NOT excluded
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.youtube.com/paid_memberships"), false);
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.youtube.com/checkout?plan=family"), false);
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.twitch.tv/subscriptions"), false);

  // Regular online stores -> NOT excluded
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.aliexpress.com/p/shoppingcart/index.html"), false);
  assert.equal(utils.isNonCommerceExcludedUrl("https://store.steampowered.com/app/12345/Game/"), false);
  assert.equal(utils.isNonCommerceExcludedUrl("https://www.amazon.com/dp/B09XYZ123"), false);

  // YouTube watch page enters EXCLUDED mode with zero active observer
  const state = utils.getPerfModeState();
  assert.equal(state.mode, "EXCLUDED");
  assert.equal(state.observerAttached, false);
});

test("Dormant Mode: plain blog/news page attaches zero MutationObserver, while real store page activates", (t) => {
  const blogHtml = `
    <!doctype html>
    <html>
      <body>
        <article>
          <h1>How Solar Panels Work</h1>
          <p>Solar photovoltaic cells convert sunlight directly into electricity.</p>
          <a href="/about">Read more</a>
        </article>
      </body>
    </html>
  `;
  const { utils: blogUtils } = loadContentScript(t, blogHtml, "https://science-blog.example.org/articles/solar");
  assert.equal(blogUtils.hasCommercePageSignals(), false);
  const blogState = blogUtils.getPerfModeState();
  assert.equal(blogState.mode, "DORMANT");
  assert.equal(blogState.observerAttached, false);

  const storeHtml = `
    <!doctype html>
    <html>
      <body>
        <main>
          <h1>Wireless Headphones</h1>
          <span class="product-price">$49.99</span>
          <button id="add-to-cart-button">Add to Cart</button>
        </main>
      </body>
    </html>
  `;
  const { utils: storeUtils } = loadContentScript(t, storeHtml, "https://boutique.example.com/products/headphones");
  assert.equal(storeUtils.hasCommercePageSignals(), true);
  const storeState = storeUtils.getPerfModeState();
  assert.equal(storeState.mode, "ACTIVE");
  assert.equal(storeState.observerAttached, true);
});

test("Background tab suspension skips scanPage when document.hidden is true", (t) => {
  const storeHtml = `
    <!doctype html>
    <html>
      <body>
        <main>
          <h1>Cart</h1>
          <div>Total $59.00</div>
          <button>Checkout</button>
        </main>
      </body>
    </html>
  `;
  const { utils } = loadContentScript(t, storeHtml, "https://shop.example.com/cart", { hidden: true });
  const state = utils.getPerfModeState();
  assert.equal(state.lastScanSkippedHidden, true);
  assert.equal(state.observerAttached, false);
});

test("background.js skips auto-injecting content script into YouTube / Docs tabs but injects into store tabs", async () => {
  const injectedTabs = [];
  let onUpdatedListener = null;

  const chromeMock = {
    runtime: {
      onInstalled: { addListener: () => {} },
      onMessage: { addListener: () => {} }
    },
    tabs: {
      onUpdated: {
        addListener: (fn) => {
          onUpdatedListener = fn;
        }
      },
      query: async () => [],
      sendMessage: async () => null,
      reload: async () => {}
    },
    scripting: {
      insertCSS: async () => {},
      executeScript: async ({ target }) => {
        injectedTabs.push(target.tabId);
      }
    },
    storage: {
      local: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {}
      }
    }
  };

  const sandbox = {
    chrome: chromeMock,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    URL,
    Set,
    Map,
    Date,
    Math,
    Array,
    String,
    Number,
    Boolean,
    Promise
  };

  vm.runInNewContext(backgroundJsSource, sandbox, { filename: "background.js" });

  // Trigger tab updates on excluded non-commerce tabs -> must NOT inject
  onUpdatedListener(101, { status: "complete" }, { id: 101, url: "https://www.youtube.com/watch?v=stream999" });
  onUpdatedListener(102, { status: "complete" }, { id: 102, url: "https://docs.google.com/document/d/1" });
  onUpdatedListener(103, { status: "complete" }, { id: 103, url: "http://localhost:3000/dashboard" });

  // Trigger tab update on a real store & a YouTube paid membership checkout -> MUST inject
  onUpdatedListener(201, { status: "complete" }, { id: 201, url: "https://www.aliexpress.com/p/shoppingcart/index.html" });
  onUpdatedListener(202, { status: "complete" }, { id: 202, url: "https://www.youtube.com/paid_memberships" });

  await new Promise((r) => setTimeout(r, 40));

  assert.deepEqual(injectedTabs, [201, 202]);
});
