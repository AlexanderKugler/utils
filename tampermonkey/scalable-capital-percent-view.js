// ==UserScript==
// @name         Scalable-Capital Percent View
// @namespace    local.depot.percent
// @version      1.0
// @author       alex
// @description  Shows the change in percent next to the amount on the Overview page and next to the total return on the Insights page. Everything stays local in your browser.
// @match        https://*.scalable.capital/*
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

// percent = change / (portfolio value - change), the change relative to the start of the period.
//
// Overview page: the portfolio value is the big number at the top; it is remembered, and the
//   percentage is shown next to the change below it ("-13,36 € Heute").
// Insights page: shows no portfolio value, so the remembered one is used for the total return
//   ("Gesamtrendite"). Open the Overview page once first.
//
// The numbers are found by their text, font size and position, not by CSS classes.

(function () {
  "use strict";

  // Every kind of minus/dash -> "-", non-breaking spaces -> " ".
  const norm = (s) =>
    (s || "")
      .replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, "-")
      .replace(/[\u00A0\u202F]/g, " ")
      .trim();

  /** "12.345,67" -> 12345.67 */
  const parseDe = (s) => parseFloat(s.replace(/\./g, "").replace(",", "."));

  /** -1.254 -> "-1,25 %" */
  const fmtPct = (v) =>
    (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(2).replace(".", ",") + " %";

  // "-805,80 €", "+38.974,26 €" or a bare "200,00".
  const AMOUNT = /^([-+]?\d{1,3}(?:\.\d{3})*,\d{2})\s?(€)?$/;

  /** A minus right before the digits in the surrounding text (not the minus of "-1.234,56" for "234,56"). */
  const minusBefore = (text, digits) => {
    const escaped = digits.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:^|[^\\d.,])-\\s?" + escaped + "(?!\\d|[.,]\\d)").test(
      text,
    );
  };

  /** Percent of `change` relative to the start value, or null if it can't be a return. */
  const percentOf = (change, portfolioValue) => {
    const start = portfolioValue - change;
    // Close to the whole portfolio value: that is "Portfoliowert" itself, not a return.
    if (start <= 0 || Math.abs(change) > 0.5 * portfolioValue) return null;
    return (change / start) * 100;
  };

  // In Node (the tests) there is no page: hand over the helpers and stop.
  if (typeof document === "undefined") {
    if (typeof module === "object")
      module.exports = {
        norm,
        parseDe,
        fmtPct,
        AMOUNT,
        minusBefore,
        percentOf,
      };
    return;
  }

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const textNodes = () => {
    const out = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) out.push(walker.currentNode);
    return out;
  };

  /** All visible amounts with their sign and position, and the bottom of the "Gesamtrendite" switch. */
  function scanAmounts() {
    const amounts = [];
    let toggleBottom = 0;
    for (const node of textNodes()) {
      const el = node.parentElement;
      if (!el || el.classList.contains("dt-badge")) continue;
      const text = norm(node.nodeValue);
      if (text === "Gesamtrendite" && isVisible(el)) {
        toggleBottom = el.getBoundingClientRect().bottom;
        continue;
      }
      const m = text.match(AMOUNT);
      if (!m || !isVisible(el)) continue;
      const digits = m[1].replace(/^[-+]/, "");
      const negative =
        m[1].startsWith("-") ||
        minusBefore(norm(el.parentElement?.textContent), digits);
      const rect = el.getBoundingClientRect();
      amounts.push({
        el,
        value: (negative ? -1 : 1) * parseDe(digits),
        hasEuro: !!m[2],
        top: rect.top,
        left: rect.left,
      });
    }
    return { amounts, toggleBottom };
  }

  /** Overview page: the portfolio value, the integer in the largest font with a "€" next to it. */
  function findPortfolioValue() {
    let best = null;
    for (const node of textNodes()) {
      if (!/^\d{1,3}(?:\.\d{3})*$/.test(norm(node.nodeValue))) continue;
      const el = node.parentElement;
      if (!el || !isVisible(el)) continue;
      const fontSize = parseFloat(getComputedStyle(el).fontSize);
      if (fontSize < 30) continue;
      const nearby =
        (el.parentElement?.textContent || "") +
        (el.parentElement?.parentElement?.textContent || "");
      if (!nearby.includes("€") || (best && fontSize <= best.fontSize))
        continue;
      const rect = el.getBoundingClientRect();
      best = {
        fontSize,
        value: parseDe(norm(node.nodeValue)),
        bottom: rect.bottom,
        left: rect.left,
      };
    }
    return best && best.value > 0 ? best : null;
  }

  // --- The percentage next to an amount ------------------------------------------------------

  function removeBadge() {
    document.querySelector(".dt-badge")?.remove();
    document.querySelector(".dt-nowrap")?.classList.remove("dt-nowrap");
  }

  /** Puts `text` next to `amountEl`, in the amount's own colour (Scalable's teal or salmon). */
  function showBadge(amountEl, text) {
    const old = document.querySelector(".dt-badge");
    if (
      !(
        old &&
        old.textContent === text &&
        old.previousElementSibling === amountEl
      )
    ) {
      removeBadge();
      const badge = document.createElement("span");
      badge.className = "dt-badge";
      badge.textContent = text;
      badge.style.cssText = `font:inherit;margin-left:12px;white-space:nowrap;flex:none;color:${getComputedStyle(amountEl).color}`;
      amountEl.after(badge);
    }

    // The amount sits in a narrow row; without "nowrap" the badge and the period label next to it
    // ("Seit Kauf") break onto two lines. Mark the smallest container that is still that short row,
    // on every update, because the site may re-render the row.
    if (!document.getElementById("dt-style")) {
      const style = document.createElement("style");
      style.id = "dt-style";
      style.textContent =
        ".dt-nowrap, .dt-nowrap * { white-space: nowrap !important; }";
      document.head.append(style);
    }
    let row = amountEl.parentElement;
    for (
      let i = 0;
      row?.parentElement &&
      i < 4 &&
      norm(row.parentElement.textContent).length <= 50;
      i++
    )
      row = row.parentElement;
    row?.classList.add("dt-nowrap");
  }

  function showPercent(amount, portfolioValue) {
    const pct = percentOf(amount.value, portfolioValue);
    if (pct === null) removeBadge();
    else showBadge(amount.el, fmtPct(pct));
  }

  // --- Main loop -----------------------------------------------------------------------------

  function update() {
    if (!document.body || document.hidden) return;
    const page = document.body.innerText || "";
    const { amounts, toggleBottom } = scanAmounts();

    // Overview: remember the portfolio value, show the percentage next to the change below it.
    if (/Heute|Seit Kauf/.test(page) && !/Gesamtrendite/.test(page)) {
      const portfolio = findPortfolioValue();
      if (!portfolio) return removeBadge();
      if (GM_getValue("depot", null)?.value !== portfolio.value)
        GM_setValue("depot", { value: portfolio.value });
      const change = amounts
        .filter(
          (a) =>
            a.hasEuro &&
            a.top > portfolio.bottom - 10 &&
            a.top < portfolio.bottom + 160,
        )
        .filter((a) => Math.abs(a.left - portfolio.left) < 300)
        .sort((a, b) => a.top - b.top)[0];
      return change ? showPercent(change, portfolio.value) : removeBadge();
    }

    // Insights: the total return right below the "Gesamtrendite | Portfoliowert" switch.
    if (/Gesamtrendite/.test(page) && /Portfoliowert/.test(page)) {
      const below = amounts.filter((a) => a.top > toggleBottom);
      const total = (
        below.some((a) => a.hasEuro) ? below.filter((a) => a.hasEuro) : below
      ).sort((a, b) => a.top - b.top)[0];
      if (!total) return removeBadge();
      const saved = GM_getValue("depot", null);
      return saved
        ? showPercent(total, saved.value)
        : showBadge(total.el, "(Überblick-Seite einmal öffnen)");
    }

    removeBadge();
  }

  setInterval(update, 1500); // the site is a single-page app that re-renders often
  update();
})();
