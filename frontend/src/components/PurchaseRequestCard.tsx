"use client";

import { useMemo } from "react";
import { PurchaseRequestDTO } from "@/lib/api-client";
import {
  buildMerchantHomepageUrl,
  buildSafeMerchantUrl,
  formatCurrencyAmount,
  formatRelativeTime,
  getDisplayDomain,
  parseNoteAndCartLinks,
  resolveCartItemProductUrl,
} from "@/lib/format-utils";

interface PurchaseRequestCardProps {
  request: PurchaseRequestDTO;
  isProcessing: boolean;
  onApprove: (requestId: number) => void;
  onDeny: (requestId: number) => void;
  onInspectProof: (request: PurchaseRequestDTO) => void;
}

export default function PurchaseRequestCard({
  request,
  isProcessing,
  onApprove,
  onDeny,
  onInspectProof,
}: PurchaseRequestCardProps) {
  const isPending = request.status === "PENDING";
  const isApproved = request.status === "APPROVED";
  const isDenied = request.status === "DENIED";

  const { cleanNote, cartLinks } = parseNoteAndCartLinks(request.note);

  // Parse multi-item Shopping Cart Manifest summaries (e.g. "007 First Light ($19.99) + Sea of Thieves ($8.39)")
  const rawItemName = (request.itemName || "").trim();
  const cartSegments = useMemo(() => {
    return rawItemName.includes(" + ")
      ? rawItemName
          .split(/\s+\+\s+/)
          .map((seg) => seg.trim())
          .filter(Boolean)
          .map((seg, idx) => {
            const priceMatch = seg.match(/^(.*?)\s*\(([$€£₹RsA-Z.\s]*\d+[.,]\d{2})\)\s*$/i);
            const cleanTitle = priceMatch ? priceMatch[1].trim() : seg;
            const itemPrice = priceMatch ? priceMatch[2].trim() : null;
            const productUrl = resolveCartItemProductUrl(
              cartLinks[idx],
              cleanTitle,
              request.siteDomain
            );
            return { title: cleanTitle, price: itemPrice, productUrl };
          })
      : [];
  }, [rawItemName, cartLinks, request.siteDomain]);

  const isMultiItemCart = cartSegments.length > 1;

  // Extract all unique merchant stores involved in this request
  const uniqueMerchants = useMemo(() => {
    const map = new Map<string, { domain: string; homepageUrl: string }>();

    const registerStore = (sourceUrlOrDomain?: string) => {
      if (!sourceUrlOrDomain) return;
      const { domain, homepageUrl } = buildMerchantHomepageUrl(sourceUrlOrDomain);
      if (domain && domain !== "Store" && !map.has(domain)) {
        map.set(domain, { domain, homepageUrl });
      }
    };

    registerStore(request.siteDomain);
    cartSegments.forEach((item) => {
      if (item.productUrl) registerStore(item.productUrl);
    });

    if (map.size === 0) {
      const fallbackDisplay = getDisplayDomain(request.siteDomain) || "Store";
      const cleanFallback = fallbackDisplay.replace(/^www\./i, "");
      map.set(cleanFallback, {
        domain: cleanFallback,
        homepageUrl: `https://${fallbackDisplay}`,
      });
    }

    return Array.from(map.values());
  }, [request.siteDomain, cartSegments]);

  // Primary product link for single-item requests
  const primaryProductSource =
    cartLinks[0] ||
    (isMultiItemCart && cartSegments[0]?.productUrl ? cartSegments[0].productUrl : request.siteDomain);

  const childLabel = request.childName || `Child #${request.childId}`;
  const childInitial = childLabel.charAt(0).toUpperCase();
  const formattedAmount = formatCurrencyAmount(request.amount, request.currency);
  const currencyCode = (request.currency || "USD").trim().toUpperCase();

  return (
    <article className="p-5 bg-surface rounded-xl border-[3px] border-ink shadow-[4px_4px_0px_#151515] flex flex-col gap-4 transition-all">
      {/* Top Row: Child Info, Badges, and Cost Callout Box */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          {/* Child Avatar */}
          <div className="w-11 h-11 rounded-full bg-sun border-2 border-ink flex items-center justify-center font-bold text-sm text-ink shrink-0 shadow-[2px_2px_0px_#151515]">
            {childInitial}
          </div>

          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            {/* Child Name, Time, Status & Category */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-body-sm font-bold text-xs text-ink">
                {childLabel}
              </span>
              <span className="text-outline text-xs">|</span>
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-outline">
                <span className="material-symbols-outlined text-[13px]">schedule</span>
                <span>{formatRelativeTime(request.createdAt)}</span>
              </span>

              {isPending && (
                <span className="px-2 py-0.5 bg-sun border border-ink text-ink font-mono text-[10px] font-bold uppercase rounded shadow-[1px_1px_0px_#151515]">
                  PENDING REVIEW
                </span>
              )}
              {isApproved && (
                <span className="px-2 py-0.5 bg-mint border border-ink text-ink font-mono text-[10px] font-bold uppercase rounded shadow-[1px_1px_0px_#151515]">
                  APPROVED
                </span>
              )}
              {isApproved && request.rsaSignature && (
                <span className="px-2 py-0.5 bg-mint/50 border border-ink text-ink font-mono text-[10px] font-bold uppercase rounded inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[12px]">shield</span>
                  <span>VERIFIED APPROVAL</span>
                </span>
              )}
              {isDenied && (
                <span className="px-2 py-0.5 bg-coral border border-ink text-ink font-mono text-[10px] font-bold uppercase rounded shadow-[1px_1px_0px_#151515]">
                  DENIED
                </span>
              )}
              {request.category && (
                <span className="px-2 py-0.5 bg-surface-container border border-ink/40 text-outline font-mono text-[10px] uppercase rounded">
                  {request.category}
                </span>
              )}
            </div>

            {/* Item Name or Multi-Item Cart Manifest Breakdown */}
            {isMultiItemCart ? (
              <div className="flex flex-col gap-2 mt-0.5">
                <div className="flex items-center gap-2">
                  <h3 className="font-headline-sm font-bold text-ink text-base sm:text-lg leading-snug">
                    Shopping Cart Order ({cartSegments.length} Items)
                  </h3>
                </div>
                <div className="bg-paper border-2 border-ink rounded-lg p-3 flex flex-col gap-2.5 shadow-[2px_2px_0px_#151515]">
                  <div className="flex items-center justify-between pb-1 border-b border-ink/15">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-outline">
                      Itemized Cart Manifest &bull; Click any item to inspect direct product page
                    </span>
                  </div>
                  {cartSegments.map((item, idx) => (
                    <div
                      key={`${idx}-${item.title}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface border-2 border-ink/40 rounded-lg p-3 hover:border-ink hover:shadow-[2px_2px_0px_#151515] transition-all"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span className="px-2 py-0.5 bg-ink text-surface font-mono text-xs font-bold rounded-sm shrink-0 mt-0.5 shadow-[1px_1px_0px_#151515]">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <div className="flex flex-col gap-1 min-w-0 flex-1">
                          <a
                            href={item.productUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-body-sm font-bold text-xs sm:text-sm text-ink hover:text-primary hover:underline break-words leading-relaxed"
                            title={`Inspect ${item.title}`}
                          >
                            {item.title}
                          </a>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center pl-8 sm:pl-0">
                        {item.price && (
                          <span className="font-mono font-bold text-xs sm:text-sm text-ink bg-sun/60 border-2 border-ink px-2.5 py-1 rounded shadow-[1px_1px_0px_#151515] shrink-0">
                            {item.price}
                          </span>
                        )}
                        <a
                          href={item.productUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 bg-sky hover:bg-sky/80 text-ink font-mono text-xs font-bold uppercase border-2 border-ink rounded shadow-[2px_2px_0px_#151515] hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px] transition-all inline-flex items-center gap-1.5 shrink-0"
                          title={`Open ${item.title} product page in new tab`}
                        >
                          <span>VIEW ITEM</span>
                          <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mt-1">
                <h3 className="font-headline-sm font-bold text-ink text-base sm:text-lg leading-snug break-words flex-1">
                  {request.itemName}
                </h3>
                {primaryProductSource && (
                  <a
                    href={buildSafeMerchantUrl(primaryProductSource, rawItemName)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 bg-sky hover:bg-sky/80 text-ink font-mono text-xs font-bold uppercase border-2 border-ink rounded shadow-[2px_2px_0px_#151515] hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px] transition-all inline-flex items-center gap-1.5 shrink-0 self-start"
                    title={`Open product page in new tab`}
                  >
                    <span>VIEW PRODUCT</span>
                    <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        {/* High-Contrast Cost Callout Box */}
        <div className="bg-paper border-2 border-ink rounded-lg px-3.5 py-2 shadow-[2px_2px_0px_#151515] flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center gap-2 sm:gap-0 shrink-0">
          <span className="font-mono font-bold text-xl text-ink leading-none">
            {formattedAmount}
          </span>
          <span className="font-mono text-[10px] font-bold text-outline uppercase tracking-wider mt-0.5">
            {currencyCode}
          </span>
        </div>
      </div>

      {/* Merchant Store(s) Homepage Verification Strip */}
      <div className="p-3 bg-paper rounded-lg border-2 border-ink/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-8 h-8 rounded bg-sky/30 border-2 border-ink flex items-center justify-center shrink-0 shadow-[1px_1px_0px_#151515]">
            <span className="material-symbols-outlined text-base text-ink">storefront</span>
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-xs text-ink uppercase tracking-wider">
                {uniqueMerchants.length > 1 ? "Merchant Storefronts" : "Merchant Store"}
              </span>
              <span className="font-caption text-[10px] text-outline hidden sm:inline">
                &bull; Official storefront homepage &bull; Safe domain verification
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              {uniqueMerchants.map((m) => (
                <a
                  key={m.domain}
                  href={m.homepageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-xs text-primary font-bold hover:underline inline-flex items-center gap-1"
                  title={`Open ${m.domain} homepage in new tab`}
                >
                  <span>{m.domain}</span>
                  <span className="material-symbols-outlined text-[12px]">open_in_new</span>
                </a>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {uniqueMerchants.map((m) => (
            <a
              key={m.domain}
              href={m.homepageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-sky text-ink font-bold text-xs uppercase tracking-wider rounded border-2 border-ink shadow-[2px_2px_0px_#151515] hover:translate-x-[1px] hover:translate-y-[1px] hover:brightness-105 active:translate-x-[2px] active:translate-y-[2px] transition-all inline-flex items-center justify-center gap-1.5"
              title={`Visit ${m.domain} official homepage`}
            >
              <span className="material-symbols-outlined text-sm">open_in_new</span>
              <span>Visit Merchant ({m.domain})</span>
            </a>
          ))}
        </div>
      </div>

      {/* Child Justification Speech Bubble */}
      {cleanNote ? (
        <div className="bg-surface-container/70 border-2 border-ink rounded-lg p-3 flex items-start gap-2.5">
          <span className="material-symbols-outlined text-base text-ink shrink-0 mt-0.5">
            chat_bubble
          </span>
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="font-label-sm text-[10px] font-bold uppercase tracking-wider text-outline">
              Child&apos;s Note
            </span>
            <p className="font-body-sm text-xs sm:text-sm text-ink italic break-words">
              &quot;{cleanNote}&quot;
            </p>
          </div>
        </div>
      ) : (
        <p className="text-[11px] font-caption text-outline italic flex items-center gap-1.5">
          <span className="material-symbols-outlined text-xs">chat_bubble_outline</span>
          <span>No note provided by child.</span>
        </p>
      )}

      {/* Bottom Action Bar */}
      <div className="border-t-2 border-ink/15 pt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="font-mono text-[11px] text-outline">
          Request #{request.id}
        </span>

        {isPending && (
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={() => onApprove(request.id)}
              disabled={isProcessing}
              className="px-4 py-2 bg-mint text-ink font-bold text-xs uppercase tracking-wider rounded border-2 border-ink shadow-[2px_2px_0px_#151515] hover:brightness-105 hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px] transition-all disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {isProcessing ? (
                <span className="w-3.5 h-3.5 border-2 border-ink border-t-transparent rounded-full animate-spin"></span>
              ) : (
                <span className="material-symbols-outlined text-sm">done</span>
              )}
              <span>Approve</span>
            </button>

            <button
              type="button"
              onClick={() => onDeny(request.id)}
              disabled={isProcessing}
              className="px-3.5 py-2 bg-coral text-ink font-bold text-xs uppercase tracking-wider rounded border-2 border-ink shadow-[2px_2px_0px_#151515] hover:brightness-105 hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px] transition-all disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm">close</span>
              <span>Deny</span>
            </button>
          </div>
        )}

        {isApproved && (
          <button
            type="button"
            onClick={() => onInspectProof(request)}
            className="ml-auto px-3.5 py-2 bg-paper text-ink font-bold text-xs uppercase rounded border-2 border-ink shadow-[2px_2px_0px_#151515] hover:bg-surface-container inline-flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined text-sm text-ink">verified</span>
            <span>Approval Details</span>
          </button>
        )}

        {isDenied && (
          <div className="ml-auto inline-flex items-center gap-1.5 font-mono text-xs font-bold text-outline">
            <span className="material-symbols-outlined text-sm text-coral">block</span>
            <span>
              Request denied
              {request.decidedAt ? ` (${formatRelativeTime(request.decidedAt)})` : ""}
            </span>
          </div>
        )}
      </div>
    </article>
  );
}
