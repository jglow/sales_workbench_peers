// Heat map: a read-only readout of where Jeff's time goes against where the dollars are ("big rocks").
// One row per account with three heat cells, kept apart on purpose because the gaps between them start conversations:
//   Qualification = checklist items checked; Engagement = days Jeff worked the account; Signals = dated Latest
//   lines and research-prompt findings. Engagement never counts the AI Assistant's scheduled research (Latest,
//   web-research diary entries); edits the AI Assistant made in a conversation with Jeff do count.
// Reads /api/data, /api/changes and /api/prompts; never writes.
(() => {
  "use strict";

  const WEEKS = 12, ROCKS = 10, BULK = 5;
  // change-log fields that are not Jeff working the account: research output and derived/whole-doc fields
  // Renewal & forecast fields are bookkeeping (motion, ELA size, EAR/ARR, play status), not working the account.
  const NOT_ENGAGEMENT = new Set(["latest", "diary", "settings", "briefing", "events",
    "motion", "forecast", "sentiment", "renewal", "isgEar", "isgArr", "plays"]);
  const QUIET_SOURCES = new Set(["Napkin", "script", "Auto"]);  // Auto: commentary written from the diary
  // A bulk pass (the same field on BULK+ accounts by one source within an hour: data cleanup, an AI profile sweep)
  // is housekeeping, not working an account. Commentary edits always count.
  function dropBulk(log) {
    const key = (c) => `${c.source}|${c.field}|${(c.at || "").slice(0, 13)}`;
    const accts = new Map();
    for (const c of log) (accts.get(key(c)) || accts.set(key(c), new Set()).get(key(c))).add(c.rowId);
    return log.filter(c => c.field === "commentary" || accts.get(key(c)).size < BULK);
  }

  let data = null, changes = [], tags = [];
  let days = 30, section = "all", view = "plays";

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids) if (kid != null) n.append(kid);
    return n;
  };
  const svg = (tag, attrs = {}) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const store = {
    get(k) { try { return localStorage.getItem("hm." + k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem("hm." + k, v); } catch (_) { /* private mode */ } },
  };

  // ---------- dates (all as local YYYY-MM-DD; day numbers for arithmetic) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dayNum = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d || 1) / 864e5; };
  const TODAY = ymd(new Date()), TODAY_N = dayNum(TODAY);
  const short = (s) => new Date(dayNum(s) * 864e5).toLocaleDateString([], { month: "short", day: "numeric", timeZone: "UTC" });

  // ---------- money ----------
  function parseAbv(s) {
    const m = /([\d,]*\.?\d+)\s*([KkMm])?/.exec(s || "");
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/,/g, ""));
    if (m[2]) n *= m[2].toLowerCase() === "m" ? 1e6 : 1e3;
    return Math.round(n);
  }
  const money = (n) => n >= 1e6 ? "$" + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M"
    : n >= 1e3 ? "$" + Math.round(n / 1e3) + "K" : "$" + n;

  // ---------- evidence per account ----------
  // Engagement: the set of days Jeff worked an account, from diary entries, his edits and dated commentary notes.
  function engagementDays(row, log) {
    const set = new Set();
    for (const e of (row.narrative && row.narrative.diary) || []) {
      if (e.by === "AI Assistant" && /web research/i.test(e.text || "")) continue;  // scheduled research, not a touch
      if (/^\d{4}-\d{2}-\d{2}/.test(e.at || "")) set.add(e.at.slice(0, 10));
    }
    for (const c of log) {
      if (NOT_ENGAGEMENT.has(c.field) || QUIET_SOURCES.has(c.source)) continue;
      set.add(ymd(new Date(c.at)));
    }
    // "10/18: Emily is our new champion" style notes in the commentary (no year: the most recent such date); only
    // commentary Jeff wrote: an automatic one or a QBR draft restates the diary, which already counted above
    const re = /(?:^|\n|[.;]\s)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*[:\-–]/g;
    const auto = row.commentaryAuto && (row.commentary || "").trim() === (row.commentaryAuto.text || "").trim();
    const handText = auto || (row.commentaryPin && row.commentaryPin.kind === "qbr") ? "" : row.commentary || "";
    for (const m of handText.matchAll(re)) {
      const mo = +m[1], d = +m[2];
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +TODAY.slice(0, 4);
      let s = `${y}-${pad(mo)}-${pad(d)}`;
      if (!m[3] && dayNum(s) > TODAY_N) s = `${y - 1}-${pad(mo)}-${pad(d)}`;
      set.add(s);
    }
    return [...set].filter(s => dayNum(s) <= TODAY_N).sort();
  }

  // the tag that starts a finding's "why it matters" (same rule as line_tag in mcp_server.py)
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lineTag = (line) => tags.find(t => new RegExp("(?:^|·\\s*)" + esc(t.tag) + ":").test(line)) || null;

  // Signals: Latest lines dated inside the window, plus every research-prompt finding (those are current openings).
  function signals(row, cutoff) {
    const out = [];
    for (const raw of ((row.latest && row.latest.text) || "").split("\n")) {
      const line = raw.replace(/^\s*-\s*/, "").trim();
      if (!line) continue;
      const m = /^~?(\d{4}-\d{2}(?:-\d{2})?)/.exec(line);
      const date = m ? (m[1].length === 7 ? m[1] + "-01" : m[1]) : null;
      const tag = lineTag(line);
      if (tag || (date && dayNum(date) >= cutoff)) out.push({ line, date, tag });
    }
    return out;
  }

  // ---------- scoring (0-3 heat levels) ----------
  const weight = (c) => Math.min(5, Math.max(1, Number(c.weight) || 1));  // set per item in Settings
  const qualLevel = (frac) => frac <= 0 ? 0 : frac <= 1 / 3 ? 1 : frac <= 2 / 3 ? 2 : 3;
  function engLevel(n) {
    if (!n) return 0;
    const per30 = n * 30 / days;
    return per30 < 2 ? 1 : per30 < 5 ? 2 : 3;
  }
  const sigLevel = (n) => n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : 3;

  function analyze() {
    const cutoff = TODAY_N - days + 1, prevCutoff = cutoff - days;
    const checklist = data.settings.checklist || [];
    const maxPts = checklist.reduce((t, c) => t + weight(c), 0);
    const byRow = new Map();
    for (const c of dropBulk(changes.filter(c => c.rowId))) (byRow.get(c.rowId) || byRow.set(c.rowId, []).get(c.rowId)).push(c);

    const rows = data.rows.map(row => {
      const abv = parseAbv(row.abv);
      const eng = engagementDays(row, byRow.get(row.id) || []);
      const inWin = eng.filter(s => dayNum(s) >= cutoff);
      const prev = eng.filter(s => dayNum(s) >= prevCutoff && dayNum(s) < cutoff);
      const checked = checklist.filter(c => (row.checks || []).includes(c.id));
      const qPct = maxPts ? Math.round(checked.reduce((t, c) => t + weight(c), 0) / maxPts * 100) : 0;
      const sig = signals(row, cutoff);
      const weeks = Array.from({ length: WEEKS }, (_, i) => {
        const hi = TODAY_N - 7 * (WEEKS - 1 - i), lo = hi - 6;
        return eng.filter(s => dayNum(s) >= lo && dayNum(s) <= hi).length;
      });
      return {
        row, abv, eng, inWin, prev, checked, sig, weeks, qPct,
        q: qualLevel(qPct / 100),
        e: engLevel(inWin.length), s: sigLevel(sig.length),
      };
    });

    // Big rocks: the ROCKS largest accounts by ABV, minus any tied with the next one (no arbitrary picks among equals)
    const total = rows.reduce((a, r) => a + r.abv, 0);
    const ranked = rows.filter(r => r.abv > 0).sort((a, b) => b.abv - a.abv);
    const bar = ranked.length > ROCKS ? ranked[ROCKS].abv : 0;
    let run = 0;
    for (const r of ranked.slice(0, ROCKS)) if (r.abv > bar) { r.rock = true; run += r.abv; }
    for (const r of rows) r.call = callout(r);
    return { rows, total, rockAbv: run };
  }

  // One talking point per row; first matching rule wins.
  function callout(r) {
    if (r.rock && !r.inWin.length) return ["alert", "Big rock, no recent touch"];
    if (r.sig.length >= 2 && !r.inWin.length) return ["alert", "Opening, no contact"];
    if (!r.inWin.length && r.prev.length) return ["alert", "Gone cold"];
    if (r.e >= 2 && !r.checked.length) return ["note", "Busy, nothing checked yet"];
    if (r.rock && r.e >= 2) return ["good", "Big rock, getting time"];
    if (r.e >= 2 && r.q >= 2) return ["good", "Moving"];
    return null;
  }

  // ---------- rendering ----------
  function render() {
    document.documentElement.dataset.view = view;
    if (view === "plays") return renderPlays();
    const a = analyze();
    const secs = data.settings.sections || [];
    const visible = a.rows.filter(r => section === "all" || r.row.section === section);
    renderTiles(a, visible);

    const table = $("#grid");
    table.className = "hm-table";
    table.replaceChildren(el("thead", {}, el("tr", {},
      el("th", { text: "Account" }),
      el("th", { class: "c", text: "Qualification", title: "Share of weighted checklist points checked" }),
      el("th", { class: "c", text: "Engagement", title: `Days you worked the account, last ${days} days` }),
      el("th", { class: "c", text: "Signals", title: `Agency news and research findings, last ${days} days` }),
      el("th", { class: "hm-trend", text: `Trend (${WEEKS} wk)`, title: "Days worked per week" }),
      el("th", { class: "r", text: "ABV" }),
      el("th", { text: "Talking point" }))));
    const tb = el("tbody");
    for (const s of secs) {
      if (section !== "all" && s.id !== section) continue;
      const list = a.rows.filter(r => r.row.section === s.id).sort((x, y) => y.abv - x.abv || x.row.account.localeCompare(y.row.account));
      if (!list.length) continue;
      const sum = list.reduce((t, r) => t + r.abv, 0);
      tb.append(el("tr", { class: "sec" }, el("td", { colspan: "7" }, s.name,
        el("span", { class: "meta", text: `${list.length} accounts · ${money(sum)} ABV` }))));
      for (const r of list) tb.append(rowEl(r));
    }
    table.append(tb);
    $("#asof").textContent = `As of ${short(TODAY)} · ${visible.length} accounts`;
    renderHow();
  }

  function rowEl(r) {
    const checklist = data.settings.checklist || [];
    const last = r.eng[r.eng.length - 1];
    const acct = el("td", { class: "hm-acct" },
      r.rock ? el("span", { class: "rock", title: "Big rock: one of the largest accounts by ABV", text: "◆" }) : null,
      el("a", { href: "/#" + encodeURIComponent(r.row.id), text: r.row.account || "(unnamed)", title: "Open in the pipeline" }),
      el("span", { class: "last", text: last ? `Last touch ${short(last)}` : "No touch logged" }));
    const unchecked = checklist.filter(c => !r.checked.includes(c));
    const lbl = (c) => `${c.label} (×${weight(c)})`;
    const qTitle = `${r.qPct}% of weighted checklist points\nChecked: ${r.checked.map(lbl).join(", ") || "none"}\nNot yet: ${unchecked.map(lbl).join(", ") || "none"}`;
    const eTitle = r.inWin.length ? `Worked on ${r.inWin.length} day(s): ${r.inWin.slice().reverse().map(short).join(", ")}` : `No logged work in the last ${days} days`;
    const sTitle = r.sig.length ? r.sig.slice(0, 8).map(x => "• " + x.line.slice(0, 160)).join("\n") + (r.sig.length > 8 ? `\n…and ${r.sig.length - 8} more` : "") : "No dated news or research findings";
    return el("tr", { "data-id": r.row.id },
      acct,
      heat(r.q, r.checked.length ? `${r.qPct}%` : "—", qTitle),
      heat(r.e, r.inWin.length ? `${r.inWin.length} day${r.inWin.length === 1 ? "" : "s"}` : "—", eTitle),
      heat(r.s, r.sig.length ? String(r.sig.length) : "—", sTitle),
      el("td", { class: "hm-trend" }, spark(r.weeks)),
      el("td", { class: "hm-abv r", text: r.abv ? money(r.abv) : "—" }),
      el("td", { class: "hm-call" }, r.call ? el("b", { class: r.call[0], text: r.call[1] }) : null));
  }

  const heat = (lvl, text, title) => el("td", { class: "hm-cell c" }, el("span", { class: "h" + lvl, text, title }));

  function spark(weeks) {
    const w = 9, h = 22, s = svg("svg", { width: WEEKS * w, height: h, viewBox: `0 0 ${WEEKS * w} ${h}`, role: "img" });
    s.append(Object.assign(svg("title"), { textContent: "Days worked per week, oldest to newest: " + weeks.join(", ") }));
    weeks.forEach((n, i) => {
      const bh = n ? Math.max(3, Math.min(1, n / 5) * (h - 2)) : 2;
      s.append(svg("rect", { x: i * w + 1, y: h - bh, width: w - 2, height: bh, rx: 1, fill: n ? "var(--h3)" : "var(--h0)" }));
    });
    return s;
  }

  // Headline numbers shared by the tiles and the slide; openings/cooling count only the accounts in `list`.
  function stats(a, list) {
    const engTotal = a.rows.reduce((t, r) => t + r.inWin.length, 0);
    const engRock = a.rows.filter(r => r.rock).reduce((t, r) => t + r.inWin.length, 0);
    return {
      engTotal, rocks: a.rows.filter(r => r.rock),
      abvPct: a.total ? Math.round(a.rockAbv / a.total * 100) : 0,
      effPct: engTotal ? Math.round(engRock / engTotal * 100) : 0,
      opening: list.filter(r => r.call && r.call[1] === "Opening, no contact"),
      cold: list.filter(r => r.call && (r.call[1] === "Gone cold" || r.call[1] === "Big rock, no recent touch")),
    };
  }

  function renderTiles(a, visible) {
    const { engTotal, rocks, abvPct, effPct, opening, cold } = stats(a, visible);
    const names = (list) => list.slice(0, 4).map(r => r.row.account).join(", ") + (list.length > 4 ? ` +${list.length - 4} more` : "");

    const bar = el("div", { class: "hm-bar", title: `Time share ${effPct}% · gold mark = ABV share ${abvPct}%` },
      el("i", { style: `width:${effPct}%` }), el("b", { style: `left:calc(${abvPct}% - 1px)` }));
    $("#tiles").replaceChildren(
      tile("lead", "Big rocks", money(a.rockAbv), `${abvPct}% of ABV sits in the ${rocks.length} largest accounts (of ${money(a.total)} total).`),
      tile("lead", `Time on big rocks · ${days} days`, engTotal ? `${effPct}%` : "—",
        engTotal ? `of the days I worked accounts went to big rocks. Gold mark: their ${abvPct}% share of ABV.` : "No logged work in this window yet.", bar),
      tile("", "Openings, no contact", String(opening.length), opening.length ? names(opening) : "Every account with fresh signals has been touched."),
      tile("", "Cooling off", String(cold.length), cold.length ? names(cold) : "No big rock or recently active account has gone quiet."));
  }
  const tile = (cls, k, v, s, extra) => el("div", { class: "hm-tile " + cls }, el("div", { class: "k", text: k }), el("div", { class: "v", text: v }), el("div", { class: "s", text: s }), extra || null);

  function renderHow() {
    const tagNames = tags.map(t => `${t.tag} (${t.name})`).join(", ") || "none";
    const items = [
      ["Big rocks ◆", `Up to the ${ROCKS} largest accounts by ABV (accounts tied at the cutoff are left out). ABV comes from the pipeline (ROM-linked accounts use the ROM total).`],
      ["Qualification", "Share of the checklist's weighted points that are checked; each item's weight (1–5) is set in Settings. Light = up to a third, medium = up to two thirds, darkest = more."],
      ["Engagement", `Distinct days I worked the account in the window: my diary entries, my edits in the app, edits the AI Assistant made in a conversation with me, and dated notes in Commentary I wrote myself ("10/18: …"). Scheduled AI research (Latest, web-research diary entries), commentary written automatically from the diary and Renewal & forecast bookkeeping (motion, forecast, sentiment, renewal, ISG EAR/ARR, play status) are never counted, and neither are bulk passes (the same field changed on ${BULK}+ accounts within an hour, like a data cleanup); Commentary edits by me or the AI Assistant always count. Heat scales with the window: for 30 days, 1 day = light, 2–4 = medium, 5+ = darkest.`],
      ["Signals", `Latest items dated inside the window (SAM.gov, USAspending, news, AI inventories) plus every current research-prompt finding (${tagNames}). 1–2 = light, 3–5 = medium, 6+ = darkest.`],
      ["Trend", `Days worked per week for the last ${WEEKS} weeks, oldest on the left.`],
      ["Talking points", "First match wins: big rock with no touch in the window · 2+ signals but no touch (opening, no contact) · active in the previous window but not this one (gone cold) · medium+ engagement with nothing on the checklist checked · big rock with medium+ engagement · medium+ engagement and qualification (moving)."],
      ["Slide", "Present and Export slide always cover the whole pipeline for the selected window: the four headline numbers, every big rock, and the largest other accounts with a warning talking point."],
      ["History", "The change log covers edits since Oct 16, 2026; diary entries and Commentary notes count from whenever they're dated."],
    ];
    $("#how").replaceChildren(el("dl", {}, ...items.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])));
  }

  function renderControls() {
    for (const b of document.querySelectorAll("#view button")) b.setAttribute("aria-selected", String(b.dataset.view === view));
    for (const b of document.querySelectorAll("#win button")) b.setAttribute("aria-selected", String(+b.dataset.days === days));
    const seg = $("#secs");
    const opts = [["all", "All"], ...(data.settings.sections || []).map(s => [s.id, s.name])];
    seg.replaceChildren(...opts.map(([id, name]) => el("button", { type: "button", "aria-selected": String(id === section), text: name,
      onclick: () => { section = id; store.set("section", id); renderControls(); render(); } })));
  }

  // ---------- solution plays view (the QBR account heat map) ----------
  // One row per account: sentiment, addressable ABV, dollars per solution play colored by that play's bands
  // (PlayHeat in plays.js), ISG EAR and ARR. Read-only; edit on the account's Deal and Products & plays tabs.
  // the QBR legend's wording for the Deal tab's three sentiments
  const SENTIMENT = { positive: "Mostly positive", mixed: "Mixed / challenged", churn: "Negative" };
  const NAVY = "1F4E79", PL_ROWS = 12;
  const plays = () => data.settings.plays || [];
  const fyLabel = () => ((data.settings.target || {}).fy || "FY27").toUpperCase();
  function playCols() {
    return [
      { text: "Account", head: NAVY }, { text: "Sentiment", head: NAVY }, { text: "Addressable ABV", head: NAVY },
      ...plays().map(p => ({ text: p.name, sub: p.platform || "", head: PlayHeat.HEAD[p.id] || NAVY })),
      { text: `ISG ${fyLabel()} EAR`, head: NAVY }, { text: "ISG ARR", head: NAVY },
    ];
  }
  // cells: {text, fill?, src?} per column
  function playRow(row) {
    const abv = parseAbv(row.abv), m = (v) => parseAbv(v) ? money(parseAbv(v)) : "";
    return [
      { text: row.account || "(unnamed)" },
      { text: SENTIMENT[row.sentiment] || "", fill: PlayHeat.SENTIMENT_FILL[row.sentiment] },
      { text: abv ? money(abv) : "" },
      ...plays().map(p => {
        const c = PlayHeat.cell(row, p, plays());
        return { text: c.text, fill: PlayHeat.FILL[c.band], src: c.source,
          title: `${p.name}: ${c.text || "not set"}${c.source === "rom" ? " (from the ROM)" : c.source === "typed" ? " (typed)" : ""}` };
      }),
      { text: m(row.isgEar) }, { text: m(row.isgArr) },
    ];
  }
  function playGroups() {
    return (data.settings.sections || []).filter(s => section === "all" || s.id === section).map(s => ({
      name: s.name,
      rows: data.rows.filter(r => r.section === s.id).sort((x, y) => parseAbv(y.abv) - parseAbv(x.abv) || (x.account || "").localeCompare(y.account || "")),
    })).filter(g => g.rows.length);
  }
  function legendRows() {
    const pl = plays(), blank = { text: "" }, L = pl.map(p => PlayHeat.legend(p));
    const line = (sent, band) => [{ text: "X" }, sent ? { text: SENTIMENT[sent], fill: PlayHeat.SENTIMENT_FILL[sent] } : blank, blank,
      ...L.map(l => ({ text: l[band], fill: PlayHeat.FILL[band] })), blank, blank];
    return [line("positive", "hi"), line("mixed", "mid"), line("churn", "low"), line(null, "zero"), line(null, "white")]
      .map((cells, i) => i > 2 ? [blank, ...cells.slice(1)] : cells);
  }
  const headCell = (c) => el("th", { style: `background:#${c.head}` }, c.text, c.sub ? el("br") : null, c.sub || null);
  const bodyCell = (c, i) => el("td", { class: [i === 0 ? "acct" : "", c.src === "rom" ? "src-rom" : ""].join(" ").trim(),
    style: c.fill ? `background:#${c.fill}` : null, title: c.title || null, text: c.text });

  function renderPlays() {
    const cols = playCols(), groups = playGroups();
    const tb = el("tbody");
    for (const g of groups) {
      const sum = g.rows.reduce((t, r) => t + parseAbv(r.abv), 0);
      tb.append(el("tr", { class: "sec" }, el("td", { colspan: String(cols.length) }, g.name,
        el("span", { class: "meta", text: `${g.rows.length} accounts · ${money(sum)} ABV` }))));
      for (const row of g.rows) {
        const cells = playRow(row).map(bodyCell);
        cells[0].replaceChildren(el("a", { href: "/#" + encodeURIComponent(row.id), text: row.account || "(unnamed)", title: "Open in the pipeline" }));
        tb.append(el("tr", { "data-id": row.id }, ...cells));
      }
    }
    $("#grid").className = "pl-table";
    $("#grid").replaceChildren(el("thead", {}, el("tr", {}, ...cols.map(headCell))), tb);
    $("#pl-legend").replaceChildren(el("thead", {}, el("tr", {}, ...cols.map(headCell))),
      el("tbody", {}, ...legendRows().map(cells => el("tr", {}, ...cells.map(bodyCell)))));
    const n = groups.reduce((t, g) => t + g.rows.length, 0);
    $("#asof").textContent = `As of ${short(TODAY)} · ${n} accounts · italic = from the ROM`;
  }

  // Slides: each section in pages of PL_ROWS accounts, then the legend as the appendix.
  function playSlides() {
    const cols = playCols(), out = [];
    for (const g of playGroups()) {
      for (let i = 0; i < g.rows.length; i += PL_ROWS) {
        out.push({ title: `Account Heat Map: ${g.name}${i ? " (cont.)" : ""}`, cols, rows: g.rows.slice(i, i + PL_ROWS).map(playRow),
          footer: `As of ${short(TODAY)}, ${TODAY.slice(0, 4)}. Play dollars typed per account or taken from its ROM; colors per play are in the legend.` });
      }
    }
    out.push({ title: "Legend for Heat Maps", cols, rows: legendRows(), legend: true,
      footer: "Green, yellow and gray bands are set per solution play. $0 = lost / at risk. White Space = no spend yet." });
    return out;
  }
  // column widths in inches, shared by the slide and the PowerPoint table
  function playColW(n) {
    const fixed = [1.9, 1.45, 1.05], tail = [1.0, 0.9];
    const w = (12.63 - [...fixed, ...tail].reduce((a, b) => a + b)) / Math.max(1, n - 5);
    return [...fixed, ...Array(Math.max(0, n - 5)).fill(w), ...tail];
  }
  function playSlideNode(m) {
    const colW = playColW(m.cols.length);
    return el("div", { class: "slide pl-slide" + (m.legend ? " pl-legend" : "") }, el("h2", { text: m.title }),
      el("table", { class: "pl-table" + (m.legend ? " pl-legend" : "") },
        el("colgroup", {}, ...colW.map(w => el("col", { style: `width:${w / 12.63 * 100}%` }))),
        el("tr", {}, ...m.cols.map(headCell)),
        ...m.rows.map(cells => el("tr", {}, ...cells.map(bodyCell)))),
      el("div", { class: "foot", text: m.footer }));
  }
  async function exportPlays() {
    if (typeof PptxGenJS === "undefined") { alert("PowerPoint library failed to load."); return; }
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";
    pptx.title = "Sales Workbench Account Heat Map";
    const X = 0.35, W = 12.63, border = { type: "solid", pt: 0.75, color: "BFC5CC" };
    for (const m of playSlides()) {
      const s = pptx.addSlide();
      s.background = { color: "FFFFFF" };
      s.addText(m.title, { x: X, y: 0.22, w: W, h: 0.7, fontFace: "Arial", fontSize: 28, color: "00669A" });
      const colW = playColW(m.cols.length);
      s.addTable([
        m.cols.map(c => ({ text: c.sub ? `${c.text}\n${c.sub}` : c.text, options: { bold: true, color: "FFFFFF", fill: { color: c.head }, align: "center", fontSize: 10 } })),
        ...m.rows.map(cells => cells.map((c, i) => ({ text: c.text, options: {
          align: i === 0 ? "left" : "center", bold: i === 0 || !!m.legend, italic: !!m.legend || c.src === "rom",
          ...(c.fill ? { fill: { color: c.fill } } : {}) } }))),
      ], { x: X, y: 1.05, w: W, colW, fontFace: "Arial", fontSize: 10, color: "1A1A1A", border, valign: "middle", margin: 0.05, autoPage: false,
        rowH: m.legend ? 0.5 : 0.4 });
      s.addText(m.footer, { x: X, y: 6.95, w: W, h: 0.35, fontFace: "Arial", fontSize: 10, color: "5A6470", valign: "top" });
    }
    await pptx.writeFile({ fileName: `Account_Heat_Map_${TODAY}.pptx` });
  }

  // ---------- exec slide (Present + PowerPoint, 13.33 x 7.5 in like the pipeline deck) ----------
  // Always the whole pipeline: the four headline numbers, the big rocks with their heat, and the other accounts
  // with a warning talking point (largest first) as conversation starters.
  const HEAT_HEX = ["EEF1F4", "C9DCEC", "6F9DC8", "1F4E79"], SIDE_MAX = 7;
  function slideModel() {
    const a = analyze(), st = stats(a, a.rows);
    const rows = st.rocks.sort((x, y) => y.abv - x.abv).map(r => ({
      cells: [r.row.account, r.checked.length ? `${r.qPct}%` : "—", r.inWin.length ? `${r.inWin.length} day${r.inWin.length === 1 ? "" : "s"}` : "—",
        r.sig.length ? String(r.sig.length) : "—", money(r.abv), r.call ? r.call[1] : ""],
      heat: [null, r.q, r.e, r.s, null, null],
    }));
    const others = a.rows.filter(r => !r.rock && r.call && r.call[0] === "alert").sort((x, y) => y.abv - x.abv);
    return {
      title: "Big Rocks: Where the Time Goes",
      stats: [
        [money(a.rockAbv), `in ${st.rocks.length} big rocks, ${st.abvPct}% of ABV`],
        [st.engTotal ? `${st.effPct}%` : "—", `of my working days went to big rocks`],
        [String(st.opening.length), "openings with no contact yet"],
        [String(st.cold.length), "accounts cooling off"],
      ],
      cols: ["Big rock", "Qualification", "Engagement", "Signals", "ABV", "Talking point"],
      rows,
      side: others.slice(0, SIDE_MAX).map(r => `${r.row.account} (${money(r.abv)}): ${r.call[1].toLowerCase()}`),
      more: Math.max(0, others.length - SIDE_MAX),
      footer: `As of ${short(TODAY)}, ${TODAY.slice(0, 4)} · last ${days} days. Qualification = weighted checklist points checked. Engagement = days I worked the account (diary, edits, dated notes; automated research excluded). Signals = dated agency news and research findings.`,
    };
  }
  const SLIDE_COLW = [1.9, 1.3, 1.3, 0.85, 0.9, 2.2];  // inches; 8.45 total, side panel takes the rest

  function slideNode(m) {
    const align = (i) => i === 0 || i === 5 ? "" : i === 4 ? "r" : "c";
    const t = el("table", { class: "hs-table" },
      el("colgroup", {}, ...SLIDE_COLW.map(w => el("col", { style: `width:${(w / 8.45) * 100}%` }))),
      el("tr", {}, ...m.cols.map((c, i) => el("th", { class: align(i), text: c }))),
      ...m.rows.map(r => el("tr", {}, ...r.cells.map((c, i) => el("td", {
        class: [align(i), r.heat[i] == null ? "" : "h" + r.heat[i]].join(" ").trim(),
        style: r.heat[i] == null ? "" : `background:#${HEAT_HEX[r.heat[i]]}`, text: c })))));
    const side = el("div", { class: "hs-side" }, el("h3", { text: "Worth a conversation" }),
      m.side.length ? el("ul", {}, ...m.side.map(x => el("li", { text: x }))) : el("p", { text: "Nothing flagged outside the big rocks." }),
      m.more ? el("p", { class: "more", text: `+${m.more} more on the heat map` }) : null);
    return el("div", { class: "slide hm-slide" }, el("h2", { text: m.title }),
      el("div", { class: "hs-stats" }, ...m.stats.map(([v, k]) => el("div", { class: "hs-stat" }, el("b", { text: v }), el("span", { text: k })))),
      el("div", { class: "hs-body" }, t, side), el("div", { class: "foot", text: m.footer }));
  }

  // Present: the engagement view is one slide; the plays view is a slide per section page plus the legend.
  let slideAt = 0;
  const slideList = () => view === "plays" ? playSlides().map(m => () => playSlideNode(m)) : [() => slideNode(slideModel())];
  function present() {
    const p = $("#present"), stage = $("#stage");
    slideAt = 0;
    const show = () => {
      const list = slideList();
      slideAt = Math.min(slideAt, list.length - 1);
      const node = list[slideAt]();
      $("#present-hint").textContent = list.length > 1 ? `${slideAt + 1} / ${list.length} · click or → for next, ← back, Esc to exit` : "Esc or click to exit";
      const scale = Math.min(window.innerWidth / 1920, (window.innerHeight - 30) / 1080);
      node.style.transform = `scale(${scale})`;
      stage.style.width = 1920 * scale + "px"; stage.style.height = 1080 * scale + "px";
      stage.replaceChildren(node);
    };
    p.hidden = false; show();
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    present.show = show;
  }
  function closePresent() {
    $("#present").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  async function exportSlide() {
    if (typeof PptxGenJS === "undefined") { alert("PowerPoint library failed to load."); return; }
    const m = slideModel();
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";
    pptx.title = "Sales Workbench Heat Map";
    const X = 0.35, W = 12.63;
    const s = pptx.addSlide();
    s.background = { color: "FFFFFF" };
    s.addText(m.title, { x: X, y: 0.22, w: W, h: 0.7, fontFace: "Arial", fontSize: 30, color: "00669A" });
    const gap = 0.2, sw = (W - gap * 3) / 4;
    m.stats.forEach(([v, k], i) => {
      const x = X + i * (sw + gap);
      s.addShape(pptx.ShapeType.rect, { x, y: 1.0, w: sw, h: 0.95, fill: { color: "F4F6F8" }, line: { color: "F4F6F8", width: 0 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 1.0, w: 0.06, h: 0.95, fill: { color: "1F4E79" }, line: { color: "1F4E79", width: 0 } });
      s.addText([{ text: v, options: { fontSize: 24, bold: true, color: "1F4E79", breakLine: true } }, { text: k, options: { fontSize: 11, color: "5A6470" } }],
        { x: x + 0.18, y: 1.0, w: sw - 0.25, h: 0.95, fontFace: "Arial", valign: "middle", margin: 0 });
    });
    const border = { type: "solid", pt: 1, color: "1A1A1A" };
    const align = (i) => i === 0 || i === 5 ? "left" : i === 4 ? "right" : "center";
    s.addTable([
      m.cols.map((c, i) => ({ text: c, options: { bold: true, color: "FFFFFF", fill: { color: "1F4E79" }, align: align(i), fontSize: 11 } })),
      ...m.rows.map(r => r.cells.map((c, i) => ({ text: c, options: {
        align: align(i), color: r.heat[i] >= 2 ? "FFFFFF" : "1A1A1A", ...(r.heat[i] == null ? {} : { fill: { color: HEAT_HEX[r.heat[i]] } }) } }))),
    ], { x: X, y: 2.2, w: 8.45, colW: SLIDE_COLW, fontFace: "Arial", fontSize: m.rows.length > 8 ? 11 : 12, border, valign: "middle", margin: 0.06, autoPage: false });
    const sx = X + 8.45 + 0.3, swid = X + W - sx;
    s.addText("Worth a conversation", { x: sx, y: 2.2, w: swid, h: 0.35, fontFace: "Arial", fontSize: 14, bold: true, color: "1F4E79", margin: 0 });
    // plain "•" text rather than PowerPoint bullets, which Keynote and Quick Look indent unpredictably
    const items = m.side.length ? m.side.map(t => ({ text: "•  " + t, options: { breakLine: true, paraSpaceAfter: 6 } }))
      : [{ text: "Nothing flagged outside the big rocks." }];
    if (m.more) items.push({ text: `+${m.more} more on the heat map`, options: { color: "5A6470" } });
    s.addText(items, { x: sx, y: 2.6, w: swid, h: 4.1, fontFace: "Arial", fontSize: 12, color: "1A1A1A", valign: "top", margin: 0 });
    s.addText(m.footer, { x: X, y: 6.85, w: W, h: 0.45, fontFace: "Arial", fontSize: 10, color: "5A6470", valign: "top" });
    await pptx.writeFile({ fileName: `Heat_Map_${TODAY}.pptx` });
  }

  $("#btn-present").addEventListener("click", () => data && present());
  $("#btn-export").addEventListener("click", () => data && (view === "plays" ? exportPlays() : exportSlide()).catch(err => alert("Export failed: " + err.message)));
  const step = (d) => {
    const n = slideList().length;
    if (slideAt + d >= n) return closePresent();
    slideAt = Math.max(0, slideAt + d); present.show();
  };
  $("#present").addEventListener("click", () => step(1));
  document.addEventListener("keydown", (e) => {
    if ($("#present").hidden) return;
    if (e.key === "Escape") closePresent();
    else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); step(-1); }
  });
  window.addEventListener("resize", () => { if (!$("#present").hidden && present.show) present.show(); });

  // ---------- load ----------
  async function getJson(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 401) { location.href = "/auth/login?next=/heatmap.html"; throw new Error("signed out"); }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  document.querySelectorAll("#view button").forEach(b => b.addEventListener("click", () => {
    view = b.dataset.view; store.set("view", view); renderControls(); render();
  }));
  document.querySelectorAll("#win button").forEach(b => b.addEventListener("click", () => {
    days = +b.dataset.days; store.set("days", String(days)); renderControls(); render();
  }));
  $("#btn-print").addEventListener("click", () => window.print());

  // Fetch everything and redraw. Runs on open and again whenever the tab comes back into view, so weights changed
  // in Settings or a diary entry added in another tab show up without a reload.
  let loading = false, loadedAt = 0;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const [d, ch, pr] = await Promise.all([
        getJson("/api/data"),
        getJson("/api/changes?days=180&skip=latest,diary,settings").catch(() => ({ changes: [] })),
        getJson("/api/prompts").catch(() => ({ prompts: [] })),
      ]);
      data = d.data || d;
      changes = ch.changes || [];
      tags = (pr.prompts || []).filter(p => p.enabled !== false && p.tag);
      if (!(data.settings.sections || []).some(s => s.id === section)) section = "all";
      renderControls(); render();
      if (!$("#present").hidden && present.show) present.show();
      loadedAt = Date.now();
      $("#status").textContent = "";
      $("#status").className = "status";
    } catch (e) {
      $("#status").textContent = "Couldn’t load data";
      $("#status").className = "status error";
    } finally { loading = false; }
  }
  const refresh = () => { if (document.visibilityState === "visible" && Date.now() - loadedAt > 3000) load(); };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);

  days = [30, 90, 180].includes(+store.get("days")) ? +store.get("days") : 30;
  section = store.get("section") || "all";
  view = store.get("view") === "engagement" ? "engagement" : "plays";
  document.documentElement.dataset.view = view;
  load();
})();
