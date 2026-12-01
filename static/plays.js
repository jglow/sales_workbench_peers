/* Solution-play dollars and heat bands, shared by the pipeline (Products & plays tab, Settings) and the heat map.
   A play's dollars: the amount typed on the account (row.playAbv[playId]) if any; otherwise, for a ROM-linked account,
   the ROM lines for the play's products (row.abvByProduct, set by the server). A product in several plays (Tanzu
   Platform) counts once, under the first of them in Settings order; type an amount on the others to split it. */
window.PlayHeat = (function () {
  "use strict";
  // Default bands from the QBR heat-map legend: green above hi, yellow above mid, gray below; editable per play.
  const DEFAULT_BANDS = { pl_spring: { hi: 3e6, mid: 1e6 }, pl_data: { hi: 3e6, mid: 1e6 } };
  const FALLBACK = { hi: 2e6, mid: 5e5 };
  // Header colors on the heat map, by play (legend colors); other plays use navy.
  const HEAD = { pl_spring: "4E9A2A", pl_data: "4E9A2A", pl_agent: "0E8FCB", pl_aidata: "0E8FCB", pl_lake: "6A3D9A" };
  const FILL = { hi: "B6D7A8", mid: "FFE599", low: "E7E6E6", zero: "EA9999", white: "FFFFFF", none: "FFFFFF" };
  const SENTIMENT_FILL = { positive: "B6D7A8", mixed: "FFE599", churn: "EA9999" };

  function parse(s) {
    const m = /([\d,]*\.?\d+)\s*([KkMm])?/.exec(s || "");
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/,/g, ""));
    if (/[Mm]/.test(m[2] || "")) n *= 1e6;
    else if (/[Kk]/.test(m[2] || "")) n *= 1e3;
    return n;
  }
  // "$3M", "$350K", "$1.5M": the legend's short money style
  const short = (n) => n >= 1e6 ? "$" + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M"
    : n >= 1e3 ? "$" + Math.round(n / 1e3) + "K" : "$" + Math.round(n);

  const bands = (p) => ({ ...(DEFAULT_BANDS[p.id] || FALLBACK), ...(p.bands || {}) });

  // ROM dollars for a play: its products' ROM lines, minus products an earlier play already claimed
  function romAmount(row, p, plays) {
    const by = row.napkinId && row.abvByProduct;
    if (!by) return null;
    const claimed = new Set();
    for (const q of plays) {
      if (q.id === p.id) break;
      (q.products || []).forEach(k => claimed.add(k));
    }
    return (p.products || []).filter(k => !claimed.has(k)).reduce((t, k) => t + (Number(by[k]) || 0), 0);
  }
  function typed(row, p) {
    const v = (row.playAbv || {})[p.id];
    return v == null || String(v).trim() === "" ? null : parse(v);
  }
  // {amount, source: "typed" | "rom" | ""}
  function amount(row, p, plays) {
    const t = typed(row, p);
    if (t != null) return { amount: t, source: "typed" };
    const r = romAmount(row, p, plays);
    return r ? { amount: r, source: "rom" } : { amount: 0, source: "" };
  }
  // The heat-map cell: Lost → red $0; dollars → green / yellow / gray by the play's bands; Whitespace → White Space.
  function cell(row, p, plays) {
    const st = (row.plays || {})[p.id] || "";
    const a = amount(row, p, plays), b = bands(p);
    if (st === "lost") return { band: "zero", text: "$0", ...a };
    if (a.amount > 0) return { band: a.amount > b.hi ? "hi" : a.amount > b.mid ? "mid" : "low", text: short(a.amount), ...a };
    if (st === "white") return { band: "white", text: "White Space", ...a };
    if (st === "opp" || st === "landed") return { band: "low", text: st === "opp" ? "Opportunity" : "Landed", ...a };
    return { band: "none", text: "", ...a };
  }
  // Legend text per band for a play
  function legend(p) {
    const b = bands(p);
    return { hi: ">" + short(b.hi), mid: `${short(b.mid)}–${short(b.hi)}`, low: "<" + short(b.mid), zero: "$0", white: "White Space" };
  }
  return { bands, amount, cell, legend, parse, short, HEAD, FILL, SENTIMENT_FILL, DEFAULT_BANDS, FALLBACK };
})();
