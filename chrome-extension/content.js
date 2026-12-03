/**
 * Centinel Fin AI – ParentGuard
 * Content Script: Product-Page Ingress Lock, 5-Tier Universal Product Scraper & Smart Cart Safety Limit
 *
 * Responsibilities:
 * - Product-Page Ingress Lock: Locks "Add to Cart", "Add to Bag", "Buy Now", and "Pre-Order" buttons
 *   directly on product pages so every purchase request captures the 100% real, canonical Product URL
 * - Per-Edition & Multi-Variant Precision Unlocking: Unlocks ONLY the exact edition/variant price
 *   approved by the parent while keeping pricier editions/variants locked
 * - Strict WebCrypto RSA-2048 Verification: Requires mathematical signature validity (zero fallback bypass)
 * - Smart Cart Safety Limit: Allows frictionless checkout on /cart when live cart total is positively read
 *   and within active unconsumed approvals, while failing closed if cart total exceeds approval or is unreadable
 */

(function () {
  "use strict";

  // Tracking query parameters to strip while preserving product/variant IDs (?item=, ?variant=, ?id=, ?sku=)
  const TRACKING_QUERY_PARAMS = new Set([
    "snr",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "twclid",
    "ref",
    "ref_",
    "pf_rd_p",
    "pf_rd_r",
    "pf_rd_s",
    "pf_rd_t",
    "pf_rd_i",
    "pf_rd_m",
    "pd_rd_w",
    "pd_rd_wg",
    "pd_rd_r",
    "pd_rd_i",
    "psc",
    "qid",
    "sr",
    "keywords",
    "crid",
    "sprefix",
    "dib",
    "dib_tag",
    "_trkparms",
    "_trksid",
    "hash",
    "mkcid",
    "mkrid",
    "campid",
    "toolid",
    "customid"
  ]);

  // Helper: Infer regional currency from country TLD (.lk -> LKR, .uk -> GBP, .in -> INR, etc.)
  function inferTldCurrency(hostname) {
    const h = (hostname || "").toLowerCase().trim();
    if (h.endsWith(".lk")) return "LKR";
    if (h.endsWith(".uk") || h.endsWith(".co.uk")) return "GBP";
    if (h.endsWith(".in") || h.endsWith(".co.in")) return "INR";
    if (h.endsWith(".au") || h.endsWith(".com.au")) return "AUD";
    if (h.endsWith(".ca")) return "CAD";
    if (h.endsWith(".nz") || h.endsWith(".co.nz")) return "NZD";
    if (h.endsWith(".sg") || h.endsWith(".com.sg")) return "SGD";
    if (h.endsWith(".my") || h.endsWith(".com.my")) return "MYR";
    if (h.endsWith(".jp") || h.endsWith(".co.jp")) return "JPY";
    if (h.endsWith(".ae")) return "AED";
    if (/\.(de|fr|it|es|nl|be|at|ie|pt|fi|eu)$/.test(h)) return "EUR";
    return null;
  }

  // Helper: Parse a raw price text (e.g. "$19.99", "589,000 LKR", "Rs. 4,500.00", "€14,99") into { amount, currency, raw }
  function parsePriceText(rawText, fallbackCurrency) {
    if (rawText === null || rawText === undefined) return null;
    const text = String(rawText).replace(/[\u00A0\u200B-\u200D\uFEFF]/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return null;

    if (/^\s*free(\s+to\s+play|\s+download|\s+demo)?\s*$/i.test(text) || (/free/i.test(text) && !/\d/.test(text))) {
      return null;
    }

    // Reject bare split-span decimal fragments like ".67" or ",99"
    if (/^[.,]\d{1,2}$/.test(text)) {
      return null;
    }

    let currency = fallbackCurrency || "USD";
    let hasExplicitCurrency = Boolean(fallbackCurrency);

    if (/\bEUR\b|€/i.test(text)) { currency = "EUR"; hasExplicitCurrency = true; }
    else if (/\bGBP\b|£/i.test(text)) { currency = "GBP"; hasExplicitCurrency = true; }
    else if (/\bCAD\b|CDN\$|CA\$/i.test(text)) { currency = "CAD"; hasExplicitCurrency = true; }
    else if (/\bAUD\b|A\$|AU\$/i.test(text)) { currency = "AUD"; hasExplicitCurrency = true; }
    else if (/\bNZD\b|NZ\$/i.test(text)) { currency = "NZD"; hasExplicitCurrency = true; }
    else if (/\bSGD\b|S\$/i.test(text)) { currency = "SGD"; hasExplicitCurrency = true; }
    else if (/\bBRL\b|R\$/i.test(text)) { currency = "BRL"; hasExplicitCurrency = true; }
    else if (/\bJPY\b|¥/i.test(text)) { currency = "JPY"; hasExplicitCurrency = true; }
    else if (/\bINR\b|₹/i.test(text)) { currency = "INR"; hasExplicitCurrency = true; }
    else if (/\bLKR\b|\bRs\.?\s*\d|\d\s*LKR\b|රු/i.test(text)) { currency = "LKR"; hasExplicitCurrency = true; }
    else if (/\bMYR\b|\bRM(?=\s*\d)/i.test(text)) { currency = "MYR"; hasExplicitCurrency = true; }
    else if (/\bAED\b|\bDhs?\.?(?=\s*\d)/i.test(text)) { currency = "AED"; hasExplicitCurrency = true; }
    else if (/\bCHF\b/i.test(text)) { currency = "CHF"; hasExplicitCurrency = true; }
    else if (/\bPLN\b|zł/i.test(text)) { currency = "PLN"; hasExplicitCurrency = true; }
    else if (/\bSEK\b|\bkr\b/i.test(text)) { currency = "SEK"; hasExplicitCurrency = true; }
    else if (/\bUSD\b|US\$|\$/i.test(text)) { currency = "USD"; hasExplicitCurrency = true; }

    let normalizedNum = NaN;

    const decimalMatch = text.match(/(\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,8}[.,]\d{2})(?!\d)/);
    if (decimalMatch) {
      let numStr = decimalMatch[1];
      if (numStr.includes(",") && numStr.includes(".")) {
        if (numStr.lastIndexOf(".") > numStr.lastIndexOf(",")) {
          numStr = numStr.replace(/,/g, "");
        } else {
          numStr = numStr.replace(/\./g, "").replace(",", ".");
        }
      } else if (numStr.includes(",")) {
        numStr = numStr.replace(",", ".");
      }
      normalizedNum = parseFloat(numStr);
    } else if (hasExplicitCurrency) {
      // Match comma-formatted whole numbers first (e.g. "589,000" or "1,250,000"), then plain integers
      const commaIntMatch = text.match(/(\d{1,3}(?:,\d{3})+)(?!\d)/);
      const plainIntMatch = text.match(/(\d{1,8})(?!\d)/);
      const chosenMatch = commaIntMatch || plainIntMatch;
      if (chosenMatch) {
        normalizedNum = parseFloat(chosenMatch[1].replace(/,/g, ""));
      }
    }

    if (isNaN(normalizedNum) || normalizedNum <= 0 || normalizedNum >= 100000000) {
      return null;
    }

    return {
      amount: normalizedNum,
      currency: currency,
      raw: text
    };
  }

  function isStrikethroughOrOriginalPriceEl(el) {
    if (!el || el.nodeType !== 1) return false;
    if (
      el.closest &&
      el.closest(
        "del, s, strike, [class*='original' i], [class*='strike' i], [class*='was-price' i], [class*='old-price' i], [data-a-strike='true']"
      )
    ) {
      return true;
    }
    const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
    if (cls.includes("original") || cls.includes("strike") || cls.includes("discount_original")) {
      return true;
    }
    try {
      if (typeof window.getComputedStyle === "function") {
        const style = window.getComputedStyle(el);
        const td = (style.textDecoration || style.textDecorationLine || "").toLowerCase();
        if (td.includes("line-through")) return true;
      }
    } catch (_) {}
    return false;
  }

  const BLOCK_LEVEL_TAGS = new Set([
    "DIV", "P", "LI", "UL", "OL", "TR", "TD", "TH", "TABLE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "MAIN", "ASIDE", "BR", "HR", "H1", "H2", "H3", "H4", "H5", "H6"
  ]);

  // Helper: Stitch split inline price fragments (including per-character React spans like <span>9</span><span>,</span><span>8</span><span>4</span><span>7</span><span>.</span><span>6</span><span>7</span>)
  // while strictly skipping strikethrough / original-price elements and preserving word breaks across block elements
  function collectStitchedNonStrikeText(containerEl) {
    if (!containerEl) return "";
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        const val = String(node.nodeValue || "").replace(/[\u00A0\u200B-\u200D\uFEFF]/g, " ");
        if (val) parts.push(val);
        return;
      }
      if (node.nodeType === 1) {
        if (isStrikethroughOrOriginalPriceEl(node)) return;
        const tag = (node.tagName || "").toUpperCase();
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG" || tag === "NOSCRIPT") return;
        const isBlock = BLOCK_LEVEL_TAGS.has(tag);
        if (isBlock) parts.push(" ");
        const nodes = node.childNodes && node.childNodes.length > 0 ? node.childNodes : node.children;
        if (nodes && nodes.length > 0) {
          for (const child of nodes) walk(child);
        } else if (node.textContent) {
          parts.push(node.textContent);
        }
        if (isBlock) parts.push(" ");
      }
    };

    const topNodes =
      containerEl.childNodes && containerEl.childNodes.length > 0
        ? containerEl.childNodes
        : containerEl.children;
    if (topNodes && topNodes.length > 0) {
      for (const child of topNodes) walk(child);
    } else {
      parts.push(containerEl.textContent || "");
    }

    return parts
      .join("")
      .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, " ")
      .replace(/\s+/g, " ")
      // Rejoin split decimals/thousands if separated by block/flex spacing: "9,847 . 67" -> "9,847.67"
      .replace(/(\d)\s*([.,])\s*(\d)/g, "$1$2$3")
      .replace(/([$€£₹¥])\s+(\d)/g, "$1$2")
      .trim();
  }

  // Helper: Parse active final price from a container (ignoring strikethrough original prices & stitching split spans)
  function extractActivePriceFromBox(containerEl, metaCurrencyHint) {
    if (!containerEl) return null;

    const specificFinal = containerEl.querySelector
      ? containerEl.querySelector(
          ".discount_final_price, .game_purchase_price.price, .price-item--sale, .a-price:not([data-a-strike='true']) .a-offscreen, ins .amount"
        )
      : null;
    if (specificFinal) {
      const parsed = parsePriceText(collectStitchedNonStrikeText(specificFinal) || specificFinal.textContent, metaCurrencyHint);
      if (parsed && parsed.amount > 0) return parsed;
    }

    const explicitCurSymbolRx = /\b(?:LKR|USD|EUR|GBP|INR|AUD|CAD|SGD|AED|JPY|MYR|NZD|BRL|CHF|PLN|SEK|Rs\.?)\b|[$€£₹¥]|රු/i;

    // First try tight stitched price sub-containers (handles React split spans like <span>Rs.</span><span>9</span><span>,847</span><span>.67</span>)
    // Prefer complete price containers (explicit currency + decimals) over single-digit child spans like <span class="price-digit">9</span>
    if (containerEl.querySelectorAll) {
      const tightPriceBoxes = containerEl.querySelectorAll(
        "[class*='price' i], [data-testid*='price' i], ins"
      );
      let bestTight = null;
      for (const box of tightPriceBoxes) {
        if (isStrikethroughOrOriginalPriceEl(box)) continue;
        const stitched = collectStitchedNonStrikeText(box);
        if (!stitched || stitched.length > 48 || /^-\d{1,3}%$/.test(stitched)) continue;
        const parsed = parsePriceText(stitched, metaCurrencyHint);
        if (!parsed || parsed.amount <= 0) continue;

        const hasExplicit = explicitCurSymbolRx.test(stitched);
        const hasDec = /[.,]\d{2}(?!\d)/.test(stitched);
        if (hasExplicit && hasDec) {
          return parsed;
        }
        const score = (hasExplicit ? 2 : 0) + (hasDec ? 1 : 0);
        if (!bestTight || score > bestTight.score) {
          bestTight = { parsed, score };
        }
      }
      if (bestTight && bestTight.score >= 2) {
        return bestTight.parsed;
      }
    }

    // If the container itself is a compact price wrapper (e.g. split spans directly inside containerEl), stitch and parse it directly
    const directStitched = collectStitchedNonStrikeText(containerEl);
    if (directStitched && directStitched.length <= 48 && !/^-\d{1,3}%$/.test(directStitched)) {
      const directParsed = parsePriceText(directStitched, metaCurrencyHint);
      if (directParsed && directParsed.amount > 0) {
        return directParsed;
      }
    }

    const candidates = [];
    const subEls = containerEl.querySelectorAll
      ? containerEl.querySelectorAll("span, div, b, strong, p, ins, [class*='price' i]")
      : [];

    subEls.forEach((el) => {
      if (isStrikethroughOrOriginalPriceEl(el)) return;
      const txt = collectStitchedNonStrikeText(el);
      if (!txt || txt.length > 40 || /^-\d{1,3}%$/.test(txt)) return;
      const hasStrikeChild =
        el.querySelector && el.querySelector("del, s, strike, [class*='original' i], [class*='strike' i]");
      if (hasStrikeChild && txt.length > 32) return;

      const parsed = parsePriceText(txt, metaCurrencyHint);
      if (parsed && parsed.amount > 0) {
        candidates.push({
          ...parsed,
          hasExplicitCurrencyInText: explicitCurSymbolRx.test(txt),
          hasDecimals: /[.,]\d{2}(?!\d)/.test(txt)
        });
      }
    });

    if (candidates.length > 0) {
      const explicitCandidates = candidates.filter((c) => c.hasExplicitCurrencyInText);
      const pool = explicitCandidates.length > 0 ? explicitCandidates : candidates;
      const decimalPool = pool.filter((c) => c.hasDecimals);
      const bestPool = decimalPool.length > 0 ? decimalPool : pool;

      const hasDiscountBadge = /-\d{1,2}%/.test(containerEl.textContent || "");
      if (hasDiscountBadge && bestPool.length > 1) {
        return bestPool.reduce((minP, curP) => (curP.amount < minP.amount ? curP : minP), bestPool[bestPool.length - 1]);
      }
      return bestPool[bestPool.length - 1];
    }

    return parsePriceText(directStitched || containerEl.textContent, metaCurrencyHint);
  }

  // Helper: Detect default merchant category from hostname
  function inferMerchantCategory(hostname) {
    const h = (hostname || "").toLowerCase();
    if (
      h.includes("steampowered") ||
      h.includes("steamcommunity") ||
      h.includes("roblox") ||
      h.includes("epicgames") ||
      h.includes("playstation") ||
      h.includes("xbox") ||
      h.includes("nintendo") ||
      h.includes("gog.com") ||
      h.includes("itch.io") ||
      h.includes("ea.com") ||
      h.includes("ubisoft") ||
      h.includes("blizzard") ||
      h.includes("humblebundle") ||
      h.includes("greenmangaming")
    ) {
      return "GAMING";
    }
    if (
      h.includes("netflix") ||
      h.includes("spotify") ||
      h.includes("twitch") ||
      h.includes("youtube") ||
      h.includes("disney") ||
      h.includes("hulu") ||
      h.includes("crunchyroll") ||
      h.includes("audible") ||
      h.includes("ticketmaster")
    ) {
      return "ENTERTAINMENT";
    }
    if (
      h.includes("udemy") ||
      h.includes("coursera") ||
      h.includes("edx") ||
      h.includes("khanacademy") ||
      h.includes("pluralsight") ||
      h.includes("skillshare") ||
      h.includes("brilliant") ||
      h.includes("duolingo")
    ) {
      return "EDUCATION";
    }
    return "SHOPPING";
  }

  // Helper: Clean common marketplace prefixes/suffixes from page/item titles
  function cleanStoreTitle(rawTitle) {
    return (rawTitle || "")
      .replace(/\s+/g, " ")
      .replace(/^Save\s+\d+%\s+on\s+/i, "")
      .replace(/^Buy\s+/i, "")
      .replace(/^Pre-Purchase\s+/i, "")
      .replace(/^Amazon\.[a-z.]+\s*:\s*/i, "")
      .replace(/\s*\|\s*Product\s*\|.*$/i, "")
      .replace(/\s+on\s+Steam$/i, "")
      .replace(/\s+-\s+Steam$/i, "")
      .replace(/\s+\|\s+Roblox$/i, "")
      .replace(/\s*:\s*Amazon\.[a-z.]+.*$/i, "")
      .replace(/\s*\|\s*eBay$/i, "")
      .replace(/\s*-\s*Best Buy$/i, "")
      .replace(/\s*-\s*Walmart\.com$/i, "")
      .replace(/\s*:\s*Target$/i, "")
      .replace(/\s*\|\s*[^|]{15,}$/, "")
      .trim();
  }

  function normalizeEditionTitle(rawTitle) {
    return cleanStoreTitle(rawTitle)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // Helper: Clean hostname key
  function getCleanHostKey(hostname) {
    return (hostname || window.location.hostname || "")
      .replace(/^www\./i, "")
      .toLowerCase()
      .trim();
  }

  /**
   * Universal Root Store Domain Resolver:
   * Maps subdomains like www.daraz.lk, cart.daraz.lk, checkout.daraz.lk -> daraz.lk
   * and store.steampowered.com -> steampowered.com, www.amazon.co.uk -> amazon.co.uk
   */
  function getRootStoreDomain(hostnameOrUrl) {
    let host = String(hostnameOrUrl || window.location.hostname || "").toLowerCase().trim();
    try {
      if (host.startsWith("http://") || host.startsWith("https://")) {
        host = new URL(host).hostname.toLowerCase();
      } else if (host.includes("/")) {
        host = host.split("/")[0];
      }
    } catch (_) {}
    host = host.replace(/^www\./i, "");
    if (!host || host === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return host;
    }
    const parts = host.split(".").filter(Boolean);
    if (parts.length <= 2) return host;
    if (/\.(co|com|org|net|edu|gov)\.[a-z]{2}$/i.test(host)) {
      return parts.slice(-3).join(".");
    }
    return parts.slice(-2).join(".");
  }

  const CHECKOUT_GATE_CANDIDATE_SELECTOR =
    "button, a, input[type='submit'], input[type='button'], [role='button'], div[class*='btn' i], div[class*='button' i], div[class*='checkout' i], div[class*='pay' i]";

  const STRUCTURAL_SUMMARY_LANDMARK_RX =
    /\b(order\s+summary|cart\s+summary|payment\s+summary|checkout\s+summary|estimated\s+total|grand\s+total|order\s+total|total\s+payable|amount\s+payable|subtotal|pay\s+with|payment\s+method|billing\s+address|card\s+number)\b/i;

  const STRUCTURAL_PRICE_SIGNAL_RX =
    /(?:\b(?:LKR|USD|EUR|GBP|INR|AUD|CAD|SGD|AED|JPY|MYR|Rs\.?)\s*\d|\d[\d,]*\.\d{2}\b|[$€£₹]\s*\d)/i;

  // Helper: Check if a URL path clearly belongs to a single-item Product Detail Page (PDP)
  function isSingleProductDetailPath(urlOrPath) {
    if (!urlOrPath) return false;
    let pathname = String(urlOrPath || "").toLowerCase();
    try {
      if (pathname.startsWith("http://") || pathname.startsWith("https://")) {
        pathname = new URL(pathname).pathname.toLowerCase();
      }
    } catch (_) {}

    return (
      /\/app\/\d+/i.test(pathname) ||
      /\/dp\/[a-z0-9]+/i.test(pathname) ||
      /\/gp\/product\//i.test(pathname) ||
      (/\/products?\//i.test(pathname) && !/\/products?\/cart/i.test(pathname)) ||
      /\/item\//i.test(pathname)
    );
  }

  // Helper: Check if a URL or path is a dedicated Shopping Cart, Checkout, Order Confirmation, or Payment route across any web application
  function isCartOrCheckoutPath(urlOrPath, optionalSearch, optionalHost) {
    if (!urlOrPath && !optionalHost) return false;
    let pathname = String(urlOrPath || "").toLowerCase();
    let search = String(optionalSearch || "").toLowerCase();
    let host = String(optionalHost || "").toLowerCase();
    try {
      if (pathname.startsWith("http://") || pathname.startsWith("https://")) {
        const parsed = new URL(pathname);
        pathname = parsed.pathname.toLowerCase();
        search = search || parsed.search.toLowerCase();
        host = host || parsed.hostname.toLowerCase();
      }
    } catch (_) {}

    if (isSingleProductDetailPath(pathname)) {
      return false;
    }

    if (/^(cart|checkout|pay|billing|cashier|order)\./i.test(host)) {
      return true;
    }

    if (
      /\/(cart|shopping-cart|shoppingcart|shopcart|mycart|viewcart|basket|bag|trolley|checkout|checkouts|onepagecheckout|shipping|payment|payments|pay|cashier|billing|order-review|place-order|confirm-order|confirmorder|order-confirm|buynow)(\/|\.html?|\.php|\.aspx?|$)/i.test(
        pathname
      )
    ) {
      return true;
    }
    if (
      pathname.includes("/gp/cart") ||
      pathname.includes("/gp/buy") ||
      pathname.includes("/p/shoppingcart") ||
      pathname.includes("/trade/confirm") ||
      pathname.includes("/buy/confirm") ||
      pathname.includes("/order/confirm") ||
      pathname.includes("/order/checkout")
    ) {
      return true;
    }
    if (
      search.includes("route=checkout") ||
      search.includes("page=cart") ||
      search.includes("view=cart") ||
      search.includes("ct=cart") ||
      search.includes("step=contact_information") ||
      search.includes("step=shipping") ||
      search.includes("step=payment")
    ) {
      return true;
    }
    return false;
  }

  function isElementVisibleForGate(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    try {
      if (typeof window.getComputedStyle === "function") {
        const style = window.getComputedStyle(el);
        if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) {
          return false;
        }
      }
    } catch (_) {}
    return true;
  }

  /**
   * Two-Key Structural DOM Detector for Cart, Checkout & Payment Pages:
   * Recognizes payment/checkout pages even on non-standard SPA URLs (e.g. /step-2)
   * when the page is NOT a single-product detail URL and contains BOTH:
   *   1) A visible payment/checkout CTA button outside header/nav/footer/slide-out drawer
   *   2) A visible checkout summary/totals landmark with a price signal OR payment card inputs
   */
  function hasStructuralCartOrCheckoutSignals() {
    if (typeof document === "undefined" || !document.body) return false;
    if (isSingleProductDetailPath(window.location.pathname || "")) {
      return false;
    }

    let hasPaymentCta = false;
    try {
      const candidates = document.querySelectorAll(CHECKOUT_GATE_CANDIDATE_SELECTOR);
      for (const el of candidates) {
        if (!isElementVisibleForGate(el)) continue;
        if (el.closest && el.closest("header, nav, footer, #global_header")) continue;
        if (isInsideSlideOutCartDrawer(el)) continue;
        if (matchesCheckoutGateSignals(el)) {
          hasPaymentCta = true;
          break;
        }
      }
    } catch (_) {}

    if (!hasPaymentCta) return false;

    try {
      const hasCardInput = Boolean(
        document.querySelector(
          "input[autocomplete*='cc-' i], input[name*='cardnumber' i], input[name*='card_number' i], input[placeholder*='card number' i]"
        )
      );
      if (hasCardInput) return true;

      const bodyText = document.body.textContent || "";
      if (STRUCTURAL_SUMMARY_LANDMARK_RX.test(bodyText) && STRUCTURAL_PRICE_SIGNAL_RX.test(bodyText)) {
        return true;
      }
    } catch (_) {}

    return false;
  }

  let _cartPageMemo = { href: "", result: false, ts: 0 };

  function invalidateCartPageMemo() {
    _cartPageMemo = { href: "", result: false, ts: 0 };
  }

  function isDedicatedCartOrCheckoutPage() {
    const href = (typeof window !== "undefined" && window.location && window.location.href) || "";
    const now = Date.now();
    if (_cartPageMemo.href === href && now - _cartPageMemo.ts < 300) {
      return _cartPageMemo.result;
    }
    const result =
      isCartOrCheckoutPath(
        window.location.pathname || "",
        window.location.search || "",
        window.location.hostname || ""
      ) || hasStructuralCartOrCheckoutSignals();
    _cartPageMemo = { href, result, ts: now };
    return result;
  }

  // High-DOM non-commerce hosts excluded from active observers unless on a payment/checkout path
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

  function isNonCommerceExcludedUrl(urlString) {
    const target = urlString !== undefined ? urlString : (window.location && window.location.href) || "";
    if (!target || (!target.startsWith("http://") && !target.startsWith("https://"))) {
      return true;
    }
    try {
      const parsed = new URL(target);
      const host = (parsed.hostname || "").toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
      const pathname = parsed.pathname || "";

      if ((host === "localhost" || host === "127.0.0.1") && parsed.port === "3000") {
        return true;
      }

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

  function hasCommercePageSignals() {
    if (isNonCommerceExcludedUrl(window.location && window.location.href)) {
      return false;
    }
    if (isDedicatedCartOrCheckoutPage()) {
      return true;
    }
    if (isSingleProductDetailPath((window.location && window.location.pathname) || "")) {
      return true;
    }
    try {
      if (
        document.querySelector(
          "meta[property='product:price:amount'], meta[property='og:price:amount'], [itemprop='price'], input[autocomplete*='cc-' i]"
        )
      ) {
        return true;
      }
      const jsonLdNodes = document.querySelectorAll("script[type='application/ld+json']");
      for (const node of jsonLdNodes) {
        const txt = node.textContent || "";
        if (/"@type"\s*:\s*"[^"]*(Product|Offer|VideoGame|SoftwareApplication)/i.test(txt) || /"priceCurrency"/i.test(txt)) {
          return true;
        }
      }
      const candidates = document.querySelectorAll(CHECKOUT_GATE_CANDIDATE_SELECTOR);
      const maxCheck = Math.min(candidates.length, 120);
      for (let i = 0; i < maxCheck; i++) {
        const el = candidates[i];
        if (
          isAddToCartButton(el) ||
          isProductBuyNowCaptureTrigger(el) ||
          isInstantBuyButton(el) ||
          matchesCheckoutGateSignals(el)
        ) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  /**
   * Smart Canonical Product URL Builder:
   * Strips noisy tracking query parameters (?snr=, ?utm_*, ?fbclid=, ?ref=)
   * while preserving essential product & variant parameters (?item=, ?variant=, ?id=, ?sku=, ?product_id=).
   */
  function getCanonicalProductUrl(rawUrl) {
    const target = (rawUrl !== undefined ? rawUrl : window.location.href) || "";
    if (!target) return "";
    try {
      const withScheme = /^https?:\/\//i.test(target) ? target : `https://${target}`;
      const parsed = new URL(withScheme);
      const cleanPath = parsed.pathname.replace(/\/+$/, "");

      const keptParams = [];
      parsed.searchParams.forEach((val, key) => {
        const lowerKey = key.toLowerCase();
        if (
          TRACKING_QUERY_PARAMS.has(lowerKey) ||
          lowerKey.startsWith("utm_") ||
          lowerKey.startsWith("pf_rd_") ||
          lowerKey.startsWith("pd_rd_")
        ) {
          return;
        }
        keptParams.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`);
      });

      const queryStr = keptParams.length > 0 ? `?${keptParams.join("&")}` : "";
      return `${parsed.origin}${cleanPath || ""}${queryStr}`;
    } catch (_) {
      return target;
    }
  }

  const CART_PRICE_TOKEN_CAPTURE =
    "((?:Rs\\.?|LKR|USD|EUR|GBP|INR|AUD|CAD|SGD|AED|JPY|MYR|NZD|BRL|CHF|PLN|SEK|US\\$|CA\\$|AU\\$|A\\$|S\\$|R\\$|[$€£₹¥])\\s*\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d{2})?|\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d{2})?\\s*(?:LKR|USD|EUR|GBP|INR|AUD|CAD|SGD|AED|JPY|MYR))";

  const RANK1_FINAL_TOTAL_RX = new RegExp(
    "(?:Estimated\\s+total|Grand\\s+total|Order\\s+total|Total\\s+to\\s+pay|Total\\s+payable|Amount\\s+payable|Final\\s+total|Total\\s+amount|Net\\s+total|You\\s+pay|Total\\s*\\([^)]*(?:tax|vat|shipping)[^)]*\\))\\s*:?[\\s\\S]{0,60}?(?<![-−])" +
      CART_PRICE_TOKEN_CAPTURE,
    "i"
  );

  const RANK2_STANDALONE_TOTAL_RX = new RegExp(
    "(?:^|\\n|\\r)\\s*Total\\s*:?[\\s\\t]{0,30}(?<![-−])" + CART_PRICE_TOKEN_CAPTURE,
    "im"
  );

  const RANK3_SUBTOTAL_RX = new RegExp(
    "(?:Bag\\s+|Cart\\s+|Order\\s+|Merchandise\\s+)?Subtotal\\s*:?[\\s\\S]{0,60}?(?<![-−])" +
      CART_PRICE_TOKEN_CAPTURE,
    "i"
  );

  /**
   * Universal 3-Rank Cart Total Priority Extractor (Store-Agnostic):
   *   Rank 1 (HIGH): Final payable total (Estimated total, Grand total, Order total, Total payable)
   *   Rank 2 (HIGH): Standalone "Total" (explicitly excluding pre-discount "Items total" / "Subtotal")
   *   Rank 3 (MEDIUM): Subtotal fallback (only when no final total exists on the page)
   *   Rank 4 (MEDIUM): Sum of verified live selected cart rows
   */
  function extractCartTotalWithMeta(metaCurrencyHint) {
    const fallbackCur = metaCurrencyHint || inferTldCurrency(window.location.hostname || "") || null;
    const bodyText = document.body ? (document.body.innerText || document.body.textContent || "") : "";

    // --- RANK 1A: Explicit Final Payable DOM Containers ---
    const rank1Selectors = [
      ".cart_totals_area",
      ".estimated_total_box",
      "#cart_estimated_total",
      ".checkout-order-total-fee",
      "[class*='checkout-order-total' i]",
      "[class*='estimated-total' i]",
      "[class*='estimated_total' i]",
      "[class*='grand-total' i]",
      "[class*='grand_total' i]",
      "[class*='order-total' i]",
      ".order-total .amount",
      "[data-testid*='order-total' i]",
      "[data-testid*='grand-total' i]",
      "[data-testid*='estimated-total' i]"
    ];
    for (const sel of rank1Selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const parsed = extractActivePriceFromBox(el, fallbackCur) || parsePriceText(el.textContent, fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK1_FINAL_TOTAL", confidence: "HIGH" };
        }
      } catch (_) {}
    }

    // --- RANK 1B: Ranked Text Pass Exclusively for Final Payable Labels ---
    try {
      const r1Match = bodyText.match(RANK1_FINAL_TOTAL_RX);
      if (r1Match && r1Match[1]) {
        const parsed = parsePriceText(r1Match[1], fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK1_FINAL_TOTAL", confidence: "HIGH" };
        }
      }
    } catch (_) {}

    // --- RANK 2A: Standalone "Total" Line (Rejects "Items total", "Original total", "Subtotal") ---
    try {
      const r2Match = bodyText.match(RANK2_STANDALONE_TOTAL_RX);
      if (r2Match && r2Match[1]) {
        const parsed = parsePriceText(r2Match[1], fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK2_TOTAL", confidence: "HIGH" };
        }
      }
    } catch (_) {}

    // --- RANK 2B: Generic Final-Total Containers (Excluding Pre-Discount / Subtotal Labels) ---
    const rank2Selectors = [
      ".cart-total .price",
      ".order-summary .price",
      "[class*='summary-total' i]",
      "[class*='total-price' i]"
    ];
    for (const sel of rank2Selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const rawTxt = (el.textContent || "").toLowerCase();
        if (/\b(items?\s+total|original\s+total|subtotal|discount|savings)\b/i.test(rawTxt)) continue;
        const parsed = extractActivePriceFromBox(el, fallbackCur) || parsePriceText(el.textContent, fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK2_TOTAL", confidence: "HIGH" };
        }
      } catch (_) {}
    }

    // --- RANK 3A: Explicit Subtotal DOM Containers (Fallback Only) ---
    const rank3Selectors = [
      "#sc-subtotal-amount-activecart",
      "#sc-subtotal-amount-buybox",
      ".totals__subtotal-value",
      ".cart__subtotal",
      ".cart-subtotal .amount",
      "[data-testid*='subtotal' i]",
      "[data-checkout-subtotal]"
    ];
    for (const sel of rank3Selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const parsed = extractActivePriceFromBox(el, fallbackCur) || parsePriceText(el.textContent, fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK3_SUBTOTAL", confidence: "MEDIUM" };
        }
      } catch (_) {}
    }

    // --- RANK 3B: Ranked Text Pass for Subtotal (Fallback Only) ---
    try {
      const r3Match = bodyText.match(RANK3_SUBTOTAL_RX);
      if (r3Match && r3Match[1]) {
        const parsed = parsePriceText(r3Match[1], fallbackCur);
        if (parsed && parsed.amount > 0) {
          return { ...parsed, source: "RANK3_SUBTOTAL", confidence: "MEDIUM" };
        }
      }
    } catch (_) {}

    // --- RANK 4: Sum of Verified Live Selected Cart Rows ---
    try {
      const liveRows = extractLiveCartItems(fallbackCur);
      if (liveRows.length > 0 && liveRows.every((r) => typeof r.amount === "number" && r.amount > 0)) {
        const sum = liveRows.reduce((acc, r) => acc + r.amount, 0);
        return {
          amount: Number(sum.toFixed(2)),
          currency: liveRows[0].currency || fallbackCur || "USD",
          source: "RANK4_ROW_SUM",
          confidence: "MEDIUM"
        };
      }
    } catch (_) {}

    return null;
  }

  // Backwards-compatible wrapper used across locking & JIT verification
  function extractCartTotal(metaCurrencyHint) {
    return extractCartTotalWithMeta(metaCurrencyHint);
  }

  const EXCLUDED_CART_SECTION_SELECTOR =
    "header, nav, footer, #global_header, [class*='recommend' i], [class*='upsell' i], [class*='related' i], [class*='unavailable' i], [class*='invalid' i], [class*='expired' i], [class*='out-of-stock' i], [class*='sold-out' i], [class*='saved-for-later' i], [id*='saved-for-later' i], [class*='more-to-love' i]";

  const UNAVAILABLE_ROW_TEXT_RX =
    /\b(item\s+unavailable|currently\s+unavailable|out\s+of\s+stock|no\s+longer\s+available|saved\s+for\s+later)\b/i;

  function isExcludedCartRow(row) {
    if (!row) return true;
    if (row.closest && row.closest(EXCLUDED_CART_SECTION_SELECTOR)) {
      return true;
    }
    const rowText = (row.innerText || row.textContent || "").replace(/\s+/g, " ").trim();
    if (UNAVAILABLE_ROW_TEXT_RX.test(rowText)) {
      return true;
    }
    // Check if an ancestor wrapper section has an "Unavailable" / "Saved for later" / "Recommended" heading right above this row
    let ancestor = row.parentElement;
    for (let depth = 0; ancestor && depth < 3; depth++) {
      const cls = typeof ancestor.className === "string" ? ancestor.className.toLowerCase() : "";
      if (
        cls.includes("unavailable") ||
        cls.includes("invalid") ||
        cls.includes("saved-for-later") ||
        cls.includes("recommend")
      ) {
        return true;
      }
      ancestor = ancestor.parentElement;
    }
    return false;
  }

  function isUncheckedCartRow(row) {
    if (!row || !row.querySelector) return false;
    const nativeCheckbox = row.querySelector("input[type='checkbox']");
    if (nativeCheckbox) {
      return nativeCheckbox.checked === false;
    }
    const ariaCheckbox = row.querySelector("[role='checkbox']");
    if (ariaCheckbox) {
      const state = String(ariaCheckbox.getAttribute("aria-checked") || "").toLowerCase();
      if (state === "false") return true;
    }
    return false;
  }

  function hasCartRowControlSignal(container) {
    if (!container || !container.querySelector) return false;
    if (
      container.querySelector(
        "input[type='checkbox'], [role='checkbox'], input[type='number'], select, [aria-label*='remove' i], [aria-label*='delete' i], [aria-label*='quantity' i], [class*='qty' i], [class*='quantity' i], [class*='counter' i], [class*='stepper' i], [class*='remove' i], [class*='delete' i], [class*='trash' i]"
      )
    ) {
      return true;
    }
    const txt = (container.innerText || container.textContent || "").replace(/\s+/g, " ");
    return /\b(qty|quantity|remove|delete)\b/i.test(txt);
  }

  const BADGE_OR_NOISE_TITLE_RX =
    /^(only\s+\d+\s+left(\s+in\s+stock)?|\d+\s+left(\s+in\s+stock)?|almost\s+sold\s+out!?|almost\s+gone!?|low\s+stock|in\s+stock|limited\s+stock|selling\s+fast|best\s+seller|top\s+rated|choice|cyber\s+monday|black\s+friday|flash\s+deal|hot\s+deal|sale|-\d{1,3}%|free\s+shipping|coupons?\s+eligible|view\s+details|find\s+similar)$/i;

  function isBadgeOrNoiseCartTitle(title) {
    const t = String(title || "").replace(/\s+/g, " ").trim();
    if (!t || t.length < 4) return true;
    if (BADGE_OR_NOISE_TITLE_RX.test(t)) return true;
    if (/^\d+$/.test(t)) return true;
    return false;
  }

  // Helper: Scrape visible, active, selected cart row titles & prices across ANY e-commerce platform
  function extractLiveCartItems(metaCurrencyHint) {
    const items = [];
    const seenTitles = new Set();
    const indexByUrl = new Map();

    const tryRecordRow = (row, explicitTitleEl) => {
      if (!row || isExcludedCartRow(row) || isUncheckedCartRow(row)) return;

      const titleEl =
        explicitTitleEl ||
        (row.querySelector
          ? row.querySelector(
              ".cart_item_desc a, .sc-product-title, .sc-grid-item-product-title, .cart-item__name, .cart-item__title, .product-name a, [class*='item-title' i], [class*='product-title' i], [class*='item-name' i], a[href*='/app/'], a[href*='/item/'], a[href*='/itm/'], a[href*='/product/'], a[href*='/products/'], a[href*='/dp/'], a[href*='/p/'], h3, h4"
            )
          : null);
      const rawTitle = titleEl ? (titleEl.textContent || "").replace(/\s+/g, " ").trim() : "";
      const cleaned = cleanStoreTitle(rawTitle);
      if (!cleaned || isBadgeOrNoiseCartTitle(cleaned)) return;

      const normKey = normalizeEditionTitle(cleaned);
      if (!normKey || seenTitles.has(normKey)) return;

      const priceObj = extractActivePriceFromBox(row, metaCurrencyHint);
      const linkHref = titleEl && titleEl.getAttribute ? titleEl.getAttribute("href") : null;
      let resolvedUrl = null;
      if (linkHref && !linkHref.startsWith("javascript:")) {
        try {
          resolvedUrl = getCanonicalProductUrl(new URL(linkHref, window.location.origin).href);
        } catch (_) {}
      }

      const urlKey = resolvedUrl ? resolvedUrl.toLowerCase().split("?")[0] : null;
      if (urlKey && indexByUrl.has(urlKey)) {
        const existingIdx = indexByUrl.get(urlKey);
        const existing = items[existingIdx];
        // If another link in the same row (e.g. thumbnail vs title) points to the same product URL, keep the longer real title
        if (cleaned.length > existing.title.length) {
          seenTitles.delete(existing.normTitle);
          seenTitles.add(normKey);
          existing.title = cleaned;
          existing.normTitle = normKey;
        }
        if ((!existing.amount || existing.amount <= 0) && priceObj && priceObj.amount > 0) {
          existing.amount = priceObj.amount;
          existing.currency = priceObj.currency;
        }
        return;
      }

      seenTitles.add(normKey);
      const newEntry = {
        title: cleaned,
        normTitle: normKey,
        amount: priceObj ? priceObj.amount : null,
        currency: priceObj ? priceObj.currency : (metaCurrencyHint || "USD"),
        productUrl: resolvedUrl
      };
      if (urlKey) {
        indexByUrl.set(urlKey, items.length);
      }
      items.push(newEntry);
    };

    try {
      // Pass 1: Standard semantic cart row selectors (Shopify, WooCommerce, Amazon, Steam, Magento, Daraz, etc.)
      const rowSelectors = [
        ".cart_item",
        "[class*='CartItem' i]",
        ".sc-list-item",
        ".cart-item",
        ".cart__item",
        ".cart__row",
        ".woocommerce-cart-form__cart-item",
        "[data-cart-item]",
        "[class*='cart-product' i]",
        "[class*='cart_product' i]",
        "[class*='basket-item' i]",
        "[class*='bag-item' i]"
      ];
      const rows = document.querySelectorAll(rowSelectors.join(", "));
      for (const row of rows) {
        tryRecordRow(row, null);
      }

      // Pass 2: Universal Structural Cart-Row Fallback for hashed-class React/Tailwind storefronts
      if (items.length === 0) {
        const searchRoot = document.querySelector("main, [role='main']") || document.body;
        if (searchRoot && searchRoot.querySelectorAll) {
          const productLinks = searchRoot.querySelectorAll(
            "a[href*='/item/'], a[href*='/product/'], a[href*='/products/'], a[href*='/dp/'], a[href*='/app/'], a[href*='/itm/']"
          );
          for (const link of productLinks) {
            const linkText = (link.textContent || "").replace(/\s+/g, " ").trim();
            if (linkText.length < 4) continue;
            if (link.closest && link.closest(EXCLUDED_CART_SECTION_SELECTOR)) continue;

            let card = link.parentElement;
            for (let depth = 0; card && depth < 5; depth++) {
              const cardText = (card.textContent || "").replace(/\s+/g, " ").trim();
              if (cardText.length > 700) break;
              const hasPrice = extractActivePriceFromBox(card, metaCurrencyHint);
              if (hasPrice && hasPrice.amount > 0 && hasCartRowControlSignal(card)) {
                tryRecordRow(card, link);
                break;
              }
              card = card.parentElement;
            }
          }
        }
      }
    } catch (_) {}
    return items;
  }

  function isGenericStoreBrandTitle(title, hostname) {
    const cleanT = normalizeEditionTitle(title || "");
    if (!cleanT || cleanT.length < 3) return true;
    if (/^(shopping cart|cart|checkout|your cart|my cart|basket|bag|home|results for\b)/i.test(cleanT)) {
      return true;
    }
    const rootDomain = getRootStoreDomain(hostname || "");
    const brandToken = rootDomain ? rootDomain.split(".")[0].replace(/[^a-z0-9]/g, "") : "";
    const compactTitle = cleanT.replace(/\s+/g, "");
    return Boolean(brandToken && compactTitle === brandToken);
  }

  function detectEmptyCartState() {
    try {
      const bodyText = document.body ? (document.body.innerText || document.body.textContent || "") : "";
      if (/\byour\s+(shopping\s+)?(cart|bag|basket)\s+is\s+(currently\s+)?empty\b/i.test(bodyText)) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function discoverStoreCartUrl() {
    try {
      const hostname = (window.location.hostname || "").toLowerCase();
      if (hostname.includes("daraz.lk")) return "https://cart.daraz.lk/cart";
      if (hostname.includes("daraz.pk")) return "https://cart.daraz.pk/cart";
      if (hostname.includes("daraz.com.bd")) return "https://cart.daraz.com.bd/cart";
      if (hostname.includes("ebay.com")) return "https://cart.ebay.com";
      if (hostname.includes("amazon.")) return `${window.location.origin}/gp/cart/view.html`;
      if (hostname.includes("steampowered.com")) return "https://store.steampowered.com/cart";

      const cartLink = document.querySelector(
        "a[href*='/cart'], a[href*='/gp/cart'], a[href*='/basket'], a[href*='/bag'], a[href*='route=checkout/cart']"
      );
      if (cartLink && cartLink.getAttribute) {
        const href = cartLink.getAttribute("href");
        if (href && !href.startsWith("javascript:")) {
          return new URL(href, window.location.origin).href;
        }
      }
    } catch (_) {}
    return `${window.location.origin}/cart`;
  }

  let interceptedButtons = new Set();
  let lastScrapedActivePrice = null;
  let lastScrapedOptionsCount = 0;

  /**
   * 5-Tier Universal Product Page Scraper
   * Extracts all editions, bundles, variants, prices, discounts, and canonical product URLs,
   * and binds the active buy-box price onto product ingress buttons even on multi-variant pages.
   */
  function extractPageProducts() {
    const hostname = window.location.hostname || "";
    const defaultCategory = inferMerchantCategory(hostname);
    const isCart = isDedicatedCartOrCheckoutPage();
    const canonicalUrl = getCanonicalProductUrl(window.location.href);

    const tldCurrencyHint = inferTldCurrency(hostname);
    const metaCurrencyHint = (
      document.querySelector("meta[property='product:price:currency']")?.getAttribute("content") ||
      document.querySelector("meta[property='og:price:currency']")?.getAttribute("content") ||
      document.querySelector("[itemprop='priceCurrency']")?.getAttribute("content") ||
      ""
    ).toUpperCase().trim() || tldCurrencyHint || null;

    if (isCart) {
      const cartTotalObj = extractCartTotalWithMeta(metaCurrencyHint);
      const liveCartItems = extractLiveCartItems(metaCurrencyHint);
      const isCartEmptyDetected = detectEmptyCartState();
      const cartConfidence = isCartEmptyDetected
        ? "HIGH"
        : (cartTotalObj && cartTotalObj.confidence ? cartTotalObj.confidence : "LOW");
      const cartSource = isCartEmptyDetected
        ? "EMPTY_CART"
        : (cartTotalObj && cartTotalObj.source ? cartTotalObj.source : "UNREADABLE_CART_TOTAL");
      const baseCartResult = {
        domain: hostname,
        url: canonicalUrl,
        pageTitle: document.title || "Shopping Cart",
        defaultCategory: defaultCategory,
        isCartOrCheckout: true,
        cartTotal: cartTotalObj ? Number(cartTotalObj.amount.toFixed(2)) : null,
        cartCurrency: cartTotalObj ? cartTotalObj.currency : (metaCurrencyHint || "USD"),
        cartItems: liveCartItems,
        selectedItemCount: liveCartItems.length,
        isCartEmptyDetected: isCartEmptyDetected,
        extractionConfidence: cartConfidence,
        extractionSource: cartSource,
        storeCartUrl: discoverStoreCartUrl(),
        options: []
      };
      const cachedCartAi = getFreshAiContextForCurrentUrl(canonicalUrl);
      return cachedCartAi ? mergeAiExtractionIntoPageResult(baseCartResult, cachedCartAi) : baseCartResult;
    }

    const primaryH1 =
      document.querySelector(".apphub_AppName") ||
      document.querySelector("#productTitle") ||
      document.querySelector(".x-item-title__mainTitle") ||
      document.querySelector("h1[itemprop='name']") ||
      document.querySelector("h1[data-testid*='title']") ||
      document.querySelector("h1.product-title, h1.product__title, h1.product_title") ||
      document.querySelector("main h1, article h1") ||
      document.querySelector("h1");

    const ogTitle =
      document.querySelector("meta[property='og:title']")?.getAttribute("content") ||
      document.querySelector("meta[name='twitter:title']")?.getAttribute("content");

    const cleanPageTitle = cleanStoreTitle(
      (primaryH1 && primaryH1.textContent.trim()) || ogTitle || document.title || ""
    );

    const options = [];
    const seenKeys = new Set();
    let productExtractionSource = "NONE";

    function addOption(item, sourceTag) {
      if (!item || !item.title || typeof item.amount !== "number" || isNaN(item.amount) || item.amount <= 0) return;
      const cleanTitle = cleanStoreTitle(item.title);
      if (!cleanTitle) return;
      const dedupeKey = `${cleanTitle.toLowerCase()}|${item.amount.toFixed(2)}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);

      if (productExtractionSource === "NONE" && sourceTag) {
        productExtractionSource = sourceTag;
      }

      options.push({
        id: `opt_${options.length + 1}`,
        kind: item.kind || "PRODUCT",
        title: cleanTitle,
        amount: Number(item.amount.toFixed(2)),
        currency: (item.currency || metaCurrencyHint || "USD").toUpperCase(),
        discountPct: item.discountPct || null,
        originalPrice: item.originalPrice || null,
        productUrl: item.productUrl || canonicalUrl,
        category: item.category || defaultCategory
      });
    }

    // --- TIER 1: Steam Product Pages (Multi-Edition & Bundle Purchase Boxes) ---
    if (hostname.includes("steampowered.com")) {
      const purchaseBoxes = document.querySelectorAll(".game_area_purchase_game");
      purchaseBoxes.forEach((box) => {
        if (box.closest && box.closest(".demo_above_purchase")) return;
        const headingEl = box.querySelector("h1, h2");
        if (!headingEl) return;

        let rawTitle = headingEl.textContent
          .replace(/\s+/g, " ")
          .replace(/BUNDLE\s*\(\?\)/i, "")
          .replace(/^Buy\s+/i, "")
          .replace(/^Pre-Purchase\s+/i, "")
          .trim();

        if (/^Download\s+.*\s+(Demo|Free\s+Starter\s+Pack)/i.test(rawTitle)) return;

        const priceObj = extractActivePriceFromBox(box, metaCurrencyHint);
        if (!priceObj || priceObj.amount <= 0) return;

        const discountEl = box.querySelector(".discount_pct");
        const origPriceEl = box.querySelector(".discount_original_price");
        const discountPct = discountEl ? discountEl.textContent.trim() : null;
        const originalPrice = origPriceEl ? origPriceEl.textContent.trim() : null;
        const isBundle = /bundle/i.test(headingEl.textContent) || box.classList.contains("game_area_purchase_game_dropdown_subscription");

        const cleanEditionTitle = cleanStoreTitle(rawTitle);

        // Bind exact edition price & title directly onto this purchase box's Add-to-Cart button(s)
        const boxButtons = box.querySelectorAll(
          ".btn_addtocart a, .btn_addtocart button, a[href*='addToCart'], a[href*='addBundleToCart']"
        );
        boxButtons.forEach((btn) => {
          btn.setAttribute("data-parentguard-amount", priceObj.amount.toFixed(2));
          btn.setAttribute("data-parentguard-title", cleanEditionTitle);
          btn.setAttribute("data-parentguard-currency", priceObj.currency);
        });

        addOption({
          kind: isBundle ? "BUNDLE" : (options.length === 0 ? "STANDARD" : "EDITION"),
          title: cleanEditionTitle,
          amount: priceObj.amount,
          currency: priceObj.currency,
          discountPct: discountPct,
          originalPrice: originalPrice,
          productUrl: canonicalUrl
        }, "STEAM_BOXES");
      });
    }

    // --- TIER 2: Visible Buy-Box Active DOM Price (Amazon, eBay, Shopify, WooCommerce, Daraz, Nanotek, Regional Stores) ---
    let activeDomPriceObj = null;
    if (!hostname.includes("steampowered.com")) {
      const domPriceSelectors = [
        "#corePriceDisplay_desktop_feature_div .a-price:not([data-a-strike='true']) .a-offscreen",
        "#corePrice_feature_div .a-price:not([data-a-strike='true']) .a-offscreen",
        "#apex_desktop .a-price:not([data-a-strike='true']) .a-offscreen",
        "#priceblock_ourprice",
        "#priceblock_dealprice",
        ".x-price-primary",
        ".product__price .price-item--sale",
        ".product__price .price-item--regular",
        ".pdp-price_type_normal",
        "p.price ins .woocommerce-Price-amount",
        "p.price > .woocommerce-Price-amount",
        ".ty-price-num",
        ".ty-price",
        ".special-price .price",
        ".product-info-price .price",
        ".product-price",
        ".current-price",
        ".final-price",
        ".sale-price",
        ".price-new",
        "[data-testid='product-price']",
        "[data-testid='price-current']",
        "[class*='product-price' i]",
        "[class*='product_price' i]",
        "[class*='special-price' i]",
        "[id*='product-price' i]"
      ];

      for (const sel of domPriceSelectors) {
        const els = document.querySelectorAll(sel);
        let matched = null;
        for (const el of els) {
          if (
            el.closest &&
            el.closest("del, s, strike, header, nav, footer, [class*='old' i], [class*='original' i], [class*='related' i], [class*='upsell' i]")
          ) {
            continue;
          }
          const parsed = extractActivePriceFromBox(el, metaCurrencyHint);
          if (parsed && parsed.amount > 0) {
            matched = parsed;
            break;
          }
        }
        if (matched && cleanPageTitle) {
          activeDomPriceObj = matched;
          addOption({
            kind: "PRODUCT",
            title: cleanPageTitle,
            amount: matched.amount,
            currency: matched.currency,
            productUrl: canonicalUrl
          }, "BUY_BOX_SELECTOR");
          break;
        }
      }
    }

    // --- TIER 3: Schema.org JSON-LD (Shopify, Epic Games, Best Buy, Walmart, Target, WooCommerce) ---
    const jsonLdScripts = document.querySelectorAll("script[type='application/ld+json']");
    jsonLdScripts.forEach((script) => {
      try {
        const rawJson = JSON.parse(script.textContent || "{}");
        const queue = Array.isArray(rawJson) ? [...rawJson] : [rawJson];
        if (rawJson["@graph"] && Array.isArray(rawJson["@graph"])) {
          queue.push(...rawJson["@graph"]);
        }

        queue.forEach((node) => {
          if (!node || typeof node !== "object") return;
          const typeStr = String(node["@type"] || "").toLowerCase();
          if (typeStr.includes("product") || typeStr.includes("videogame") || typeStr.includes("softwareapplication")) {
            const baseName = cleanStoreTitle(node.name || cleanPageTitle);
            const rawOffers = node.offers
              ? (Array.isArray(node.offers) ? node.offers : (node.offers.offers && Array.isArray(node.offers.offers) ? node.offers.offers : [node.offers]))
              : [];

            rawOffers.forEach((offer) => {
              const p = parseFloat(offer.price || offer.lowPrice || "");
              if (!isNaN(p) && p > 0 && baseName) {
                const variantTitle = offer.name && cleanStoreTitle(offer.name) !== baseName
                  ? `${baseName} - ${cleanStoreTitle(offer.name)}`
                  : baseName;
                addOption({
                  kind: rawOffers.length > 1 ? "EDITION" : "PRODUCT",
                  title: variantTitle,
                  amount: p,
                  currency: offer.priceCurrency || metaCurrencyHint || "USD",
                  productUrl: canonicalUrl
                }, "JSON_LD");
              }
            });
          }
        });
      } catch (_) {}
    });

    // --- TIER 4: OpenGraph & Microdata Meta Tags ---
    if (options.length === 0) {
      const metaPrice =
        document.querySelector("meta[property='product:price:amount']")?.getAttribute("content") ||
        document.querySelector("meta[property='og:price:amount']")?.getAttribute("content") ||
        document.querySelector("[itemprop='price']")?.getAttribute("content") ||
        document.querySelector("[itemprop='price']")?.textContent;
      if (cleanPageTitle && metaPrice) {
        const parsed = parsePriceText(metaPrice, metaCurrencyHint);
        if (parsed) {
          activeDomPriceObj = activeDomPriceObj || parsed;
          addOption({
            kind: "PRODUCT",
            title: cleanPageTitle,
            amount: parsed.amount,
            currency: parsed.currency,
            productUrl: canonicalUrl
          }, "OPENGRAPH_META");
        }
      }
    }

    // --- TIER 5: Universal Visual DOM & Explicit Currency Heuristic (Custom Stores like nanotek.lk) ---
    if (options.length === 0 && cleanPageTitle) {
      // 5A: Check any generic [class*='price'] or [id*='price'] element in main product area
      const genericPriceNodes = document.querySelectorAll("[class*='price' i], [id*='price' i]");
      for (const node of genericPriceNodes) {
        if (
          node.closest &&
          node.closest(
            "header, nav, footer, del, s, strike, [class*='old' i], [class*='original' i], [class*='related' i], [class*='recommend' i], [class*='cart' i], [class*='installment' i]"
          )
        ) {
          continue;
        }
        const txt = (node.textContent || "").replace(/\s+/g, " ").trim();
        if (!txt || txt.length > 45) continue;
        const parsed = parsePriceText(txt, metaCurrencyHint);
        if (parsed && parsed.amount > 0) {
          activeDomPriceObj = activeDomPriceObj || parsed;
          addOption({
            kind: "PRODUCT",
            title: cleanPageTitle,
            amount: parsed.amount,
            currency: parsed.currency,
            productUrl: canonicalUrl
          }, "GENERIC_PRICE_HEURISTIC");
          break;
        }
      }

      // 5B: Scan visible text blocks inside main/product container for explicit currency strings (e.g. "585,000 LKR", "Rs. 585,000", "$1,299.00")
      if (options.length === 0) {
        const productArea =
          document.querySelector("main, article, [class*='product-detail' i], [class*='product-view' i], [class*='product-info' i]") ||
          document.body;
        const queryRoot =
          productArea && typeof productArea.querySelectorAll === "function"
            ? productArea
            : document;
        if (queryRoot && typeof queryRoot.querySelectorAll === "function") {
          const textEls = queryRoot.querySelectorAll("h2, h3, h4, span, div, p, strong, b");
          const explicitCurrencyRx =
            /(?:\b(?:LKR|USD|EUR|GBP|INR|AUD|CAD|SGD|AED|JPY|MYR)\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d{1,3}(?:,\d{3})+(?:\.\d{2})?\s*(?:LKR|USD|EUR|GBP|INR)\b|\bRs\.?\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})?|[$€£₹]\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})?)/i;

          for (const el of textEls) {
            if (el.children && el.children.length > 2) continue;
            if (
              el.closest &&
              el.closest("header, nav, footer, del, s, strike, [class*='old' i], [class*='related' i], [class*='recommend' i]")
            ) {
              continue;
            }
            const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
            if (!txt || txt.length > 48) continue;
            const match = txt.match(explicitCurrencyRx);
            if (match) {
              // Pass null fallback so parsePriceText extracts the explicit currency in match[0]
              const parsed = parsePriceText(match[0], null);
              if (parsed && parsed.amount > 0) {
                activeDomPriceObj = activeDomPriceObj || parsed;
                addOption({
                  kind: "PRODUCT",
                  title: cleanPageTitle,
                  amount: parsed.amount,
                  currency: parsed.currency,
                  productUrl: canonicalUrl
                }, "EXPLICIT_CURRENCY_SCAN");
                break;
              }
            }
          }
        }
      }
    }

    lastScrapedOptionsCount = options.length;
    const activePriceToBind = activeDomPriceObj
      ? activeDomPriceObj.amount
      : (options.length === 1 ? options[0].amount : null);
    lastScrapedActivePrice = activePriceToBind;

    // Bind active buy-box price to non-Steam buttons so multi-variant switches update the button's locked price
    if (!hostname.includes("steampowered.com") && activePriceToBind) {
      interceptedButtons.forEach((btn) => {
        btn.setAttribute("data-parentguard-amount", activePriceToBind.toFixed(2));
        if (!btn.getAttribute("data-parentguard-title") && cleanPageTitle) {
          btn.setAttribute("data-parentguard-title", cleanPageTitle);
        }
      });
    }

    const effectiveTitle = cleanPageTitle || document.title || "";
    const titleLooksGeneric = isGenericStoreBrandTitle(effectiveTitle, hostname);
    let productConfidence = "LOW";
    if (options.length > 0 && !titleLooksGeneric) {
      if (
        productExtractionSource === "STEAM_BOXES" ||
        productExtractionSource === "BUY_BOX_SELECTOR" ||
        productExtractionSource === "JSON_LD"
      ) {
        productConfidence = "HIGH";
      } else if (productExtractionSource === "OPENGRAPH_META") {
        productConfidence = "MEDIUM";
      }
    }

    const baseProductResult = {
      domain: hostname,
      url: canonicalUrl,
      pageTitle: effectiveTitle,
      defaultCategory: defaultCategory,
      isCartOrCheckout: false,
      extractionConfidence: productConfidence,
      extractionSource: productExtractionSource,
      storeCartUrl: discoverStoreCartUrl(),
      activePrice: activePriceToBind,
      options: options
    };

    const cachedAi = getFreshAiContextForCurrentUrl(canonicalUrl);
    return cachedAi ? mergeAiExtractionIntoPageResult(baseProductResult, cachedAi) : baseProductResult;
  }

  window.__PARENTGUARD_EXTRACT_PRODUCTS__ = extractPageProducts;

  // ============================================================================
  // LAYER 3: COMPACT VISIBLE SNAPSHOT BUILDER & AI EXTRACTION MERGE HELPERS
  // ============================================================================
  const AI_CONTEXT_TTL_MS = 5 * 60 * 1000;
  let lastAiContext = null;

  function isExtensionContextValid() {
    try {
      return (
        typeof chrome !== "undefined" &&
        Boolean(chrome && chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local)
      );
    } catch (_) {
      return false;
    }
  }

  function getFreshAiContextForCurrentUrl(canonicalUrl) {
    if (!lastAiContext || !lastAiContext.data) return null;
    if (Date.now() - lastAiContext.fetchedAt > AI_CONTEXT_TTL_MS) {
      lastAiContext = null;
      return null;
    }
    const targetUrl = String(canonicalUrl || getCanonicalProductUrl(window.location.href)).toLowerCase();
    if (String(lastAiContext.url || "").toLowerCase() !== targetUrl) {
      return null;
    }
    return lastAiContext.data;
  }

  const SNAPSHOT_EXCLUDED_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "SVG",
    "IFRAME",
    "CANVAS",
    "TEMPLATE",
    "HEAD",
    "META",
    "LINK",
    "NAV",
    "FOOTER",
    "HEADER",
    "INPUT",
    "TEXTAREA",
    "SELECT",
    "OPTION"
  ]);

  function isExcludedSnapshotElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (SNAPSHOT_EXCLUDED_TAGS.has(tag)) return true;

    if (el.id === "parentguard-capture-toast" || el.id === "parentguard-barrier-root") {
      return true;
    }
    if (el.classList && (el.classList.contains("parentguard-in-place-shield") || el.classList.contains("parentguard-capture-toast"))) {
      return true;
    }
    if (typeof el.getAttribute === "function") {
      if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("hidden")) {
        return true;
      }
      if (String(el.getAttribute("contenteditable") || "").toLowerCase() === "true") {
        return true;
      }
    }

    try {
      if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        const style = window.getComputedStyle(el);
        if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) {
          return true;
        }
      }
    } catch (_) {}

    return false;
  }

  function hasExcludedSnapshotAncestor(node, stopRoot) {
    let cur = node && node.nodeType === Node.ELEMENT_NODE ? node : (node ? node.parentElement : null);
    while (cur && cur !== stopRoot) {
      if (isExcludedSnapshotElement(cur)) return true;
      cur = cur.parentElement;
    }
    if (stopRoot && isExcludedSnapshotElement(stopRoot)) return true;
    return false;
  }

  function scrubClientSidePii(rawText) {
    if (!rawText) return "";
    return String(rawText)
      .replace(/\b(?:\d[ -]*?){13,19}\b/g, "[REDACTED]")
      .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, "[REDACTED]");
  }

  function collectSnapshotLinesFromContainer(rootEl, seenLines, outputLines, maxChars, state) {
    if (!rootEl || state.length >= maxChars) return;
    if (isExcludedSnapshotElement(rootEl)) return;

    const showText = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4;
    if (typeof document.createTreeWalker !== "function") return;

    const walker = document.createTreeWalker(rootEl, showText);
    let current = walker.nextNode();
    while (current && state.length < maxChars) {
      const parentEl = current.parentElement;
      if (parentEl && !hasExcludedSnapshotAncestor(parentEl, null)) {
        const cleaned = String(current.nodeValue || "").replace(/\s+/g, " ").trim();
        if (cleaned.length >= 1) {
          const dedupeKey = cleaned.toLowerCase();
          if (!seenLines.has(dedupeKey)) {
            seenLines.add(dedupeKey);
            outputLines.push(cleaned);
            state.length += cleaned.length + 1;
          }
        }
      }
      current = walker.nextNode();
    }
  }

  function buildCompactVisibleSnapshot(maxChars = 2500) {
    const cap = Math.max(200, Math.min(2500, Number(maxChars) || 2500));
    const seenLines = new Set();
    const outputLines = [];
    const state = { length: 0 };

    // 1. Prioritize high-signal commerce summary / checkout / cart / price containers first
    const prioritySelectors = [
      "[class*='order-summary' i], [class*='cart-summary' i], [class*='checkout-summary' i], [id*='order-summary' i], [id*='cart-summary' i]",
      "[class*='summary' i], [class*='grand-total' i], [class*='order-total' i], [class*='cart-total' i], [class*='total' i]",
      "[class*='checkout' i], [class*='cart' i], [class*='basket' i], [class*='buybox' i], [class*='product-detail' i], [class*='product-info' i]",
      "main, [role='main'], article"
    ];

    for (const sel of prioritySelectors) {
      if (state.length >= cap) break;
      try {
        const nodes = document.querySelectorAll(sel);
        for (const node of nodes) {
          if (state.length >= cap) break;
          collectSnapshotLinesFromContainer(node, seenLines, outputLines, cap, state);
        }
      } catch (_) {}
    }

    // 2. Fall back to document.body if still under cap
    if (state.length < cap && document.body) {
      collectSnapshotLinesFromContainer(document.body, seenLines, outputLines, cap, state);
    }

    const joined = scrubClientSidePii(outputLines.join("\n")).trim();
    return joined.length > cap ? joined.slice(0, cap).trim() : joined;
  }

  function buildAiExtractionRequestPayload(extraction) {
    const hostname = window.location.hostname || "";
    const isCart = extraction && typeof extraction.isCartOrCheckout === "boolean"
      ? extraction.isCartOrCheckout
      : isDedicatedCartOrCheckoutPage();
    const currencyHint =
      (extraction && extraction.cartCurrency) ||
      (extraction && Array.isArray(extraction.options) && extraction.options[0] && extraction.options[0].currency) ||
      inferTldCurrency(hostname) ||
      null;

    return {
      url: getCanonicalProductUrl(window.location.href),
      hostname: hostname,
      pageTitle: (document.title || "").trim().slice(0, 200),
      pageModeHint: isCart ? "CART" : "PRODUCT",
      currencyHint: currencyHint,
      visibleSnapshot: buildCompactVisibleSnapshot(2500)
    };
  }

  function mergeAiExtractionIntoPageResult(baseExtraction, aiData, forceMerge = false) {
    if (!baseExtraction || !aiData) return baseExtraction;
    if (baseExtraction.isCartEmptyDetected) return baseExtraction;
    if (!forceMerge && baseExtraction.extractionConfidence !== "LOW") return baseExtraction;

    const grandTotal = typeof aiData.grandTotal === "number" ? aiData.grandTotal : parseFloat(aiData.grandTotal);
    if (isNaN(grandTotal) || grandTotal < 0.01) return baseExtraction;

    const normalizedTotal = Number(grandTotal.toFixed(2));
    const currency = String(
      aiData.currency || baseExtraction.cartCurrency || inferTldCurrency(baseExtraction.domain) || "USD"
    ).trim().toUpperCase();
    const aiPageType = String(aiData.pageType || "").trim().toUpperCase();
    const isCartResult = Boolean(baseExtraction.isCartOrCheckout || aiPageType === "CART" || aiPageType === "CHECKOUT");

    const aiItems = Array.isArray(aiData.items)
      ? aiData.items
          .filter((it) => it && it.title && String(it.title).trim())
          .map((it) => {
            const unitPrice = typeof it.unitPrice === "number" ? it.unitPrice : parseFloat(it.unitPrice);
            const qty = typeof it.quantity === "number" && it.quantity > 0 ? Math.round(it.quantity) : 1;
            return {
              title: cleanStoreTitle(String(it.title)),
              amount: !isNaN(unitPrice) && unitPrice > 0 ? Number((unitPrice * qty).toFixed(2)) : null,
              unitPrice: !isNaN(unitPrice) && unitPrice > 0 ? Number(unitPrice.toFixed(2)) : null,
              quantity: qty,
              currency: currency,
              productUrl: null
            };
          })
      : [];

    if (isCartResult) {
      const existingRows = Array.isArray(baseExtraction.cartItems) ? baseExtraction.cartItems : [];
      let mergedCartItems = existingRows.length > 0 ? existingRows : aiItems;
      if (mergedCartItems.length === 0 && aiData.productOrCartTitle) {
        mergedCartItems = [
          {
            title: cleanStoreTitle(String(aiData.productOrCartTitle)),
            amount: normalizedTotal,
            quantity: typeof aiData.selectedItemCount === "number" && aiData.selectedItemCount > 0 ? aiData.selectedItemCount : 1,
            currency: currency,
            productUrl: null
          }
        ];
      }
      const itemCount =
        typeof aiData.selectedItemCount === "number" && aiData.selectedItemCount > 0
          ? aiData.selectedItemCount
          : mergedCartItems.length;

      return {
        ...baseExtraction,
        isCartOrCheckout: true,
        pageTitle: aiData.productOrCartTitle ? cleanStoreTitle(String(aiData.productOrCartTitle)) : baseExtraction.pageTitle,
        cartTotal: normalizedTotal,
        cartCurrency: currency,
        cartItems: mergedCartItems,
        selectedItemCount: itemCount,
        extractionConfidence: "HIGH",
        extractionSource: "GEMINI_AI",
        aiVerified: true,
        aiCached: Boolean(aiData.cached),
        aiConfidence: typeof aiData.confidence === "number" ? aiData.confidence : null
      };
    }

    const resolvedTitle = cleanStoreTitle(
      aiData.productOrCartTitle ||
      (aiItems[0] && aiItems[0].title) ||
      baseExtraction.pageTitle ||
      document.title ||
      "Store Item"
    );

    const aiOption = {
      id: "opt_ai_1",
      kind: "PRODUCT",
      title: resolvedTitle,
      amount: normalizedTotal,
      currency: currency,
      discountPct: null,
      originalPrice: null,
      productUrl: baseExtraction.url || getCanonicalProductUrl(window.location.href),
      category: baseExtraction.defaultCategory || inferMerchantCategory(baseExtraction.domain)
    };

    return {
      ...baseExtraction,
      isCartOrCheckout: false,
      pageTitle: resolvedTitle,
      activePrice: normalizedTotal,
      options: [aiOption],
      extractionConfidence: "HIGH",
      extractionSource: "GEMINI_AI",
      aiVerified: true,
      aiCached: Boolean(aiData.cached),
      aiConfidence: typeof aiData.confidence === "number" ? aiData.confidence : null
    };
  }

  // Silent Add-to-Cart Capture Engine & Cart Ledger
  const CART_LEDGER_STORAGE_KEY_PREFIX = "parentguard_cart_ledger";

  async function getCartLedgerStorageKey() {
    if (!isExtensionContextValid()) {
      return `${CART_LEDGER_STORAGE_KEY_PREFIX}_guest`;
    }
    try {
      const stored = await chrome.storage.local.get(["childEmail", "parentguard_session"]);
      const email =
        (stored && stored.childEmail) ||
        (stored && stored.parentguard_session && stored.parentguard_session.email);
      if (email) {
        return `${CART_LEDGER_STORAGE_KEY_PREFIX}_${String(email).trim().toLowerCase()}`;
      }
    } catch (_) {}
    return `${CART_LEDGER_STORAGE_KEY_PREFIX}_guest`;
  }

  function escapeHtmlText(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showCaptureToast(title, amount, currency) {
    try {
      const existing = document.getElementById("parentguard-capture-toast");
      if (existing) existing.remove();

      const toast = document.createElement("div");
      toast.id = "parentguard-capture-toast";
      toast.className = "parentguard-capture-toast";
      const sym = currency === "LKR" ? "Rs. " : (currency === "EUR" ? "\u20AC" : (currency === "GBP" ? "\u00A3" : "$"));
      const amtStr = amount ? ` (${sym}${Number(amount).toFixed(2)})` : "";
      const rawTitle = title || "Item";
      const shortTitle = rawTitle.length > 34 ? rawTitle.substring(0, 32) + "..." : rawTitle;

      toast.innerHTML = `
        <div class="pg-toast-header">
          <span class="pg-toast-badge">PARENTGUARD</span>
          <span class="pg-toast-tag">CART CAPTURE</span>
        </div>
        <div class="pg-toast-body">
          <span class="pg-toast-title">${escapeHtmlText(shortTitle)}${amtStr}</span>
          <span class="pg-toast-sub">Saved product link for Cart Request</span>
        </div>
      `;

      document.body.appendChild(toast);
      setTimeout(() => {
        if (toast && toast.parentElement) {
          toast.classList.add("fade-out");
          setTimeout(() => toast.remove(), 350);
        }
      }, 2600);
    } catch (_) {}
  }

  async function recordCartLedgerItem(item) {
    if (!item || !item.domain) return;
    if (!isExtensionContextValid()) return;
    try {
      const storageKey = await getCartLedgerStorageKey();
      const res = await chrome.storage.local.get([storageKey]);
      let ledger = Array.isArray(res[storageKey]) ? res[storageKey] : [];

      const cleanItemUrl = getCanonicalProductUrl(item.productUrl || window.location.href);
      const cleanItemTitle = cleanStoreTitle(item.title || document.title || "Store Item");
      const normItemTitle = normalizeEditionTitle(cleanItemTitle);
      const itemRootDomain = getRootStoreDomain(item.domain || window.location.hostname);

      // Match existing entry only when BOTH the root store domain/URL AND normalized edition title match,
      // so distinct editions/DLCs added on the same page are preserved individually.
      const existingIdx = ledger.findIndex((i) => {
        if (getRootStoreDomain(i.domain) !== itemRootDomain) return false;
        const normExisting = normalizeEditionTitle(i.title || "");
        const titleMatches = normExisting && normItemTitle && normExisting === normItemTitle;
        const urlMatches =
          i.productUrl &&
          cleanItemUrl &&
          i.productUrl.toLowerCase() === cleanItemUrl.toLowerCase();
        return titleMatches && (urlMatches || !i.productUrl || !cleanItemUrl);
      });

      const entry = {
        id: "cart_item_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
        title: cleanItemTitle,
        amount: typeof item.amount === "number" && !isNaN(item.amount) ? Number(item.amount.toFixed(2)) : null,
        currency: item.currency || "USD",
        productUrl: cleanItemUrl,
        domain: itemRootDomain,
        addedAt: Date.now()
      };

      if (existingIdx >= 0) {
        ledger[existingIdx] = { ...ledger[existingIdx], ...entry, id: ledger[existingIdx].id };
      } else {
        ledger.push(entry);
      }

      const now = Date.now();
      ledger = ledger.filter((i) => !i.addedAt || (now - i.addedAt < 48 * 3600 * 1000));

      await chrome.storage.local.set({ [storageKey]: ledger });
      showCaptureToast(entry.title, entry.amount, entry.currency);
    } catch (e) {
      console.warn("[ParentGuard] Failed to save cart ledger item:", e);
    }
  }

  let lastCaptureTs = 0;

  function captureCurrentProductFromElement(triggerEl) {
    const now = Date.now();
    if (now - lastCaptureTs < 400) return;
    lastCaptureTs = now;

    const container = triggerEl && triggerEl.closest
      ? triggerEl.closest(".game_area_purchase_game, form, .product-form, [class*='product' i], main, article") || document.body
      : document.body;

    const pageExtraction = extractPageProducts();
    const hostname = window.location.hostname || "";
    const tldCurrency = inferTldCurrency(hostname);

    let priceObj = extractActivePriceFromBox(container, tldCurrency);
    if (!priceObj && pageExtraction && pageExtraction.activePrice) {
      const optCur =
        pageExtraction.options && pageExtraction.options[0] && pageExtraction.options[0].currency
          ? pageExtraction.options[0].currency
          : tldCurrency || "USD";
      priceObj = { amount: pageExtraction.activePrice, currency: optCur };
    } else if (!priceObj && pageExtraction && pageExtraction.options && pageExtraction.options.length > 0) {
      priceObj = {
        amount: pageExtraction.options[0].amount,
        currency: pageExtraction.options[0].currency || tldCurrency || "USD"
      };
    }

    let title = triggerEl && triggerEl.getAttribute ? triggerEl.getAttribute("data-parentguard-title") : null;
    if (!title && container && container !== document.body) {
      const containerH1 = container.querySelector(
        "h1, h2, .game_area_purchase_game_dropdown_selection, [class*='pdp-mod-product-badge-title' i]"
      );
      if (containerH1) {
        title = (containerH1.textContent || "").replace(/^Buy\s+/i, "").trim();
      }
    }
    if (!title && pageExtraction && pageExtraction.pageTitle) {
      title = pageExtraction.pageTitle;
    }
    if (!title) {
      title = document.title || "Store Item";
    }

    recordCartLedgerItem({
      title: cleanStoreTitle(title),
      amount: priceObj ? priceObj.amount : null,
      currency: priceObj ? priceObj.currency : (tldCurrency || "USD"),
      productUrl: getCanonicalProductUrl(window.location.href),
      domain: getRootStoreDomain(hostname)
    });
  }

  function handleSilentAddToCartCapture(e) {
    if (isDedicatedCartOrCheckoutPage()) return;

    const target = e.target;
    if (!target || !target.closest) return;

    // Support native buttons, links, inputs, AND custom React/Vue div/span Add-to-Cart or Buy-Now navigation buttons
    const btn = target.closest(
      "button, a, input[type='button'], input[type='submit'], [role='button'], .btn_addtocart, [id*='add-to-cart' i], [class*='add-to-cart' i], [class*='addtocart' i], [class*='pdp-button' i], [id*='buy-now' i], [class*='buy-now' i]"
    );

    if (!btn) return;
    if (isInsideSlideOutCartDrawer(btn)) return;
    if (!isAddToCartButton(btn) && !isProductBuyNowCaptureTrigger(btn)) return;

    captureCurrentProductFromElement(btn);
  }

  function handleSilentFormSubmitCapture(e) {
    if (isDedicatedCartOrCheckoutPage()) return;
    const form = e.target;
    if (!form || !form.getAttribute) return;
    const action = String(form.getAttribute("action") || "").toLowerCase();
    if (action.includes("/cart/add") || action.includes("add-to-cart") || action.includes("route=checkout/cart/add")) {
      captureCurrentProductFromElement(form);
    }
  }

  document.addEventListener("click", handleSilentAddToCartCapture, true);
  document.addEventListener("submit", handleSilentFormSubmitCapture, true);

  // Patterns for Add-to-Cart Buttons (Freely clickable; triggers Silent Cart Capture)
  const ADD_TO_CART_PATTERNS = [
    /\badd\s+to\s+(shopping\s+|my\s+)?(cart|bag|basket|trolley)\b/i,
    /\bin\s*cart\b/i,
    /^\+\s*cart$/i
  ];

  // Patterns for Product-Page Buy Now Navigation (Freely clickable; triggers Silent Capture — payment is locked on the checkout/payment page)
  const PRODUCT_BUY_NOW_PATTERNS = [
    /\bbuy\s+(it\s+)?now\b/i
  ];

  // Patterns for True Direct Immediate-Payment Buttons on Product Pages (Charges/pays immediately without checkout page; LOCKED until approved)
  const INSTANT_BUY_PATTERNS = [
    /\bpay\s+now\b/i,
    /\binstant\s+(checkout|purchase|pay)\b/i,
    /\b1[-\s]?click\s+(buy|checkout|pay)\b/i
  ];

  // Patterns strictly excluded from locking/capture (Wishlists, Demos, Free items, Navigation)
  const PRODUCT_EXCLUSION_PATTERNS = [
    /\bwishlist\b/i,
    /\bfollow\b/i,
    /\bignore\b/i,
    /\bshare\b/i,
    /\bdownload(\s+demo)?\b/i,
    /\badd\s+to\s+library\b/i,
    /\bplay\s+(now|game|for\s+free)\b/i,
    /\bview\s+(my\s+)?(cart|bag|basket|queue)\b/i,
    /\bcontinue\s+shopping\b/i,
    /\bremove(\s+all\s+items)?\b/i,
    /\bcompare\s+editions\b/i,
    /\bmore\s+info\b/i,
    /\bsign\s+in\b/i,
    /\blog\s*in\b/i,
    /\binstall\s+steam\b/i
  ];

  // Patterns for Cart / Checkout / Order-Confirmation / Payment Gate Buttons (Locked Fail-Closed until verified)
  const CART_PAYMENT_GATE_PATTERNS = [
    /\bcontinue\s+to\s+(payment|checkout|shipping|delivery|billing|pay)\b/i,
    /\bproceed\s+to\s+(checkout|payment|pay)\b/i,
    /\bgo\s+to\s+(checkout|payment)\b/i,
    /\bcheck\s*out(\s*\(\d+\)|\s+now)?\b/i,
    /\bcheckout\b/i,
    /\bpay\s+(now|with\s+(card|bank|visa|mastercard|paypal|wallet)|\$|rs\.?|lkr|usd|eur|gbp)/i,
    /\bconfirm\s+(and|&)\s+pay\b/i,
    /\bplace\s+(your\s+)?order\b/i,
    /\bconfirm\s+order\b/i,
    /\bcomplete\s+(purchase|order|payment)\b/i,
    /\bsubmit\s+(order|payment)\b/i,
    /\bmake\s+payment\b/i,
    /\bpurchase\s+(for\s+myself|as\s+a\s+gift)\b/i
  ];

  function isInsideSlideOutCartDrawer(element) {
    if (!element || !element.closest) return false;
    return Boolean(
      element.closest(
        "#CartDrawer, [id*='cart-drawer' i], [class*='cart-drawer' i], [class*='mini-cart' i], [class*='side-cart' i], [class*='drawer__cart' i], [role='dialog'][aria-label*='cart' i], [role='dialog'][aria-label*='bag' i]"
      )
    );
  }

  function extractButtonSignals(element, allowCustomDivSpan) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return null;
    const tagName = element.tagName.toUpperCase();
    const role = (element.getAttribute ? element.getAttribute("role") : "") || "";
    const isClickableTag =
      tagName === "BUTTON" ||
      tagName === "A" ||
      tagName === "INPUT" ||
      role.toLowerCase() === "button" ||
      (allowCustomDivSpan && (tagName === "DIV" || tagName === "SPAN"));
    if (!isClickableTag) return null;

    const visibleText = (element.textContent || "").replace(/\s+/g, " ").trim();
    const rawVal = element.value || (element.getAttribute ? element.getAttribute("value") : "");
    const inputVal = tagName === "INPUT" && rawVal ? String(rawVal).replace(/\s+/g, " ").trim() : "";
    const ariaLabel = (element.getAttribute ? element.getAttribute("aria-label") : "") || "";
    const titleAttr = (element.getAttribute ? element.getAttribute("title") : "") || "";

    const labels = [visibleText, inputVal, ariaLabel, titleAttr]
      .map((s) => String(s).trim())
      .filter((s) => s.length > 0 && s.length <= 90);

    return {
      labels,
      id: (element.id || (element.getAttribute ? element.getAttribute("id") : "") || "").toLowerCase(),
      nameAttr: String((element.getAttribute ? element.getAttribute("name") : "") || "").toLowerCase(),
      className: typeof element.className === "string" ? element.className.toLowerCase() : "",
      href: String((element.getAttribute ? element.getAttribute("href") : "") || "").toLowerCase()
    };
  }

  function isAddToCartButton(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (isDedicatedCartOrCheckoutPage()) return false;

    if (
      element.closest &&
      element.closest("#parentguard-barrier-root, header, nav, footer, #global_header, .demo_above_purchase")
    ) {
      return false;
    }

    const sig = extractButtonSignals(element, true);
    if (!sig) return false;

    if (sig.labels.some((lbl) => PRODUCT_EXCLUSION_PATTERNS.some((rx) => rx.test(lbl)))) {
      return false;
    }

    if (sig.labels.some((lbl) => ADD_TO_CART_PATTERNS.some((rx) => rx.test(lbl)))) {
      return true;
    }

    if (
      sig.labels.some((lbl) => INSTANT_BUY_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.labels.some((lbl) => PRODUCT_BUY_NOW_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.id === "buy-now-button"
    ) {
      return false;
    }

    return (
      sig.id === "add-to-cart-button" ||
      sig.nameAttr === "submit.add-to-cart" ||
      sig.nameAttr === "add" ||
      sig.nameAttr === "add-to-cart" ||
      sig.className.includes("btn_addtocart") ||
      sig.className.includes("add-to-cart") ||
      sig.className.includes("add_to_cart") ||
      sig.className.includes("addtocart") ||
      sig.href.includes("javascript:addtocart") ||
      sig.href.includes("javascript:addbundletocart")
    );
  }

  function isProductBuyNowCaptureTrigger(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (isDedicatedCartOrCheckoutPage()) return false;

    if (
      element.closest &&
      element.closest("#parentguard-barrier-root, header, nav, footer, #global_header, .demo_above_purchase")
    ) {
      return false;
    }

    const sig = extractButtonSignals(element, true);
    if (!sig) return false;
    if (sig.labels.some((lbl) => PRODUCT_EXCLUSION_PATTERNS.some((rx) => rx.test(lbl)))) return false;

    return (
      sig.labels.some((lbl) => PRODUCT_BUY_NOW_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.id === "buy-now-button"
    );
  }

  // Direct Immediate-Payment buttons on Product Pages (Pay Now, 1-Click Buy/Pay, Instant Checkout):
  // Standard "Add to Cart" AND "Buy Now" (which navigates to the locked checkout/payment page) stay UNLOCKED!
  function isInstantBuyButton(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (isDedicatedCartOrCheckoutPage()) return false;

    if (
      element.closest &&
      (element.closest("#parentguard-barrier-root, header, nav, footer, #global_header, .demo_above_purchase") ||
        (element.classList && element.classList.contains("parentguard-in-place-shield")))
    ) {
      return false;
    }

    // Never lock a wrapper container that holds inner <button>/<a>/<input> elements (e.g. a row wrapping both Buy Now and Add to Cart)
    const tagName = (element.tagName || "").toUpperCase();
    if (tagName !== "INPUT" && typeof element.querySelectorAll === "function") {
      const innerButtons = element.querySelectorAll("button, a, input[type='submit'], input[type='button']");
      if (innerButtons && innerButtons.length > 0) {
        for (const child of innerButtons) {
          if (child !== element) return false;
        }
      }
    }

    const sig = extractButtonSignals(element, false);
    if (!sig) return false;

    if (sig.labels.some((lbl) => PRODUCT_EXCLUSION_PATTERNS.some((rx) => rx.test(lbl)))) {
      return false;
    }

    // Never lock Add to Cart / Bag / Basket OR standard Buy Now navigation buttons
    if (
      sig.labels.some((lbl) => ADD_TO_CART_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.labels.some((lbl) => PRODUCT_BUY_NOW_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.id === "add-to-cart-button" ||
      sig.id === "buy-now-button" ||
      sig.nameAttr === "submit.add-to-cart" ||
      sig.nameAttr === "add" ||
      sig.nameAttr === "add-to-cart"
    ) {
      return false;
    }

    return sig.labels.some((lbl) => INSTANT_BUY_PATTERNS.some((rx) => rx.test(lbl)));
  }

  function isProductIngressButton(element) {
    if (isInsideSlideOutCartDrawer(element)) {
      return matchesCheckoutGateSignals(element);
    }
    return isInstantBuyButton(element);
  }

  function matchesProductIngressTextOrAttr(element) {
    return isProductIngressButton(element);
  }

  function matchesCheckoutGateSignals(element) {
    if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
    if (
      element.closest &&
      (element.closest("#parentguard-barrier-root, header, nav, footer, #global_header") ||
        (element.classList && element.classList.contains("parentguard-in-place-shield")))
    ) {
      return false;
    }

    // Never lock a wrapper container that holds inner interactive buttons (lock the actual clickable button instead)
    const tagName = (element.tagName || "").toUpperCase();
    if (tagName !== "INPUT" && typeof element.querySelectorAll === "function") {
      const innerInteractive = element.querySelectorAll(
        "button, a, input[type='submit'], input[type='button'], [role='button']"
      );
      if (innerInteractive && innerInteractive.length > 0) {
        for (const child of innerInteractive) {
          if (child !== element) return false;
        }
      }
    }

    // Avoid matching large container divs when checking custom React/Vue buttons (allow compact multi-span CTAs like "Checkout (2) Almost sold out!")
    if ((tagName === "DIV" || tagName === "SPAN") && element.children && element.children.length > 5) {
      return false;
    }

    const sig = extractButtonSignals(element, true);
    if (!sig) return false;

    if (sig.labels.some((lbl) => PRODUCT_EXCLUSION_PATTERNS.some((rx) => rx.test(lbl)))) {
      return false;
    }

    // Never treat Add-to-Cart buttons as payment gates
    if (
      sig.labels.some((lbl) => ADD_TO_CART_PATTERNS.some((rx) => rx.test(lbl))) ||
      sig.id === "add-to-cart-button" ||
      sig.nameAttr === "submit.add-to-cart" ||
      sig.nameAttr === "add-to-cart"
    ) {
      return false;
    }

    if (sig.labels.some((lbl) => CART_PAYMENT_GATE_PATTERNS.some((rx) => rx.test(lbl)))) {
      return true;
    }

    return (
      sig.nameAttr === "proceedtoretailcheckout" ||
      sig.nameAttr === "checkout" ||
      sig.id === "checkout" ||
      sig.className.includes("checkout-button")
    );
  }

  function isCartPaymentGateButton(element) {
    if (!isDedicatedCartOrCheckoutPage() && !isInsideSlideOutCartDrawer(element)) return false;
    return matchesCheckoutGateSignals(element);
  }

  // Helper: Check if a URL string contains a specific product path beyond just the domain root
  function hasSpecificProductPath(urlOrDomain) {
    if (!urlOrDomain) return false;
    try {
      const withScheme = /^https?:\/\//i.test(urlOrDomain) ? urlOrDomain : `https://${urlOrDomain}`;
      const parsed = new URL(withScheme);
      const path = parsed.pathname.replace(/\/+$/, "");
      return path.length > 1;
    } catch (_) {
      return String(urlOrDomain).includes("/");
    }
  }

  /**
   * Helper: Parse Multi-Item Combo Approval into individual approved sub-items
   * (e.g. itemName: "007 First Light ($19.99) + Sea of Thieves 2026 Edition ($8.39)"
   *  with note: "...[CART_LINKS]url1|url2[/CART_LINKS]")
   */
  function parseComboApprovalSubItems(approvedReq) {
    if (!approvedReq || !approvedReq.itemName || !String(approvedReq.itemName).includes(" + ")) {
      return [];
    }
    const linkMatch = String(approvedReq.note || "").match(/\[CART_LINKS\]([\s\S]*?)\[\/CART_LINKS\]/i);
    const links = linkMatch && linkMatch[1]
      ? linkMatch[1].split("|").map((u) => u.trim()).filter(Boolean)
      : [];

    const segments = String(approvedReq.itemName)
      .split(/\s+\+\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (segments.length <= 1) return [];

    return segments.map((seg, idx) => {
      const priceParenMatch = seg.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
      const rawTitle = priceParenMatch ? priceParenMatch[1].trim() : seg;
      const parsedPrice = priceParenMatch ? parsePriceText(priceParenMatch[2], approvedReq.currency) : null;
      return {
        title: cleanStoreTitle(rawTitle),
        normTitle: normalizeEditionTitle(rawTitle),
        amount: parsedPrice ? parsedPrice.amount : null,
        productUrl: links[idx] || null
      };
    });
  }

  /**
   * Strict Edition, Price & URL Matcher (Supports both Single-Product Approvals & Saved Combo Approvals):
   * - Requires button price (`data-parentguard-amount`) to exist and match the approved item/sub-item price within $0.02
   * - If the approved request (or combo sub-item) specifies a product page path, requires `currentPageUrl` to match that path
   * - Uses exact normalized title matching rather than loose substring containment
   */
  function doesProductButtonMatchApproval(button, approvedReq, currentPageUrl, currentPageTitle) {
    if (!button || !approvedReq || approvedReq.status !== "APPROVED") return false;

    const btnAmtStr = button.getAttribute ? button.getAttribute("data-parentguard-amount") : null;
    const btnAmt = btnAmtStr ? parseFloat(btnAmtStr) : NaN;
    if (isNaN(btnAmt) || btnAmt <= 0) {
      return false;
    }

    const cleanPageUrl = getCanonicalProductUrl(currentPageUrl).toLowerCase();
    const pageBase = cleanPageUrl.split("?")[0];
    const btnTitleNorm = normalizeEditionTitle(button.getAttribute ? (button.getAttribute("data-parentguard-title") || "") : "");
    const pageTitleNorm = normalizeEditionTitle(currentPageTitle || "");

    // --- CASE A: Multi-Item Combo Approval from SAVED Cart ---
    const comboSubItems = parseComboApprovalSubItems(approvedReq);
    if (comboSubItems.length > 1) {
      return comboSubItems.some((sub) => {
        if (typeof sub.amount !== "number" || isNaN(sub.amount) || Math.abs(btnAmt - sub.amount) >= 0.02) {
          return false;
        }
        if (sub.productUrl && hasSpecificProductPath(sub.productUrl)) {
          const subBase = getCanonicalProductUrl(sub.productUrl).toLowerCase().split("?")[0];
          if (pageBase !== subBase) return false;
        }
        if (btnTitleNorm && sub.normTitle) {
          return btnTitleNorm === sub.normTitle;
        }
        if (pageTitleNorm && sub.normTitle) {
          return pageTitleNorm === sub.normTitle;
        }
        return Boolean(sub.productUrl);
      });
    }

    // --- CASE B: Single-Product Approval ---
    const approvedAmount = Number(approvedReq.amount);
    if (isNaN(approvedAmount) || approvedAmount <= 0 || Math.abs(btnAmt - approvedAmount) >= 0.02) {
      return false;
    }

    const cleanReqSite = getCanonicalProductUrl(approvedReq.siteDomain || "").toLowerCase();
    const reqHasPath = hasSpecificProductPath(approvedReq.siteDomain);

    let urlPathMatches = false;
    if (reqHasPath) {
      const reqBase = cleanReqSite.split("?")[0];
      urlPathMatches = pageBase === reqBase;
      if (!urlPathMatches) {
        return false;
      }
    }

    const reqTitleNorm = normalizeEditionTitle(approvedReq.itemName || "");

    if (btnTitleNorm && reqTitleNorm) {
      return btnTitleNorm === reqTitleNorm;
    }

    if (urlPathMatches) {
      return true;
    }

    if (pageTitleNorm && reqTitleNorm) {
      return pageTitleNorm === reqTitleNorm;
    }

    return false;
  }

  // Helper: Check if an approval is recent (within 24 hours) for active cart checkout
  function isRecentActiveApproval(req) {
    if (!req || req.status !== "APPROVED") return false;
    const ts = req.decidedAt || req.createdAt;
    if (!ts) return true;
    try {
      const decidedMs = new Date(ts).getTime();
      if (isNaN(decidedMs)) return true;
      const ageMs = Date.now() - decidedMs;
      return ageMs < 1000 * 60 * 60 * 24; // 24-hour active checkout window
    } catch (_) {
      return true;
    }
  }

  window.__PARENTGUARD_PRODUCT_UTILS__ = {
    parsePriceText,
    inferTldCurrency,
    getRootStoreDomain,
    collectStitchedNonStrikeText,
    extractActivePriceFromBox,
    extractCartTotalWithMeta,
    extractCartTotal,
    extractLiveCartItems,
    isGenericStoreBrandTitle,
    cleanStoreTitle,
    normalizeEditionTitle,
    isSingleProductDetailPath,
    isCartOrCheckoutPath,
    hasStructuralCartOrCheckoutSignals,
    isDedicatedCartOrCheckoutPage,
    getCanonicalProductUrl,
    parseComboApprovalSubItems,
    doesProductButtonMatchApproval,
    doesLiveCartMatchApproval,
    isProductIngressButton,
    isAddToCartButton,
    isProductBuyNowCaptureTrigger,
    isInstantBuyButton,
    matchesCheckoutGateSignals,
    isCartPaymentGateButton,
    isRecentActiveApproval,
    getCartLedgerStorageKey,
    isExtensionContextValid,
    buildCompactVisibleSnapshot,
    buildAiExtractionRequestPayload,
    mergeAiExtractionIntoPageResult,
    isNonCommerceExcludedUrl,
    hasCommercePageSignals,
    getPerfModeState: () => ({ ...perfModeState })
  };

  if (window.__PARENTGUARD_CONTENT_INITIALIZED__) {
    if (typeof verifyAndUnlockApprovedButtons === "function") {
      verifyAndUnlockApprovedButtons();
    }
    return;
  }
  window.__PARENTGUARD_CONTENT_INITIALIZED__ = true;

  let verifiedDomainApprovals = [];
  let lastLockCurrencyCode = inferTldCurrency(window.location.hostname || "") || "USD";

  function formatProductLockLabel(amountStr, currencyCode) {
    const num = parseFloat(amountStr || "");
    const cur = (currencyCode || lastLockCurrencyCode || "USD").toUpperCase();
    const sym = cur === "LKR" ? "Rs. " : (cur === "EUR" ? "\u20AC" : (cur === "GBP" ? "\u00A3" : (cur === "INR" ? "\u20B9" : "$")));
    return !isNaN(num) && num > 0
      ? `[ LOCKED (${sym}${num.toFixed(2)}) — ASK PARENT ]`
      : "[ LOCKED — ASK PARENT ]";
  }

  function handleBlockedAuxEvent(e) {
    if (typeof chrome !== "undefined" && (!chrome.runtime || !chrome.runtime.id)) {
      return;
    }
    const btn = e.currentTarget;
    if (btn && btn.getAttribute("data-parentguard-unlocked") === "true" && verifiedDomainApprovals.length > 0) {
      return;
    }
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  // Intercept and Lock a Product Ingress Button (or Cart Button exceeding approved limit)
  function interceptButton(button, defaultAmount, customShieldLabel) {
    if (!button) return;

    if (!button.getAttribute("data-parentguard-amount") && defaultAmount) {
      button.setAttribute("data-parentguard-amount", Number(defaultAmount).toFixed(2));
    }

    const amtAttr = button.getAttribute("data-parentguard-amount");

    if (interceptedButtons.has(button)) {
      if (button.getAttribute("data-parentguard-unlocked") !== "true") {
        const shield = button.parentElement ? button.parentElement.querySelector(".parentguard-in-place-shield") : null;
        if (shield) {
          shield.textContent = customShieldLabel || formatProductLockLabel(amtAttr);
        }
      }
      return;
    }

    interceptedButtons.add(button);

    const currentHref = button.getAttribute("href");
    if (currentHref && /^javascript:/i.test(currentHref)) {
      button.setAttribute("data-parentguard-orig-href", currentHref);
      button.setAttribute("href", "javascript:void(0);");
    }

    button.classList.add("parentguard-locked-btn");
    button.setAttribute("data-parentguard-intercepted", "true");
    button.setAttribute("data-parentguard-locked", "true");
    button.setAttribute("data-parentguard-unlocked", "false");

    // Capture click, pointerdown, mousedown, and keyboard activation so events never leak to parent wrappers
    button.addEventListener("click", handleBlockedClick, true);
    button.addEventListener("mousedown", handleBlockedAuxEvent, true);
    button.addEventListener("pointerdown", handleBlockedAuxEvent, true);
    button.addEventListener("keydown", handleBlockedAuxEvent, true);

    const container = button.parentElement;
    if (container && !container.querySelector(".parentguard-in-place-shield")) {
      const shield = document.createElement("div");
      shield.className = "parentguard-in-place-shield";
      shield.textContent = customShieldLabel || formatProductLockLabel(amtAttr);
      container.insertBefore(shield, button.nextSibling);
    }

    const legacyBarrier = document.getElementById("parentguard-barrier-root");
    if (legacyBarrier) legacyBarrier.remove();
  }

  function doesCartTitleMatchApproved(liveTitle, approvedTitle) {
    const a = normalizeEditionTitle(liveTitle || "");
    const b = normalizeEditionTitle(approvedTitle || "");
    if (!a || !b) return false;
    if (a === b || a.includes(b) || b.includes(a)) return true;

    const wordsA = a.split(" ").filter((w) => w.length >= 3);
    const wordsB = b.split(" ").filter((w) => w.length >= 3);
    if (wordsA.length === 0 || wordsB.length === 0) return false;
    const overlap = wordsA.filter((w) => wordsB.includes(w));
    return overlap.length >= Math.min(2, Math.min(wordsA.length, wordsB.length));
  }

  function doesLiveCartMatchApproval(liveCartItems, approvedReq) {
    if (!approvedReq || approvedReq.status !== "APPROVED") return false;
    if (!Array.isArray(liveCartItems) || liveCartItems.length === 0) return true;

    const subItems = parseComboApprovalSubItems(approvedReq);
    const approvedTitles = subItems.length > 1
      ? subItems.map((s) => s.title)
      : [cleanStoreTitle(approvedReq.itemName || "")];

    return liveCartItems.every((cartItem) =>
      approvedTitles.some((appTitle) => doesCartTitleMatchApproved(cartItem.title, appTitle))
    );
  }

  // Click-Time Just-In-Time (JIT) Gate
  function handleBlockedClick(e) {
    if (typeof chrome !== "undefined" && (!chrome.runtime || !chrome.runtime.id)) {
      return;
    }
    const btn = e.currentTarget;

    if (btn && btn.getAttribute("data-parentguard-unlocked") === "true" && verifiedDomainApprovals.length > 0) {
      if (!isDedicatedCartOrCheckoutPage()) {
        const liveExtraction = extractPageProducts();
        if (liveExtraction && liveExtraction.activePrice && !window.location.hostname.includes("steampowered.com")) {
          btn.setAttribute("data-parentguard-amount", liveExtraction.activePrice.toFixed(2));
        }
        const stillMatches = verifiedDomainApprovals.some((req) =>
          doesProductButtonMatchApproval(btn, req, window.location.href, document.title)
        );
        if (stillMatches) {
          return; // Approved edition & live price verified! Allow adding to cart.
        }
        relockButton(btn);
      } else {
        // On /cart page, verify cart total AND live cart items match an active approval
        const cartTotalObj = extractCartTotal();
        const cachedAi = getFreshAiContextForCurrentUrl(getCanonicalProductUrl(window.location.href));
        const liveAmt =
          cartTotalObj && cartTotalObj.amount > 0
            ? cartTotalObj.amount
            : (cachedAi && typeof cachedAi.grandTotal === "number" && cachedAi.grandTotal > 0 ? cachedAi.grandTotal : 0);
        let liveCartItems = extractLiveCartItems();
        if (liveCartItems.length === 0 && cachedAi && Array.isArray(cachedAi.items) && cachedAi.items.length > 0) {
          liveCartItems = cachedAi.items
            .filter((it) => it && it.title)
            .map((it) => ({
              title: cleanStoreTitle(String(it.title)),
              amount: typeof it.unitPrice === "number" ? Number((it.unitPrice * (it.quantity || 1)).toFixed(2)) : null,
              currency: String(cachedAi.currency || lastLockCurrencyCode || "USD").toUpperCase(),
              productUrl: null
            }));
        }
        const latestApproval = verifiedDomainApprovals[0];
        const approvedCeiling = latestApproval ? Number(latestApproval.amount) || 0 : 0;
        const itemsMatch = doesLiveCartMatchApproval(liveCartItems, latestApproval);
        if (liveAmt > 0 && liveAmt <= approvedCeiling + 0.02 && itemsMatch) {
          return; // Positively verified within active approved ceiling and items!
        }
        let lockMsg = "[ LOCKED — OPEN PARENTGUARD EXTENSION TO REQUEST CART ]";
        if (!itemsMatch && latestApproval) {
          lockMsg = "[ UNAPPROVED ITEM IN CART — REQUEST APPROVAL ]";
        } else if (liveAmt > 0 && approvedCeiling > 0) {
          lockMsg = `[ CART ($${liveAmt.toFixed(2)}) EXCEEDS APPROVED ($${approvedCeiling.toFixed(2)}) — REMOVE EXTRA ITEMS ]`;
        }
        relockButton(btn, lockMsg);
      }
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function unlockButtonWithProof(button, verifiedRequest, customLabel) {
    if (!button) return;

    button.setAttribute("data-parentguard-unlocked", "true");
    button.setAttribute("data-parentguard-locked", "false");
    button.classList.remove("parentguard-locked-btn");
    button.classList.add("parentguard-unlocked-btn");
    button.disabled = false;

    const origHref = button.getAttribute("data-parentguard-orig-href");
    if (origHref) {
      button.setAttribute("href", origHref);
    }

    const container = button.parentElement;
    const shield = container ? container.querySelector(".parentguard-in-place-shield") : null;
    if (shield) {
      shield.classList.add("verified");
      const btnAmt = button.getAttribute("data-parentguard-amount");
      const amt = btnAmt ? Number(btnAmt).toFixed(2) : Number(verifiedRequest.amount).toFixed(2);
      shield.textContent = customLabel || `[ APPROVED — ADD TO CART ($${amt}) ]`;
    }
  }

  function relockButton(button, customLabel) {
    if (!button) return;
    button.setAttribute("data-parentguard-unlocked", "false");
    button.setAttribute("data-parentguard-locked", "true");
    button.classList.remove("parentguard-unlocked-btn");
    button.classList.add("parentguard-locked-btn");

    const currentHref = button.getAttribute("href");
    if (currentHref && /^javascript:/i.test(currentHref) && currentHref !== "javascript:void(0);") {
      button.setAttribute("data-parentguard-orig-href", currentHref);
      button.setAttribute("href", "javascript:void(0);");
    }

    const container = button.parentElement;
    const shield = container ? container.querySelector(".parentguard-in-place-shield") : null;
    if (shield) {
      shield.classList.remove("verified");
      const amtAttr = button.getAttribute("data-parentguard-amount");
      shield.textContent = customLabel || formatProductLockLabel(amtAttr);
    }
  }

  function releaseAllLocksOnPage() {
    interceptedButtons.forEach((btn) => {
      btn.classList.remove("parentguard-locked-btn");
      btn.setAttribute("data-parentguard-unlocked", "true");
      btn.setAttribute("data-parentguard-locked", "false");
      btn.disabled = false;
      const origHref = btn.getAttribute("data-parentguard-orig-href");
      if (origHref) {
        btn.setAttribute("href", origHref);
      }
      const shield = btn.parentElement ? btn.parentElement.querySelector(".parentguard-in-place-shield") : null;
      if (shield) shield.remove();
    });
    interceptedButtons.clear();
  }

  /**
   * Fetches child's approved requests, strictly verifies RSA-2048 signatures via WebCrypto,
   * and either:
   * - Unlocks the exact matching edition Add-to-Cart button on Product Pages, OR
   * - Enforces the fail-closed Smart Cart Safety Limit on /cart and /checkout pages.
   */
  async function verifyAndUnlockApprovedButtons() {
    if (!window.ParentGuardCrypto || !isExtensionContextValid()) return;

    try {
      const res = await chrome.runtime.sendMessage({ type: "FETCH_MY_REQUESTS" });
      if (!res || !res.success || !Array.isArray(res.data)) return;

      const currentRoot = getRootStoreDomain(window.location.hostname);
      const candidateApprovals = res.data
        .filter((req) => {
          if (req.status !== "APPROVED" || !req.rsaSignature) return false;
          if (!isRecentActiveApproval(req)) return false;
          const reqRoot = getRootStoreDomain(req.siteDomain || "");
          return Boolean(currentRoot && reqRoot && (reqRoot === currentRoot || reqRoot.includes(currentRoot) || currentRoot.includes(reqRoot)));
        })
        .sort((a, b) => (b.id || 0) - (a.id || 0));

      const cryptoVerified = [];
      for (const req of candidateApprovals) {
        const verification = await window.ParentGuardCrypto.verifyPurchaseApproval(req);
        // Strict cryptographic check (Fixes P0-1: zero fallback bypass for invalid/tampered signatures)
        if (verification && verification.valid === true) {
          cryptoVerified.push(req);
        }
      }

      verifiedDomainApprovals = cryptoVerified;

      // --- CASE 1: On /cart or /checkout page -> Fail-Closed Smart Cart Safety Limit + Item Integrity ---
      if (isDedicatedCartOrCheckoutPage()) {
        const cartTotalObj = extractCartTotal();
        const cachedAi = getFreshAiContextForCurrentUrl(getCanonicalProductUrl(window.location.href));
        let liveCartTotal = cartTotalObj ? cartTotalObj.amount : 0;
        if ((!liveCartTotal || liveCartTotal <= 0) && cachedAi && typeof cachedAi.grandTotal === "number" && cachedAi.grandTotal > 0) {
          liveCartTotal = Number(cachedAi.grandTotal.toFixed(2));
          if (cachedAi.currency) {
            lastLockCurrencyCode = String(cachedAi.currency).toUpperCase();
          }
        }
        let liveCartItems = extractLiveCartItems();
        if (liveCartItems.length === 0 && cachedAi && Array.isArray(cachedAi.items) && cachedAi.items.length > 0) {
          liveCartItems = cachedAi.items
            .filter((it) => it && it.title)
            .map((it) => ({
              title: cleanStoreTitle(String(it.title)),
              amount: typeof it.unitPrice === "number" ? Number((it.unitPrice * (it.quantity || 1)).toFixed(2)) : null,
              currency: String(cachedAi.currency || lastLockCurrencyCode || "USD").toUpperCase(),
              productUrl: null
            }));
        }
        const latestActiveApproval = cryptoVerified[0] || null;
        const approvedCeiling = latestActiveApproval ? Number(latestActiveApproval.amount) || 0 : 0;
        const itemsMatch = doesLiveCartMatchApproval(liveCartItems, latestActiveApproval);

        if (approvedCeiling > 0 && liveCartTotal > 0 && liveCartTotal <= approvedCeiling + 0.02 && itemsMatch) {
          releaseAllLocksOnPage();
          return;
        }

        let label = formatProductLockLabel(liveCartTotal > 0 ? liveCartTotal.toFixed(2) : null);
        if (approvedCeiling > 0 && !itemsMatch) {
          label = "[ UNAPPROVED ITEM IN CART — REQUEST APPROVAL ]";
        } else if (approvedCeiling > 0 && liveCartTotal > approvedCeiling + 0.02) {
          label = `[ CART ($${liveCartTotal.toFixed(2)}) EXCEEDS APPROVED ($${approvedCeiling.toFixed(2)}) — REMOVE EXTRA ITEMS ]`;
        }

        const gateCandidates = document.querySelectorAll(CHECKOUT_GATE_CANDIDATE_SELECTOR);
        for (const el of gateCandidates) {
          if (isCartPaymentGateButton(el)) {
            interceptButton(el, liveCartTotal > 0 ? liveCartTotal : null, label);
            relockButton(el, label);
          }
        }
        return;
      }

      // --- CASE 2: On Product Pages -> Lock Direct Immediate-Payment ("Pay Now" / "1-Click") & Slide-Out Cart Drawers until approved ---
      if (interceptedButtons.size === 0) return;

      interceptedButtons.forEach((btn) => {
        const matchingApproval = cryptoVerified.find((req) =>
          doesProductButtonMatchApproval(btn, req, window.location.href, document.title)
        );
        if (matchingApproval) {
          unlockButtonWithProof(btn, matchingApproval);
        } else if (btn.getAttribute("data-parentguard-unlocked") === "true") {
          relockButton(btn);
        }
      });
    } catch (_) {}
  }

  /**
   * Synchronous Fail-Closed Cart/Checkout Payment Gate:
   * Immediately locks every payment/checkout CTA in the DOM BEFORE async approval lookup completes,
   * closing any race-condition, logged-out, or backend-unreachable bypass window.
   */
  function lockCartPaymentGateButtonsSynchronously(liveCartTotal) {
    const label = formatProductLockLabel(liveCartTotal > 0 ? liveCartTotal.toFixed(2) : null);
    const gateCandidates = document.querySelectorAll(CHECKOUT_GATE_CANDIDATE_SELECTOR);
    for (const el of gateCandidates) {
      if (isCartPaymentGateButton(el)) {
        if (el.getAttribute("data-parentguard-unlocked") !== "true") {
          interceptButton(el, liveCartTotal > 0 ? liveCartTotal : null, label);
        }
      }
    }
  }

  function releaseStaleLockOnAddToCart(button) {
    if (!button) return;
    if (
      button.classList.contains("parentguard-locked-btn") ||
      button.getAttribute("data-parentguard-locked") === "true" ||
      button.getAttribute("data-parentguard-intercepted") === "true"
    ) {
      button.classList.remove("parentguard-locked-btn");
      button.removeAttribute("data-parentguard-locked");
      button.removeAttribute("data-parentguard-intercepted");
      button.removeAttribute("data-parentguard-unlocked");
      button.disabled = false;
      const origHref = button.getAttribute("data-parentguard-orig-href");
      if (origHref) {
        button.setAttribute("href", origHref);
      }
      if (typeof button.removeEventListener === "function") {
        button.removeEventListener("click", handleBlockedClick, true);
        button.removeEventListener("mousedown", handleBlockedAuxEvent, true);
        button.removeEventListener("pointerdown", handleBlockedAuxEvent, true);
        button.removeEventListener("keydown", handleBlockedAuxEvent, true);
      }
      interceptedButtons.delete(button);
    }
  }

  let lastAiAttemptKey = null;
  let aiFallbackInFlight = false;

  function applyAiExtractionToPageLocks(aiData) {
    if (!aiData || typeof aiData.grandTotal !== "number" || isNaN(aiData.grandTotal) || aiData.grandTotal < 0.01) {
      return;
    }
    const canonicalUrl = getCanonicalProductUrl(window.location.href);
    lastAiContext = {
      url: canonicalUrl,
      data: aiData,
      fetchedAt: Date.now()
    };
    if (aiData.currency) {
      lastLockCurrencyCode = String(aiData.currency).toUpperCase();
    }
    if (isDedicatedCartOrCheckoutPage()) {
      const resolvedTotal = Number(aiData.grandTotal.toFixed(2));
      lockCartPaymentGateButtonsSynchronously(resolvedTotal);
      interceptedButtons.forEach((btn) => {
        if (btn.getAttribute("data-parentguard-unlocked") !== "true") {
          btn.setAttribute("data-parentguard-amount", resolvedTotal.toFixed(2));
          relockButton(btn, formatProductLockLabel(resolvedTotal.toFixed(2), lastLockCurrencyCode));
        }
      });
      verifyAndUnlockApprovedButtons();
    }
  }

  async function requestAiCommerceFallbackIfNeeded(extraction) {
    if (!isExtensionContextValid()) return;
    if (!extraction || extraction.isCartEmptyDetected) return;
    if (extraction.extractionConfidence !== "LOW") return;
    if (aiFallbackInFlight) return;

    const payload = buildAiExtractionRequestPayload(extraction);
    if (!payload.visibleSnapshot || payload.visibleSnapshot.length < 10) return;

    const attemptKey = `${payload.url}|${payload.visibleSnapshot.length}|${payload.visibleSnapshot.slice(0, 120)}`;
    if (attemptKey === lastAiAttemptKey) return;
    lastAiAttemptKey = attemptKey;
    aiFallbackInFlight = true;

    try {
      const res = await chrome.runtime.sendMessage({
        type: "EXTRACT_COMMERCE_AI",
        payload
      });
      if (res && res.success && res.data && typeof res.data.grandTotal === "number" && res.data.grandTotal >= 0.01) {
        applyAiExtractionToPageLocks(res.data);
      }
    } catch (_) {
      // Graceful silent fallback: fail-closed checkout lock remains active
    } finally {
      aiFallbackInFlight = false;
    }
  }

  const perfModeState = {
    mode: "INIT",
    observerAttached: false,
    lastScanSkippedHidden: false
  };

  function startObserverIfNeeded() {
    if (perfModeState.observerAttached || !document.body) return;
    // Observe childList only (NO characterData) so video clocks/timers/live-chat text ticks never cause scan storms
    observer.observe(document.body, { childList: true, subtree: true });
    perfModeState.observerAttached = true;
  }

  function stopObserver() {
    if (!perfModeState.observerAttached) return;
    try {
      observer.disconnect();
    } catch (_) {}
    perfModeState.observerAttached = false;
  }

  function scanPage(options = {}) {
    if (typeof document !== "undefined" && document.hidden === true) {
      perfModeState.lastScanSkippedHidden = true;
      return;
    }
    perfModeState.lastScanSkippedHidden = false;

    if (isNonCommerceExcludedUrl(window.location && window.location.href)) {
      stopObserver();
      perfModeState.mode = "EXCLUDED";
      return;
    }

    invalidateCartPageMemo();
    const isCartPage = isDedicatedCartOrCheckoutPage();

    // On non-cart pages, stay completely dormant (0% CPU) if no commerce signals exist
    if (!isCartPage && !options.fromMutation && !hasCommercePageSignals()) {
      stopObserver();
      perfModeState.mode = "DORMANT";
      return;
    }

    perfModeState.mode = "ACTIVE";
    startObserverIfNeeded();

    if (isCartPage) {
      const extraction = extractPageProducts();
      if (extraction && extraction.cartCurrency) {
        lastLockCurrencyCode = extraction.cartCurrency;
      }
      const liveTotal = extraction && typeof extraction.cartTotal === "number" ? extraction.cartTotal : 0;
      lockCartPaymentGateButtonsSynchronously(liveTotal);
      verifyAndUnlockApprovedButtons();
      if (extraction && extraction.extractionConfidence === "LOW" && !extraction.isCartEmptyDetected) {
        requestAiCommerceFallbackIfNeeded(extraction);
      }
      return;
    }

    // Avoid redundant 5-tier full-DOM extraction on product-page mutations; reuse lastScrapedActivePrice
    let defaultAmountToBind = lastScrapedActivePrice;
    if (!options.fromMutation) {
      const extraction = extractPageProducts();
      if (extraction && Array.isArray(extraction.options) && extraction.options[0] && extraction.options[0].currency) {
        lastLockCurrencyCode = extraction.options[0].currency;
      }
      defaultAmountToBind =
        extraction && extraction.activePrice
          ? extraction.activePrice
          : (extraction && Array.isArray(extraction.options) && extraction.options.length === 1
              ? extraction.options[0].amount
              : null);
    }

    const candidates = document.querySelectorAll(CHECKOUT_GATE_CANDIDATE_SELECTOR);
    let newlyAdded = false;
    for (const el of candidates) {
      if (isAddToCartButton(el) || isProductBuyNowCaptureTrigger(el)) {
        // Never lock Add to Cart or standard product-page Buy Now navigation; clean any stale lock attributes
        releaseStaleLockOnAddToCart(el);
        continue;
      }
      if (isProductIngressButton(el)) {
        // Lock direct immediate payment ("Pay Now" / "1-Click") on product pages & Checkout inside Slide-Out Cart Drawers
        interceptButton(el, defaultAmountToBind);
        newlyAdded = true;
      }
    }

    if (newlyAdded || interceptedButtons.size > 0) {
      verifyAndUnlockApprovedButtons();
    }
  }

  let scanTimeout = null;
  function scheduleScan(fromMutation = false) {
    if (typeof document !== "undefined" && document.hidden === true) {
      perfModeState.lastScanSkippedHidden = true;
      return;
    }
    if (scanTimeout) clearTimeout(scanTimeout);
    const delayMs = fromMutation ? 500 : 200;
    scanTimeout = setTimeout(() => {
      const run = () => scanPage({ fromMutation });
      if (fromMutation && typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(run, { timeout: 1000 });
      } else {
        run();
      }
    }, delayMs);
  }

  const observer = new MutationObserver((mutations) => {
    if (typeof document !== "undefined" && document.hidden === true) return;
    let hasRelevantChanges = false;
    for (const mutation of mutations) {
      if (mutation.addedNodes.length > 0 || mutation.removedNodes.length > 0) {
        const targetEl =
          mutation.target && mutation.target.nodeType === Node.ELEMENT_NODE
            ? mutation.target
            : mutation.target?.parentElement;
        if (targetEl && targetEl.classList && targetEl.classList.contains("parentguard-in-place-shield")) {
          continue;
        }
        hasRelevantChanges = true;
        break;
      }
    }
    if (hasRelevantChanges) {
      scheduleScan(true);
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      scanPage({ fromMutation: false });
    });
  } else {
    scanPage({ fromMutation: false });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && perfModeState.mode === "ACTIVE") {
      scheduleScan(false);
    }
  });

  window.addEventListener("popstate", () => {
    invalidateCartPageMemo();
    scheduleScan(false);
  });
  try {
    const origPushState = history.pushState;
    if (origPushState) {
      history.pushState = function () {
        const result = origPushState.apply(this, arguments);
        invalidateCartPageMemo();
        scheduleScan(false);
        return result;
      };
    }
    const origReplaceState = history.replaceState;
    if (origReplaceState) {
      history.replaceState = function () {
        const result = origReplaceState.apply(this, arguments);
        invalidateCartPageMemo();
        scheduleScan(false);
        return result;
      };
    }
  } catch (_) {}

  setInterval(() => {
    if (typeof document !== "undefined" && document.hidden === true) return;
    if (perfModeState.mode !== "ACTIVE") return;
    if (interceptedButtons.size > 0 || isDedicatedCartOrCheckoutPage()) {
      verifyAndUnlockApprovedButtons();
    }
  }, 2500);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "PING") {
      sendResponse({ status: "PONG" });
      return false;
    }

    if (message.type === "EXTRACT_PAGE_PRODUCTS") {
      try {
        const extractionResult = extractPageProducts();
        sendResponse({ success: true, data: extractionResult });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
      return false;
    }

    if (message.type === "EXTRACT_VISIBLE_SNAPSHOT") {
      try {
        const currentExtraction = extractPageProducts();
        const payload = buildAiExtractionRequestPayload(currentExtraction);
        sendResponse({ success: true, data: payload });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
      return false;
    }

    if (message.type === "APPLY_AI_EXTRACTION") {
      try {
        applyAiExtractionToPageLocks(message.data);
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
      return false;
    }

    if (message.type === "CHECKOUT_STATUS_QUERY") {
      sendResponse({
        isIntercepted: interceptedButtons.size > 0,
        buttonCount: interceptedButtons.size,
        domain: window.location.hostname
      });
      return false;
    }

    if (message.type === "VERIFY_AND_UNLOCK_TAB" || message.type === "UNLOCK_CHECKOUT") {
      try {
        const legacy = document.getElementById("parentguard-barrier-root");
        if (legacy) legacy.remove();
      } catch (_) {}

      verifyAndUnlockApprovedButtons().then(() => {
        sendResponse({ success: true });
      });
      return true;
    }

    return false;
  });
})();
