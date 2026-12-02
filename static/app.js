/* Sales Targets — client app. Data lives on the server (data.json). */
(function () {
  "use strict";

  // Products: chip label and full name. This copy's set comes from /api/products.js (products.py, TS_PRODUCTS);
  // the list below is the Tanzu set, used only if that script didn't load.
  const OFFERINGS = window.TS_PRODUCTS || [
    { key: "spring", short: "TSSE", label: "TrueSource Spring Enterprise" },
    { key: "ta", short: "TSTA", label: "TrueSource Trusted Artifacts" },
    { key: "ds", short: "TSDS", label: "TrueSource Data Services" },
    { key: "vks", short: "VKS", label: "vSphere Kubernetes Service" },
    { key: "vdf", short: "VDF", label: "vDefend" },
    { key: "tp", short: "TP", label: "Tanzu Platform" },
    { key: "tdi", short: "TDI", label: "Tanzu Data Intelligence" },
    { key: "am", short: "AM", label: "AgentMinder" },
    { key: "ps", short: "PS", label: "Professional Services" },
  ];
  const COLS = [
    { key: "account", label: "Account Name", w: 0.10 },
    { key: "stage", label: "Milestone", w: 0.08 },
    { key: "useCase", label: "Use Case", w: 0.23 },
    { key: "quarter", label: "Quarter", w: 0.08 },
    { key: "products", label: "Products", w: 0.07, slideOnly: true },
    { key: "abv", label: "ABV $", w: 0.10 },
    { key: "commentary", label: "Commentary - Next Steps, VCF EAR $ (if applicable)", w: 0.34 },
  ];
  // Starter qualification checklist; the live list is data.settings.checklist (edited in Settings).
  const STARTER_CHECKLIST = [
    { id: "tam", label: "Working with TAM", phrase: "Working with TAM." },
    { id: "vcf", label: "VCF Deployed", phrase: "VCF deployed." },
    { id: "ela", label: "Part of ELA Proposal", phrase: "Part of ELA proposal." },
    { id: "poc", label: "POC in Progress", phrase: "POC in progress." },
  ];
  // Account Narrative headings (mirrored in mcp_server.py NARRATIVE). Never on slides.
  const NARRATIVE = [
    { key: "people", label: "People", hint: "Who we're targeting and who we already work with: role, office, stance." },
    { key: "org", label: "Organization", hint: "Divisions, departments, programs and how they relate." },
    { key: "agency", label: "Agency strategy & priorities", hint: "Mission priorities, modernization plans, mandates, budget." },
    { key: "challenges", label: "Challenges & pain points", hint: "What's hurting them: tech debt, audits, staffing, deadlines." },
    { key: "competition", label: "Competitive landscape", hint: "Incumbents, competing products and partners, renewal timing." },
    { key: "plan", label: "Our strategy & next steps", hint: "How we win here and what happens next." },
  ];
  // Starter sales milestones (Broadcom's list); the live list is data.settings.stages (edited in Settings).
  // The code calls them stages (row.stage); the UI says Milestone, since Broadcom's "Sales Stage" is the forecast field.
  const STARTER_STAGES = [
    { id: "na", label: "N/A" },
    { id: "s0", label: "1-Prospect" },
    { id: "s1", label: "2-Discovery" },
    { id: "s3", label: "3-Verify" },
    { id: "s4", label: "4-Prove" },
    { id: "s5", label: "5-Propose" },
  ];
  // Renewal & forecast fields, for the QBR "Territory Overview" and "Account Summary – Renewals" views.
  // Stored as the first value of each pair; mirrored in server.py (change log) and mcp_server.py.
  const MOTIONS = [["prospect", "Prospect"], ["renewal", "Renewal"], ["out", "Qualified out"]];
  const SENTIMENTS = [["positive", "Broadly positive"], ["mixed", "Mixed / challenged"], ["churn", "Challenged / churn"]];
  // FORECASTS is Broadcom's "Sales Stage" (field row.forecast); Closed + Committed + Upside count toward the forecast.
  const FORECASTS = [["pipeline", "Pipeline"], ["best", "Upside"], ["commit", "Committed"], ["closed", "Closed"], ["lost", "Expected Lost"], ["invalid", "Invalid"]];
  const IN_FORECAST = ["closed", "commit", "best"];
  const PLAY_STATUS = [["opp", "Opportunity"], ["landed", "Landed"], ["white", "Whitespace"], ["lost", "Lost / at risk"]];
  const optLabel = (list, v) => (list.find(x => x[0] === v) || [null, ""])[1];
  // Starter solution plays; the live list is data.settings.plays (edited in Settings, since marketing renames them).
  // A product can sit in several plays (Tanzu Platform backs both Agent Platform and AI Data Layer).
  const STARTER_PLAYS = window.TS_PLAYS || [
    { id: "pl_spring", name: "TrueSource Spring & Trusted Artifacts", short: "Spring/TA", platform: "", products: ["spring", "ta"] },
    { id: "pl_data", name: "OSS Data", short: "OSS Data", platform: "TrueSource Data", products: ["ds"] },
    { id: "pl_agent", name: "Agent Platform", short: "Agent", platform: "Tanzu Platform", products: ["tp"] },
    { id: "pl_aidata", name: "AI Data Layer", short: "AI Data", platform: "Tanzu Platform", products: ["tp"] },
    { id: "pl_lake", name: "Data Lakehouse", short: "Lakehouse", platform: "Tanzu Data Intelligence", products: ["tdi"] },
  ];
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const mmdd = (iso) => (iso || "").slice(5, 10).replace("-", "/");

  let data = null;          // full document from the server
  let dirty = false;        // unsaved local edits
  let saving = false;
  let base = null;          // the document as the server last had it (rebaseAuto)
  let autoCom = false;      // the server writes commentary from the diary (GET /api/config)
  let saveTimer = null;
  let retryTimer = null;
  let lastSaved = null;

  const $ = (sel, el = document) => el.querySelector(sel);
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

  // ---------- money helpers ----------
  // ABV is always whole dollars: "$487,500".
  function fmtAbv(n) {
    return `$${Math.max(0, Math.round(n || 0)).toLocaleString("en-US")}`;
  }
  function fmtTotal(n) {
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M`;
    if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
    return `$${n}`;
  }
  // "2027-06" → "Jun '27"
  function fmtMonth(ym) {
    const m = /^(\d{4})-(\d{2})/.exec(ym || "");
    return m ? new Date(+m[1], +m[2] - 1, 1).toLocaleString("en-US", { month: "short" }) + " '" + m[1].slice(2) : "";
  }
  function parseAbv(s) {
    const m = /([\d,]*\.?\d+)\s*([KkMm])?/.exec(s || "");
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/,/g, ""));
    if (m[2]) n *= m[2].toLowerCase() === "m" ? 1e6 : 1e3;
    return Math.round(n);
  }
  // ---------- checklist ----------
  function checklist() { return data.settings.checklist; }
  function checkedItems(row) {
    const on = new Set(row.checks || []);
    return checklist().filter(c => on.has(c.id));
  }
  function rowProducts(row) { return OFFERINGS.filter(o => row.offerings && row.offerings[o.key]); }
  function stages() { return data.settings.stages; }
  function plays() { return data.settings.plays; }
  function targetFy() { return ((data.settings.target || {}).fy || "FY27").toUpperCase(); }
  // rows store a stage id; text that predates the pick list is shown as-is
  function stageLabel(row) { const s = stages().find(x => x.id === row.stage); return s ? s.label : (row.stage || ""); }
  // "Q4 FY27 (est.)" -> "Q4 FY27", "FY28" -> "FY28", anything else -> ""
  function quarterKey(q) {
    let m = /\b(Q[1-4])\s*FY\s*'?(\d{2})\b/i.exec(q || "");
    if (m) return `${m[1].toUpperCase()} FY${m[2]}`;
    m = /\bFY\s*'?(\d{2})\b/i.exec(q || "");
    return m ? `FY${m[1]}` : "";
  }
  function quarterOrder(k) {  // FY27 quarters before FY28; a bare FY after its quarters; blanks last
    const m = /^(?:Q([1-4]) )?FY(\d{2})$/.exec(k);
    return m ? Number(m[2]) * 10 + (m[1] ? Number(m[1]) : 5) : 9999;
  }
  function daysSince(iso) {
    if (!iso) return null;
    return Math.floor((new Date(today()) - new Date(iso.slice(0, 10))) / 86400000);
  }
  // rows edited before tracking began count from settings.trackingSince
  function rowAge(row) { return daysSince(row.touchedAt || data.settings.trackingSince); }
  function isStale(row) { const a = rowAge(row); return a != null && a > (Number(data.settings.staleDays) || 30); }
  // any edit in the app counts as an update for the stale flag
  function touch(row) {
    row.touchedAt = today();
    const tr = document.querySelector(`tr[data-id="${row.id}"]`);
    const b = tr && $(".stale-badge", tr);
    if (b) b.remove();
  }
  // Commentary as shown on slides: free text, then a blank line and the checked items' phrases in
  // [brackets] (italic on slides, so they read apart from the free text).
  // An ABV that is just the products' default minimums gets an asterisk; custom ABVs don't.
  function slideCommentary(row) {
    const items = checkedItems(row).map(c => c.phrase || c.label).join(" ");
    return { text: (row.commentary || "").trim(), checks: items ? `[${items}]` : "" };
  }
  function slideCell(row, key) {
    if (key === "products") return rowProducts(row).map(o => o.short).join("\n");
    if (key === "stage") return stageLabel(row);
    if (key === "abv") return row.abv || "";
    if (key !== "commentary") return row[key] || "";
    const { text, checks } = slideCommentary(row);
    return [text, checks].filter(Boolean).join("\n\n");
  }

  // ---------- status / banner / toast ----------
  function setStatus(text, cls) {
    const s = $("#status");
    s.textContent = text;
    s.className = "status" + (cls ? " " + cls : "");
  }
  function banner(kind, msg, buttons = []) {
    const b = $("#banner");
    b.replaceChildren();
    if (!kind) { b.hidden = true; return; }
    b.className = "banner " + kind;
    b.append(el("span", { text: msg }));
    for (const [label, fn] of buttons) b.append(el("button", { class: "btn small", text: label, onclick: fn }));
    b.hidden = false;
  }
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2800);
  }

  // ---------- server I/O ----------
  // A deploy changes X-App-Build; offer a reload so this tab doesn't keep running old code.
  let build = null;
  function checkBuild(r) {
    const b = r.headers.get("X-App-Build");
    if (!b) return;
    if (build && b !== build && !dirty) banner("warn", "A newer version of Sales Workbench is available.", [["Reload", () => location.reload()]]);
    build = build || b;
  }
  async function fetchData() {
    const r = await fetch("/api/data", { cache: "no-store" });
    checkBuild(r);
    if (r.status === 401) { location.href = "/auth/login?next=" + encodeURIComponent(location.pathname); throw new Error("signed out"); }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // ---------- commentary written from the diary ----------
  // With a model bound, the server rewrites each account's Commentary from its diary, opportunity review and plan
  // (commentary.py, row.commentaryAuto). Typing in it pins it (row.commentaryPin) until Unpin; a QBR draft is pinned too.
  function synced(d) { base = d ? JSON.parse(JSON.stringify(d)) : null; }
  const canon = (v) => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x);  // Postgres reorders keys
  const AUTO_KEYS = ["commentary", "commentaryAuto", "commentaryPin", "claude"];
  // A save hit 409. When everything changed elsewhere is automatic commentary (or a QBR draft) on rows where this tab
  // didn't change those fields, take the server's values, keep the local edits and save again: no "Keep mine" banner.
  function rebaseAuto(cur) {
    if (!base || !cur) return false;
    const strip = (d) => canon({ ...d, version: 0, updatedAt: "",
      rows: (d.rows || []).map(r => { const x = { ...r }; for (const k of AUTO_KEYS) delete x[k]; return x; }) });
    if (strip(base) !== strip(cur)) return false;
    const was = new Map(base.rows.map(r => [r.id, r])), now = new Map(cur.rows.map(r => [r.id, r]));
    const take = [];
    for (const r of data.rows) {
      const b = was.get(r.id), c = now.get(r.id);
      if (!b || !c) continue;
      for (const k of AUTO_KEYS) {
        if (canon(c[k]) === canon(b[k])) continue;
        if (canon(r[k]) !== canon(b[k])) return false;  // changed here too: a real conflict
        take.push([r, k, c[k]]);
      }
    }
    for (const [r, k, v] of take) { if (v === undefined) delete r[k]; else r[k] = JSON.parse(JSON.stringify(v)); }
    for (const r of new Set(take.map(x => x[0]))) {
      const t = document.querySelector(`tr[data-id="${r.id}"] textarea[aria-label="commentary"]`);
      if (t && document.activeElement !== t) { t.value = r.commentary || ""; autosize(t); }
      refreshComTag(r);
    }
    data.version = cur.version;
    synced(cur);
    return true;
  }
  function pinCommentary(row) {
    if (!autoCom || (row.commentaryPin && row.commentaryPin.kind === "qbr")) return;  // editing a QBR draft keeps it a draft
    if (!row.commentaryPin) { row.commentaryPin = { at: today(), kind: "hand" }; refreshComTag(row); }
  }
  function comTag(row) {
    const box = el("div", { class: "com-tag", "data-com": row.id });
    if (!autoCom) return box;
    const pin = row.commentaryPin, auto = row.commentaryAuto;
    const unpin = el("button", { type: "button", class: "link-btn", text: "Unpin", title: "Go back to commentary written from the diary",
      onclick: () => { delete row.commentaryPin; refreshComTag(row); markDirty(); toast("Commentary will be rewritten from the diary in a few minutes"); } });
    if (pin) {
      const what = pin.kind === "qbr" ? "QBR draft" : pin.kind === "ai" ? "AI Assistant edit" : "Your edit";
      box.classList.add("pinned");
      box.title = "Pinned: not rewritten from the diary until you unpin it";
      box.append(`📌 ${what} ${mmdd(pin.at)} · `, unpin);
    } else if (auto && (row.commentary || "").trim() === (auto.text || "").trim()) {
      box.title = "Written automatically from the diary, opportunity review and plan. Type in it to pin your own wording.";
      box.textContent = auto.through ? `Auto · from diary through ${mmdd(auto.through)}` : "Auto · from the opportunity review";
    } else if (auto) {
      box.textContent = "Rewriting from the diary in a few minutes";
    }
    return box;
  }
  function refreshComTag(row) {
    for (const t of document.querySelectorAll(`.com-tag[data-com="${CSS.escape(row.id)}"]`)) t.replaceWith(comTag(row));
  }

  function markDirty() {
    if (document.documentElement.classList.contains("viewer")) return;  // view only: nothing to save
    dirty = true;
    setStatus("Unsaved changes…", "dirty");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
  }

  let refreshAfterSave = false;
  async function save(force = false) {
    if (saving) { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); return; }
    if (!dirty && !force) return;
    saving = true;
    setStatus("Saving…", "dirty");
    const snapshotVersion = data.version;
    let body;
    try { body = JSON.stringify({ data, force }); } catch (e) { saving = false; return; }
    try {
      const r = await fetch("/api/data", { method: "PUT", headers: { "Content-Type": "application/json" }, body });
      if (r.status === 401) {  // SSO session expired: keep the edits in this tab, let Jeff sign in again
        saving = false;
        setStatus("Not saved — signed out", "error");
        banner("error", "Your sign-in expired, so your latest edits aren’t saved. Copy anything important, then sign in again.", [
          ["Sign in", () => { dirty = false; location.href = "/auth/login?next=" + encodeURIComponent(location.pathname); }],
        ]);
        return;
      }
      if (r.status === 410) {  // this copy was retired
        const j = await r.json();
        saving = false;
        setStatus("Not saved — this copy moved", "error");
        banner("error", "Sales Workbench moved. Your latest edits here aren’t saved; copy anything important, then open the new address.", [
          ["Open new address", () => { dirty = false; location.href = j.url; }],
        ]);
        return;
      }
      if (r.status === 409) {
        const j = await r.json();
        saving = false;
        if (!force && rebaseAuto(j.current)) { dirty = true; save(); return; }
        setStatus("Not saved — changed elsewhere", "error");
        banner("warn", "This list was changed on another device since you loaded it. Your latest edits are not saved yet.", [
          ["Keep mine (overwrite)", () => { banner(null); dirty = true; save(true); }],
          ["Load theirs (discard mine)", () => { banner(null); dirty = false; data = j.current; synced(data); render(); setStatus("Loaded latest"); }],
        ]);
        return;
      }
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (data.version === snapshotVersion) data.version = j.version;
      base = JSON.parse(body).data;
      base.version = j.version;
      data.updatedAt = j.updatedAt;
      dirty = false;
      if (refreshAfterSave) {  // pick up the ABV the server just set from a new default ROM
        refreshAfterSave = false;
        fetchData().then(fresh => { if (!dirty && !saving && fresh.version === data.version) { data = fresh; synced(data); render(); } }).catch(() => {});
      }
      lastSaved = new Date();
      clearTimeout(retryTimer);
      banner(null);
      checkBuild(r);
      setStatus("Saved " + lastSaved.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    } catch (e) {
      setStatus("Offline — not saved", "error");
      banner("error", "Can’t reach the Mac Mini. Your edits are kept in this tab and will save when it’s reachable again — don’t close the tab.");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => save(force), 5000);
    } finally {
      saving = false;
    }
  }

  // pick up edits made on the other machine while this one sits idle
  async function poll() {
    if (dirty || saving || document.hidden || $("#narrative").open) return;
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT" || a.tagName === "SELECT")) return;
    try {
      const fresh = await fetchData();
      if (fresh.version !== data.version) {
        await loadNapkins();
        data = fresh; synced(data); render();
        toast("Updated with changes from another device");
      }
    } catch (_) { /* ignore */ }
  }

  // ---------- rendering ----------
  function sections() { return data.settings.sections; }
  function rowsOf(secId) { return data.rows.filter(r => r.section === secId); }

  // ---------- agencies ----------
  // Two levels: data.agencies = [{id, name, short, narrative?, links?, latest?, touchedAt?, claude?}] and each account's
  // row.agencyId. An agency is a grouping with its own department Profile, Diary, Links and Latest, but no stage or ABV:
  // its rollup sums its accounts' ABV, qualified-out excluded. The "Agencies" view regroups the same rows under them.
  function agencies() { return data.agencies || (data.agencies = []); }
  const isAgency = (x) => !!x && agencies().includes(x);
  const nameOf = (x) => (isAgency(x) ? x.name : x.account) || "";
  function agencyOf(row) { return agencies().find(a => a.id === row.agencyId) || null; }
  function sortedAgencies() { return [...agencies()].sort((a, b) => (a.name || "").localeCompare(b.name || "")); }
  function bySectionOrder(rows) {  // section order first, then row order
    const order = sections().map(s => s.id);
    return rows.map((r, i) => [r, i]).sort((x, y) => order.indexOf(x[0].section) - order.indexOf(y[0].section) || x[1] - y[1]).map(x => x[0]);
  }
  function kidsOf(a) { return bySectionOrder(data.rows.filter(r => r.agencyId === a.id)); }
  function unassigned() { return bySectionOrder(data.rows.filter(r => !agencyOf(r))); }
  function rollup(rows) {
    const live = rows.filter(r => r.motion !== "out"), bySection = {};
    for (const r of live) bySection[r.section] = (bySection[r.section] || 0) + parseAbv(r.abv);
    return { total: live.reduce((t, r) => t + parseAbv(r.abv), 0), bySection, out: rows.length - live.length };
  }
  function agencyMeta(a) {
    const kids = kidsOf(a), r = rollup(kids);
    const parts = sections().filter(s => r.bySection[s.id] != null).map(s => `${s.name} ${fmtTotal(r.bySection[s.id])}`);
    return `${kids.length} account${kids.length === 1 ? "" : "s"} · ${fmtTotal(r.total)} rollup ABV` +
      (parts.length > 1 ? ` (${parts.join(" · ")})` : "") + (r.out ? ` · ${r.out} qualified out, not counted` : "");
  }
  // Pipeline view: by section (default) or by agency. Remembered per browser.
  let viewMode = "section";
  try { viewMode = localStorage.getItem("ts-view") === "agency" ? "agency" : "section"; } catch (_) { /* storage blocked */ }
  // the list a row is numbered in, in the current view
  function listOf(row) {
    if (viewMode !== "agency") return rowsOf(row.section);
    const a = agencyOf(row);
    return a ? kidsOf(a) : unassigned();
  }
  // under the account name: its agency (section view) or its section (agency view)
  function agencyTag(row) {
    if (viewMode === "agency") {
      const sec = sections().find(x => x.id === row.section);
      return el("span", { class: "sec-badge", "data-s": row.section, text: sec ? sec.name : row.section || "" });
    }
    const a = agencyOf(row);
    return a ? el("button", { type: "button", class: "agency-tag", title: `${a.name}: open the agency`, text: a.short || a.name, onclick: () => openNarrative(a) })
      : el("button", { type: "button", class: "agency-tag none", title: "Every account needs an agency: pick one in the Profile", text: "No agency", onclick: () => openNarrative(row) });
  }
  function agencyHead(a) {
    const last = lastDiary(a), links = (a.links || []).length;
    const head = el("div", { class: "section-head agency-head", "data-agency": a.id },
      el("h2", {}, a.name || "Untitled agency", a.short ? el("span", { class: "agency-short", text: a.short }) : null),
      el("span", { class: "meta", text: agencyMeta(a) }),
      el("div", { class: "narr-links" },
        el("button", { type: "button", class: "btn small profile-btn", title: "Department profile, diary, links and research", text: "Agency profile", onclick: () => openNarrative(a) }),
        el("div", { class: "narr-sub" },
          el("button", { type: "button", class: "narr-link has quick-diary", title: "Add a diary entry", text: "+ Diary", onclick: () => openQuickDiary(a) }),
          last ? el("button", { type: "button", class: "narr-link diary-last", title: "Open the diary", text: mmdd(last.at), onclick: () => openNarrative(a, "diary") }) : null,
          links ? el("button", { type: "button", class: "narr-link has", title: "Links & files", text: `📎 ${links}`, onclick: () => openNarrative(a, "links") }) : null,
          a.latest ? el("button", { type: "button", class: "narr-link has", title: "Latest research", text: `Latest ${mmdd(a.latest.at)}`, onclick: () => openNarrative(a, "latest") }) : null)));
    if (a.claude) {
      const badge = el("div", { class: "claude-badge", title: `Updated ${a.claude.at}${a.claude.note ? ": " + a.claude.note : ""}` },
        `Updated ${mmdd(a.claude.at)}`,
        el("button", { type: "button", title: "Mark reviewed", text: "✓", onclick: () => { delete a.claude; badge.remove(); markDirty(); } }));
      head.append(badge);
    }
    return head;
  }
  function addAgency() {
    const name = (prompt("Agency name (e.g. “Commerce (DOC)” or “Independent Agencies”):") || "").trim();
    if (!name) return null;
    if (agencies().some(a => (a.name || "").toLowerCase() === name.toLowerCase())) { alert(`There is already an agency named ${name}.`); return null; }
    const short = (prompt("Short name for tags (e.g. DOC), optional:") || "").trim();
    const a = { id: "a" + Date.now().toString(36), name, short, touchedAt: today() };
    agencies().push(a);
    markDirty();
    return a;
  }

  function autosize(t) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  }

  function cellText(row, field) {
    const t = el("textarea", { rows: "1", "aria-label": field });
    t.value = row[field] || "";
    t.addEventListener("input", () => {
      row[field] = t.value;
      if (field === "commentary") pinCommentary(row);
      touch(row);
      autosize(t);
      if (field === "abv" || field === "account") renderSummary();
      markDirty();
    });
    if (field === "abv") t.addEventListener("change", () => {
      row.abv = t.value = fmtAbv(parseAbv(t.value));
      autosize(t); renderSummary(); markDirty();
    });
    return t;
  }

  // ABV $ cell: ABV, quarter, and a read-only summary of products and the deal (both edited in the Profile).
  // An account linked to a napkin takes its ABV and products from it (the server applies the newest linked
  // napkin on every save and sets row.napkinId), so the ABV is read-only here. Otherwise it's whatever Jeff types.
  function abvCell(row) {
    const t = cellText(row, "abv");
    if (row.napkinId) { t.readOnly = true; t.title = "From the ROM. Edit the ROM to change it."; }
    const q = cellText(row, "quarter");
    q.classList.add("qtr");
    q.placeholder = "Quarter";
    const prods = rowProducts(row);
    return el("td", { class: "abv" }, t, q,
      el("div", { class: "sum-line" },
        el("button", { type: "button", title: "Products, use case & solution plays (edit in Profile)", onclick: () => openNarrative(row, "products") },
          prods.length ? prods.map(o => o.short).join(" · ") : el("span", { class: "muted", text: "+ Products" })),
        row.napkinId ? el("a", { class: "rom-link", href: "napkin.html#" + row.napkinId, title: "Open the default ROM", text: "ROM" }) : ""),
      dealSummary(row));
  }
  // Read-only deal badges under the ABV; a click opens the Profile on the Deal tab.
  function dealSummary(row) {
    const bits = [
      row.motion ? el("span", { class: "dbadge", "data-v": row.motion, text: optLabel(MOTIONS, row.motion) }) : null,
      row.forecast ? el("span", { class: "dbadge", "data-v": row.forecast, text: optLabel(FORECASTS, row.forecast) }) : null,
      row.sentiment ? el("span", { class: "dbadge", "data-v": row.sentiment, text: optLabel(SENTIMENTS, row.sentiment).split(" / ")[0] }) : null,
    ].filter(Boolean);
    const renew = [row.renewalDate ? "Renews " + fmtMonth(row.renewalDate) : "", row.renewalSize ? fmtTotal(parseAbv(row.renewalSize)) + " ELA" : ""].filter(Boolean).join(" · ");
    return el("button", { type: "button", class: "deal-sum", title: "Renewal & forecast (edit in Profile)", onclick: () => openNarrative(row, "deal") },
      ...(bits.length || renew ? bits : [el("span", { class: "muted", text: "+ Renewal & forecast" })]),
      renew ? el("span", { class: "renew", text: renew }) : null);
  }
  // ROM source line for the Deal tab: with several ROMs linked, a picker chooses the default (row.defaultNapkinId);
  // the server then sets ABV and products from it.
  function romTag(row) {
    const mine = napkins.filter(n => n.accountId === row.id);
    const nap = row.napkinId && napkins.find(n => n.id === row.napkinId);
    const addRom = el("a", { href: "napkin.html#new=" + encodeURIComponent(row.id), title: "Start another ROM for this account", text: "+ ROM" });
    if (!row.napkinId) return el("div", { class: "auto-tag" }, "ABV typed by hand · ", addRom);
    if (mine.length > 1) {
      const pick = el("select", { class: "rom-pick", "aria-label": "Default ROM (sets the ABV)", title: "Default ROM: sets the ABV and products" },
        ...mine.map(n => el("option", { value: n.id, text: n.title || "Untitled ROM", selected: n.id === row.napkinId })));
      pick.addEventListener("change", () => {
        row.defaultNapkinId = row.napkinId = pick.value;
        romLink.href = "napkin.html#" + pick.value;
        refreshAfterSave = true;  // the server recomputes ABV and products from the new default
        markDirty();
      });
      const romLink = el("a", { href: "napkin.html#" + row.napkinId, text: "open" });
      return el("div", { class: "auto-tag" }, `ABV from the default of ${mine.length} ROMs `, pick, " · ", romLink, " · ", addRom);
    }
    return el("div", { class: "auto-tag" }, "ABV from ROM · ",
      el("a", { href: "napkin.html#" + row.napkinId, text: (nap && nap.title) || "open" }), " · ", addRom);
  }

  function moveRow(row, dir) {
    const list = rowsOf(row.section);
    const i = list.indexOf(row);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const a = data.rows.indexOf(list[i]), b = data.rows.indexOf(list[j]);
    [data.rows[a], data.rows[b]] = [data.rows[b], data.rows[a]];
    render(); markDirty();
  }

  function rowEl(row, idx) {
    const tr = el("tr", { "data-id": row.id });
    tr.append(el("td", { class: "n", text: String(idx + 1) }));
    const name = cellText(row, "account");
    if (row.useCase) name.title = row.useCase;  // the use case lives in the Profile; hover shows it
    const acct = el("td", { class: "acct" }, name, agencyTag(row), narrativeLink(row));  // agency or section, Profile, + Diary, 📎 count
    if (row.claude) {
      const badge = el("div", { class: "claude-badge", title: `Updated ${row.claude.at}${row.claude.note ? ": " + row.claude.note : ""}` },
        `Updated ${mmdd(row.claude.at)}`,
        el("button", { type: "button", title: "Mark reviewed", text: "✓", onclick: () => { delete row.claude; badge.remove(); markDirty(); } }));
      acct.append(badge);
    }
    if (row.removal) {
      const flag = el("div", { class: "removal-flag", title: `Suggested ${row.removal.at}` },
        el("b", { text: "Suggested for removal: " }), row.removal.reason || "",
        el("div", {},
          el("button", { type: "button", class: "btn small", text: "Remove", onclick: () => {
            if (!confirm(`Delete ${row.account || "this row"}?`)) return;
            data.rows.splice(data.rows.indexOf(row), 1); render(); markDirty();
          } }),
          el("button", { type: "button", class: "btn small", text: "Archive", title: "Keep its Profile and Diary, restorable", onclick: () => archiveRow(row) }),
          el("button", { type: "button", class: "btn small ghost", text: "Keep", onclick: () => { delete row.removal; touch(row); flag.remove(); markDirty(); } })));
      acct.append(flag);
    }
    if (isStale(row)) acct.append(el("div", { class: "stale-badge", title: "Not updated recently. Any edit clears this." }, `No update in ${rowAge(row)} days`));
    tr.append(acct, stageCell(row), abvCell(row),
      el("td", {}, cellText(row, "commentary"), comTag(row)),
      el("td", { class: "latest-td" }, latestBox(row)));

    const sel = el("select", { "aria-label": "Move to section", title: "Move to section" });
    for (const s of sections()) sel.append(el("option", { value: s.id, text: s.name, selected: s.id === row.section }));
    sel.addEventListener("change", () => {
      const moving = data.rows.splice(data.rows.indexOf(row), 1)[0];
      moving.section = sel.value;
      touch(moving);
      data.rows.push(moving);
      render(); markDirty(); toast(`Moved ${row.account || "row"} to ${sel.selectedOptions[0].text}`);
    });
    tr.append(el("td", {}, el("div", { class: "row-actions" },
      el("button", { class: "icon-btn mv", type: "button", title: "Move up", text: "↑", onclick: () => moveRow(row, -1) }),
      el("button", { class: "icon-btn mv", type: "button", title: "Move down", text: "↓", onclick: () => moveRow(row, 1) }),
      el("button", { class: "icon-btn arch", type: "button", title: "Archive (keeps Profile and Diary; restorable)", text: "📦", onclick: () => archiveRow(row) }),
      el("button", { class: "icon-btn del", type: "button", title: "Delete row", text: "✕", onclick: () => {
        if (!confirm(`Delete ${row.account || "this row"}?`)) return;
        data.rows.splice(data.rows.indexOf(row), 1); render(); markDirty();
      } }),
      sel)));
    return tr;
  }

  function stageCell(row) {
    const sel = el("select", { class: "stage-select", "aria-label": "Stage" },
      el("option", { value: "", text: "—" }),
      ...stages().map(s => el("option", { value: s.id, text: s.label, selected: s.id === row.stage })));
    if (row.stage && !stages().some(s => s.id === row.stage)) sel.append(el("option", { value: row.stage, text: row.stage, selected: true }));
    const tip = () => { sel.title = sel.selectedOptions[0] && sel.value ? sel.selectedOptions[0].text : "Stage"; };  // column is narrow
    tip();
    sel.addEventListener("change", () => { row.stage = sel.value; tip(); touch(row); applyFilter(); renderSummary(); markDirty(); });
    return el("td", {}, sel);
  }

  // Renewal & forecast: motion, forecast category, sentiment, VCF ELA renewal (month + size) and ISG EAR/ARR.
  // Edited on the Profile's Deal tab; never on the account slides.
  function dealBox(row, edited) {
    const pick = (key, label, opts) => {
      const s = el("select", { "aria-label": label, title: label },
        el("option", { value: "", text: label + "…" }), ...opts.map(([v, t]) => el("option", { value: v, text: t, selected: row[key] === v })));
      const mark = () => { s.dataset.v = s.value; s.classList.toggle("set", !!s.value); };
      mark();
      s.addEventListener("change", () => { row[key] = s.value; mark(); edited(); });
      return s;
    };
    const money = (key, tag, title) => {
      const i = el("input", { "aria-label": title, placeholder: "$", title, inputmode: "decimal", value: row[key] || "" });
      i.addEventListener("change", () => { row[key] = i.value.trim() ? fmtAbv(parseAbv(i.value)) : ""; i.value = row[key]; edited(); });
      return el("label", { class: "deal-f", title }, el("span", { text: tag }), i);
    };
    const month = el("input", { type: "month", "aria-label": "Renewal month", title: "VCF ELA renewal month", value: row.renewalDate || "" });
    month.addEventListener("change", () => { row.renewalDate = month.value; edited(); });
    const fy = targetFy();
    return el("div", { class: "deal" },
      el("div", { class: "deal-row" }, pick("motion", "Motion", MOTIONS), pick("forecast", "Sales stage", FORECASTS), pick("sentiment", "Sentiment", SENTIMENTS)),
      el("div", { class: "deal-row" }, el("label", { class: "deal-f", title: "VCF ELA renewal month" }, el("span", { text: "RENEWAL" }), month),
        money("renewalSize", "ELA", "VCF ELA renewal size")),
      el("div", { class: "deal-row" }, money("isgEar", "EAR", `ISG ${fy} EAR (from Broadcom systems)`),
        money("isgArr", "ARR", "ISG ARR (from Broadcom systems)")));
  }
  // One chip per solution play; a click steps through Opportunity → Landed → Whitespace → Lost → not set.
  function playChip(row, p, edited) {
    const b = el("button", { type: "button", class: "play" });
    const show = () => {
      const st = (row.plays || {})[p.id] || "";
      b.dataset.status = st;
      b.textContent = p.short || p.name;
      b.title = `${p.name}${p.platform ? " · " + p.platform : ""}: ${optLabel(PLAY_STATUS, st) || "not set"} (click to change)`;
    };
    show();
    b.addEventListener("click", () => {
      const order = ["", ...PLAY_STATUS.map(x => x[0])];
      const next = order[(order.indexOf((row.plays || {})[p.id] || "") + 1) % order.length];
      row.plays = row.plays || {};
      if (next) row.plays[p.id] = next; else delete row.plays[p.id];
      show(); edited();
    });
    return b;
  }

  // A play's status chip plus its dollars for the heat map: typed, or (when blank) from the ROM's lines for its products.
  function playLine(row, p, edited) {
    const rom = () => { const a = PlayHeat.amount({ ...row, playAbv: {} }, p, plays()); return a.amount ? PlayHeat.short(a.amount) : ""; };
    const input = el("input", { class: "play-abv", inputmode: "decimal", "aria-label": `${p.name} dollars`,
      value: (row.playAbv || {})[p.id] || "", placeholder: rom() ? `${rom()} from ROM` : "$",
      title: rom() ? `Blank uses the ROM (${rom()}); type an amount to override it` : "Dollars for this play (heat map)" });
    input.addEventListener("change", () => {
      const v = input.value.trim();
      row.playAbv = row.playAbv || {};
      if (v) row.playAbv[p.id] = input.value = fmtAbv(parseAbv(v)); else delete row.playAbv[p.id];
      if (!Object.keys(row.playAbv).length) delete row.playAbv;
      edited();
    });
    return el("div", { class: "play-line" }, playChip(row, p, edited), el("span", { class: "play-name", text: p.name }), input);
  }

  // Research from the AI Assistant (news, USAspending, SAM.gov), in its own column: the first LATEST_LINES findings,
  // three lines each, so the row stays about as tall as its commentary; "Show all" opens the rest. Never on slides.
  const LATEST_LINES = 2;
  function latestBox(row) {
    if (!row.latest || !row.latest.text) return el("div", { class: "latest-none", text: "No research yet" });
    const lines = row.latest.text.split("\n").filter(l => l.trim());
    const body = el("div", { class: "latest-body" });
    for (const line of lines) {
      const p = el("div");
      line.split(/(https?:\/\/[^\s)]+)/).forEach((part, i) => p.append(i % 2
        ? el("a", { href: part, target: "_blank", rel: "noopener", text: part.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40) + (part.length > 48 ? "…" : "") })
        : part));
      body.append(p);
    }
    const box = el("div", { class: "latest" });
    const label = lines.length > LATEST_LINES ? `Show all ${lines.length}` : "Show more";
    const more = lines.length > LATEST_LINES || lines.some(l => l.length > 160) ? el("button", { type: "button", class: "link-btn more", text: label, onclick: () => {
      const open = box.classList.toggle("open");
      more.textContent = open ? "Show less" : label;
      fitGrid();
    } }) : null;
    if (more) body.classList.add("clamp");
    box.append(el("div", { class: "latest-head" }, el("b", { text: `Latest · ${mmdd(row.latest.at)}` }),
      el("button", { type: "button", class: "link-btn", text: "Clear", title: "Clear the research", onclick: () => {
        if (!confirm("Clear the Latest research for this account?")) return;
        delete row.latest; touch(row); box.replaceWith(latestBox(row)); markDirty();
      } })), body);
    if (more) box.append(more);  // DOM append would print "null"
    return box;
  }

  // ---------- Back of the Napkin links (napkins live in their own document, /api/napkin) ----------
  let napkins = [];
  async function loadNapkins() {
    try {
      const r = await fetch("/api/napkin", { cache: "no-store" });
      if (r.ok) { const d = await r.json(); napkins = d.napkins || []; }
    } catch (_) { /* the pipeline works without napkins */ }
  }

  // ---------- Account Narrative + Sales Diary ----------
  // row.narrative = {sections: {key: {text, at, by}}, diary: [{id, at, text, by}]}; by is "Jeff" or "AI Assistant".
  function narr(row) {
    row.narrative = row.narrative || {};
    row.narrative.sections = row.narrative.sections || {};
    row.narrative.diary = row.narrative.diary || [];
    return row.narrative;
  }
  function hasNarrative(row) {
    const n = row.narrative;
    return !!n && ((n.diary || []).length > 0 || Object.values(n.sections || {}).some(x => x && (x.text || "").trim()));
  }
  function narrativeText(row) {
    const n = row.narrative || {};
    return [...Object.values(n.sections || {}).map(x => x && x.text), ...(n.diary || []).map(d => d.text)].join(" ");
  }
  function lastDiary(row) {
    const d = (row.narrative && row.narrative.diary) || [];
    return d.reduce((a, b) => (!a || b.at >= a.at ? b : a), null);
  }
  // The account dialog is "Profile" to Jeff (stored as row.narrative); the button opens it on the last-used tab.
  function narrativeLink(row) {
    const last = lastDiary(row);
    const links = (row.links || []).length;
    return el("div", { class: "narr-links" },
      el("button", { type: "button", class: "btn small profile-btn", title: "Diary, deal, products & plays, checklist, profile and links",
        onclick: () => openNarrative(row) }, "Profile"),
      el("div", { class: "narr-sub" },
        el("button", { type: "button", class: "narr-link has quick-diary", title: "Add a diary entry", text: "+ Diary", onclick: () => openQuickDiary(row) }),
        last ? el("button", { type: "button", class: "narr-link diary-last", title: "Open the diary", text: mmdd(last.at), onclick: () => openNarrative(row, "diary") }) : null,
        links ? el("button", { type: "button", class: "narr-link has", title: "Links & files", text: `📎 ${links}`, onclick: () => openNarrative(row, "links") }) : null));
  }
  // Redraw an account's row and phone card after an edit made in a dialog.
  function refreshRow(row) {
    if (isAgency(row)) {
      const h = document.querySelector(`.agency-head[data-agency="${CSS.escape(row.id)}"]`);
      if (h) h.replaceWith(agencyHead(row));
      return;
    }
    const tr = document.querySelector(`tr[data-id="${row.id}"]`);
    if (tr) {
      const fresh = rowEl(row, listOf(row).indexOf(row));
      fresh.classList.toggle("hidden", tr.classList.contains("hidden"));
      tr.replaceWith(fresh);
      fresh.querySelectorAll("textarea").forEach(autosize);
    }
    const card = document.querySelector(`.mcard[data-id="${row.id}"]`);
    if (card) card.replaceWith(cardEl(row));
  }

  // Admin → Sharing: view-only emails and whether viewers see the diary (settings.sharing; enforced by server.py).
  function openSharing() {
    $("#admin").open = false;
    const sh = data.settings.sharing || {};
    $("#sharing-viewers").value = (sh.viewers || []).join("\n");
    $("#sharing-hide-diary").checked = sh.hideDiary !== false;
    $("#sharing").returnValue = "";
    $("#sharing").showModal();
  }
  $("#sharing").addEventListener("close", () => {
    if ($("#sharing").returnValue !== "save") return;
    const emails = $("#sharing-viewers").value.split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
    const bad = emails.filter(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (bad.length) { alert(`Not saved. These don’t look like emails: ${bad.join(", ")}`); return; }
    data.settings.sharing = { viewers: [...new Set(emails)], hideDiary: $("#sharing-hide-diary").checked };
    markDirty();
    toast(emails.length ? `${emails.length} view-only ${emails.length === 1 ? "person" : "people"}` : "No view-only people");
  });

  // Quick diary entry from the row: one box, no full Profile.
  let quickRow = null;
  function openQuickDiary(row) {
    quickRow = row;
    $("#quickdiary-title").textContent = `Diary · ${nameOf(row) || "Account"}`;
    $("#quickdiary-date").value = today();
    $("#quickdiary-text").value = "";
    $("#quickdiary-text")._uploads = [];
    $("#quickdiary-text").dispatchEvent(new Event("input"));  // clears the preview
    $("#quickdiary").returnValue = "";
    $("#quickdiary").showModal();
    $("#quickdiary-text").focus();
  }
  $("#quickdiary").addEventListener("close", () => {
    const row = quickRow, text = $("#quickdiary-text").value.trim(), uploads = $("#quickdiary-text")._uploads || [];
    quickRow = null; $("#quickdiary-text")._uploads = [];
    if (row && $("#quickdiary").returnValue === "save" && text) {
      narr(row).diary.push({ id: "d" + Date.now().toString(36), at: $("#quickdiary-date").value || today(), text, by: window.TS_OWNER || "Jeff" });
      touch(row); markDirty(); refreshRow(row); toast(`Diary entry added to ${nameOf(row) || "account"}`);
    }
    dropUnusedFiles(uploads);  // Cancel, or images taken back out of the text
  });
  $("#quickdiary-text").before(diaryToolbar(() => quickRow, $("#quickdiary-text")));
  $("#quickdiary-text").addEventListener("keydown", (e) => {  // ⌘/Ctrl+Enter saves
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#quickdiary").close("save"); }
  });

  // ---------- phone layout ----------
  // Under 700px the tables are hidden (CSS) and each section shows these read-only cards instead: tap one for the
  // account dialog (Diary, Links, Profile); "+ Diary" opens it ready to type. Editing the row itself stays on the laptop.
  function cardEl(row) {
    const prods = rowProducts(row);
    const last = lastDiary(row);
    const flags = [
      isStale(row) ? el("span", { class: "stale-badge", text: `No update in ${rowAge(row)} days` }) : null,
      row.claude ? el("span", { class: "claude-badge", text: `Updated ${mmdd(row.claude.at)}` }) : null,
      row.removal ? el("span", { class: "mcard-flag", text: "Suggested for removal" }) : null,
    ].filter(Boolean);
    return el("article", { class: "mcard", "data-id": row.id },
      el("button", { type: "button", class: "mcard-main", onclick: () => openNarrative(row, "diary") },
        el("span", { class: "mcard-top" }, el("span", { class: "mcard-name", text: row.account || "Untitled" }),
          el("span", { class: "mcard-abv", text: row.abv || "$0" })),
        el("span", { class: "mcard-meta", text: [viewMode === "agency" ? (sections().find(x => x.id === row.section) || {}).name
          : (agencyOf(row) || {}).short || (agencyOf(row) || {}).name || "No agency", stageLabel(row) || "No milestone", row.quarter, optLabel(MOTIONS, row.motion), optLabel(FORECASTS, row.forecast)].filter(Boolean).join(" · ") }),
        prods.length ? el("span", { class: "mcard-chips" }, ...prods.map(o => el("span", { class: "chip", "aria-pressed": "true", text: o.short }))) : null,
        row.opps ? el("span", { class: "mcard-meta", text: "Opp # " + row.opps }) : null,
        row.commentary ? el("span", { class: "mcard-com", text: row.commentary }) : null,
        flags.length ? el("span", { class: "mcard-flags" }, ...flags) : null),
      el("div", { class: "mcard-bar" },
        el("span", { class: "mcard-last", text: last ? `Last diary ${mmdd(last.at)}` : "No diary entries" }),
        (row.links || []).length ? el("button", { type: "button", class: "btn ghost small", text: `📎 ${(row.links || []).length}`,
          "aria-label": "Links & files", onclick: () => openNarrative(row, "links") }) : null,
        el("button", { type: "button", class: "btn ghost small", text: "Edit", onclick: () => openNarrative(row, "details") }),
        el("button", { type: "button", class: "btn primary small quick-diary", text: "+ Diary", onclick: () => quickDiary(row) })));
  }
  const isPhone = () => matchMedia("(max-width: 700px)").matches;
  // Profile tabs that edit the row's own fields. Edits save like any other; the page redraws when the dialog
  // closes so the table, card and summary catch up.
  let detailsEdited = false;
  const field = (label, node) => el("label", { class: "det-field" }, el("span", { text: label }), node);
  // not a <label>: a click on the heading would press the first button inside
  const group = (label, ...nodes) => el("div", { class: "det-field" }, el("span", { text: label }), ...nodes);
  function rowArea(row, key, label, rows, edited) {
    const t = el("textarea", { rows: String(rows), "aria-label": label });
    t.value = row[key] || "";
    t.addEventListener("input", () => { row[key] = t.value; if (key === "commentary") pinCommentary(row); autosize(t); edited(); });
    requestAnimationFrame(() => autosize(t));
    return field(label, t);
  }
  const paneEdited = (row) => () => { detailsEdited = true; touch(row); markDirty(); };
  // Phone "Details" tab: what the laptop edits in the table row.
  function detailsPane(row) {
    const edited = paneEdited(row);
    const stage = el("select", {}, el("option", { value: "", text: "—" }),
      ...stages().map(st => el("option", { value: st.id, text: st.label, selected: st.id === row.stage })));
    if (row.stage && !stages().some(st => st.id === row.stage)) stage.append(el("option", { value: row.stage, text: row.stage, selected: true }));
    stage.addEventListener("change", () => { row.stage = stage.value; edited(); });
    const quarter = el("input", { value: row.quarter || "", placeholder: "Q3 FY27 (est.)" });
    quarter.addEventListener("input", () => { row.quarter = quarter.value; edited(); });
    const abv = el("input", { value: row.abv || "", inputmode: "decimal", placeholder: "$0", readonly: !!row.napkinId });
    abv.addEventListener("input", () => { row.abv = abv.value; edited(); });
    abv.addEventListener("change", () => { row.abv = abv.value = fmtAbv(parseAbv(abv.value)); edited(); });
    return [
      rowArea(row, "commentary", "Commentary (next steps)", 4, edited), comTag(row),
      el("div", { class: "det-row" }, field("Milestone", stage), field("Quarter", quarter)),
      field(row.napkinId ? "ABV (from the ROM)" : "ABV", abv),
    ];
  }
  // Deal tab: renewal & forecast, opportunity numbers and where the ABV comes from.
  function dealPane(row) {
    const edited = paneEdited(row);
    return [
      group("Renewal & forecast", dealBox(row, edited)),
      rowArea(row, "opps", "Opportunity numbers", 1, edited),
      group("ABV source", romTag(row)),
    ];
  }
  // Products & plays tab: use case (on the slides), product chips, mission apps and a status per solution play.
  function productsPane(row) {
    const edited = paneEdited(row);
    const fromNapkin = !!row.napkinId;
    const chips = el("div", { class: "chips" }, ...OFFERINGS.map(o => {
      const on = !!(row.offerings && row.offerings[o.key]);
      return el("button", {
        type: "button", class: "chip", "aria-pressed": String(on), disabled: fromNapkin,
        title: fromNapkin ? `${o.label} (from the ROM)` : `Toggle ${o.label}`, text: o.short,
        onclick: (ev) => {
          row.offerings = row.offerings || {};
          row.offerings[o.key] = !row.offerings[o.key];
          ev.currentTarget.setAttribute("aria-pressed", String(row.offerings[o.key]));
          edited();
        },
      });
    }));
    return [
      rowArea(row, "useCase", "Use case (on the slides)", 2, edited),
      group(fromNapkin ? "Products (from the ROM)" : "Products", chips),
      group("Mission apps", appsBox(row)),
      group("Solution plays · click a play to step through Opportunity, Landed, Whitespace, Lost; dollars drive the heat map",
        el("div", { class: "play-lines" }, ...plays().map(p => playLine(row, p, edited)))),
    ];
  }
  // Checklist tab: saves as each box is ticked.
  function checklistPane(row) {
    const on = new Set(row.checks || []);
    return [el("div", { class: "check-list" }, ...checklist().map(c => {
      const box = el("input", { type: "checkbox", value: c.id, checked: on.has(c.id) });
      box.addEventListener("change", () => {
        row.checks = checklist().map(x => x.id).filter(id => id === c.id ? box.checked : (row.checks || []).includes(id));
        detailsEdited = true; touch(row); markDirty();
        $("#narrative-tabs .tab[data-k=checklist]").textContent = `Checklist (${checkedItems(row).length}/${checklist().length})`;
      });
      return el("label", { class: "check" }, box, c.label, el("span", { class: "check-w", title: "Weight on the heat map", text: "×" + (c.weight || 1) }));
    }))];
  }
  $("#narrative").addEventListener("close", () => { if (detailsEdited) { detailsEdited = false; render(); } });
  function quickDiary(row) {
    openNarrative(row, "diary");
    const t = $("#narrative-body .diary-new textarea");
    if (t) t.focus();  // same tap, so iOS raises the keyboard (dictation is the mic key)
  }

  // Apps: the account's mission-app links (kind "app" in Links & files), on the Products & plays tab with a quick
  // "+ App" adder. Same records as the Links tab and the MCP add_link tool, so they stay in step. Never on slides.
  function appsBox(row) {
    const apps = (row.links || []).filter(l => l.kind === "app");
    const box = el("div", { class: "apps" });
    const chips = apps.map(l => el("span", { class: "app-chip" },
      el("a", { href: l.url, target: "_blank", rel: "noopener", title: l.note ? `${l.url}\n${l.note}` : l.url, text: "🚀 " + (l.title || l.url) }),
      el("button", { type: "button", class: "app-del", title: "Remove this app link", text: "×", onclick: () => {
        if (!confirm(`Remove the app link “${l.title || l.url}”?`)) return;
        row.links.splice(row.links.indexOf(l), 1);
        touch(row); markDirty(); refreshRow(row); box.replaceWith(appsBox(row));
      } })));
    const addBtn = el("button", { type: "button", class: "app-add", text: "+ App", title: "Link a mission app for this account" });
    addBtn.addEventListener("click", () => {
      const url = el("input", { type: "url", placeholder: "App URL", "aria-label": "App URL" });
      const name = el("input", { placeholder: "Name (optional)", "aria-label": "App name" });
      const save = () => {
        let u = url.value.trim();
        if (!u) return url.focus();
        if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = "https://" + u;
        try { new URL(u); } catch (_) { alert("That doesn’t look like a link."); return url.focus(); }
        row.links = row.links || [];
        row.links.push({ id: "k" + Date.now().toString(36), kind: "app", title: name.value.trim() || new URL(u).hostname.split(".")[0],
          url: u, note: "", at: today(), by: window.TS_OWNER || "Jeff" });
        touch(row); markDirty(); refreshRow(row); box.replaceWith(appsBox(row));
      };
      const cancel = () => box.replaceWith(appsBox(row));
      for (const i of [url, name]) i.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); save(); }
        if (e.key === "Escape") cancel();
      });
      addBtn.replaceWith(el("div", { class: "app-form" }, url, name,
        el("button", { type: "button", class: "btn small", text: "Add", onclick: save }),
        el("button", { type: "button", class: "btn small ghost", text: "Cancel", onclick: cancel })));
      url.focus();
    });
    box.append(el("span", { class: "apps-label", text: "Apps" }), ...chips, addBtn);
    return box;
  }
  const byLine = (x) => x && x.at ? `Updated ${mmdd(x.at)}${x.by ? " by " + x.by : ""}` : "";

  let narrRow = null, narrTab = "diary";
  function openNarrative(row, tab) {
    narrRow = row;
    if (tab) narrTab = tab;
    $("#narrative-title").textContent = nameOf(row) || (isAgency(row) ? "Agency" : "Account");
    renderNarrative();
    if (!$("#narrative").open) $("#narrative").showModal();
  }
  function renderNarrative() {
    const row = narrRow, n = narr(row);
    const tabs = $("#narrative-tabs");
    const ag = isAgency(row);
    const tabList = ag ? [["diary", `Diary (${n.diary.length})`], ["narrative", "Department profile"],
      ["links", `Links & files (${(row.links || []).length})`], ["latest", "Latest"]]
      : [["diary", `Diary (${n.diary.length})`], ["deal", "Deal"], ["review", "Opp review"], ["products", "Products & plays"],
      ["checklist", `Checklist (${checkedItems(row).length}/${checklist().length})`], ["narrative", "Overview"],
      ["links", `Links & files (${(row.links || []).length})`]];
    if (isPhone() && !ag) tabList.unshift(["details", "Details"]);  // the laptop edits these in the table
    else if (narrTab === "details") narrTab = "diary";
    if (document.documentElement.classList.contains("no-diary")) {  // a viewer, with the diary hidden (Admin → Sharing)
      tabList.splice(tabList.findIndex(t => t[0] === "diary"), 1);
      if (narrTab === "diary") narrTab = tabList[0][0];
    }
    if (!tabList.some(t => t[0] === narrTab)) narrTab = tabList[0][0];
    $("#narrative-hint").textContent = ag ? "Saves automatically. Agencies never appear on slides." : "Saves automatically. Only the use case and products appear on slides.";
    $("#narrative-agency").replaceChildren(...(ag ? agencyBox(row) : agencyBar(row)));
    tabs.replaceChildren(...tabList.map(([k, label]) =>
      el("button", { type: "button", class: "tab", "data-k": k, "aria-selected": String(narrTab === k), text: label,
        onclick: () => { narrTab = k; renderNarrative(); } })));
    const body = $("#narrative-body");
    dropDraftUploads(body);
    if (narrTab === "details") {
      body.replaceChildren(...detailsPane(row));
    } else if (narrTab === "deal") {
      body.replaceChildren(...dealPane(row));
    } else if (narrTab === "review") {
      body.replaceChildren(...OppReview.editor(row, reviewCtx({ onEdit: paneEdited(row) })));
    } else if (narrTab === "products") {
      body.replaceChildren(...productsPane(row));
    } else if (narrTab === "checklist") {
      body.replaceChildren(...checklistPane(row));
    } else if (narrTab === "narrative") {
      body.replaceChildren(...NARRATIVE.map(sec => {
        const cur = n.sections[sec.key] || {};
        const meta = el("span", { class: "narr-meta", text: byLine(cur) });
        const t = el("textarea", { rows: "3", placeholder: sec.hint, "aria-label": sec.label });
        t.value = cur.text || "";
        t.addEventListener("input", () => {
          n.sections[sec.key] = { text: t.value, at: today(), by: window.TS_OWNER || "Jeff" };
          meta.textContent = byLine(n.sections[sec.key]);
          autosize(t); touch(row); markDirty();
        });
        t.addEventListener("change", () => refreshRow(row));
        requestAnimationFrame(() => autosize(t));
        return el("div", { class: "narr-sec", "data-key": sec.key }, el("div", { class: "narr-head" }, el("b", { text: sec.label }), meta), t);
      }));
    } else if (narrTab === "links") {
      body.replaceChildren(...linksPane(row));
    } else if (narrTab === "latest") {
      body.replaceChildren(latestBox(row), el("p", { class: "hint", text: "Department-wide research from the AI Assistant (contracts, budget, CIO strategy). Account-specific findings stay on the accounts." }));
    } else {
      const date = el("input", { type: "date", value: today(), "aria-label": "Entry date" });
      const t = el("textarea", { rows: "4", placeholder: "What happened? Meetings, calls, who said what, what's next…", "aria-label": "New diary entry" });
      const add = el("button", { type: "button", class: "btn primary small", text: "Add entry", onclick: () => {
        if (!t.value.trim()) return t.focus();
        n.diary.push({ id: "d" + Date.now().toString(36), at: date.value || today(), text: t.value.trim(), by: window.TS_OWNER || "Jeff" });
        touch(row); markDirty(); refreshRow(row); renderNarrative();
      } });
      const bar = diaryToolbar(() => row, t);
      t.addEventListener("input", () => autosize(t));
      // newest date first; same date: the later-added entry first
      const entries = n.diary.map((d, i) => [d, i]).sort((a, b) => (b[0].at || "").localeCompare(a[0].at || "") || b[1] - a[1]).map(x => x[0]);
      body.replaceChildren(
        el("div", { class: "diary-new" }, bar, t, el("div", { class: "diary-new-bar" }, date, add)),
        ...(entries.length ? entries.map(diaryEntryEl) : [el("p", { class: "hint", text: "No entries yet." })]));
    }
  }
  // The account's agency (required) and the other accounts under it; changing it regroups the Agencies view on close.
  let regroup = false;
  function agencyBar(row) {
    const sel = el("select", { "aria-label": "Agency", class: agencyOf(row) ? "" : "warn" },
      el("option", { value: "", text: "No agency yet: pick one" }),
      ...sortedAgencies().map(a => el("option", { value: a.id, text: a.short ? `${a.name} · ${a.short}` : a.name, selected: a.id === row.agencyId })),
      el("option", { value: "+", text: "+ New agency…" }));
    sel.addEventListener("change", () => {
      const a = sel.value === "+" ? addAgency() : agencies().find(x => x.id === sel.value);
      if (sel.value === "+" && !a) { sel.value = row.agencyId || ""; return; }
      if (a) row.agencyId = a.id; else delete row.agencyId;
      touch(row); markDirty(); regroup = true; renderNarrative();
    });
    const a = agencyOf(row), sibs = a ? kidsOf(a).filter(r => r !== row) : [];
    return [
      el("label", { class: "agency-pick" }, el("span", { text: "Agency" }), sel),
      a ? el("button", { type: "button", class: "link-btn", text: "Agency profile", onclick: () => openNarrative(a) }) : null,
      sibs.length ? el("div", { class: "siblings" }, el("span", { class: "hint", text: `Also under ${a.short || a.name}:` }),
        ...sibs.map(r => el("button", { type: "button", class: "sib", title: "Open this account", text: r.account || "Untitled", onclick: () => openNarrative(r) }))) : null,
    ].filter(Boolean);
  }
  // An agency's name, short name, rollup and accounts (each opens its Profile).
  function agencyBox(a) {
    const input = (key, label, ph) => {
      const i = el("input", { value: a[key] || "", placeholder: ph, "aria-label": label });
      i.addEventListener("input", () => { a[key] = i.value; touch(a); markDirty(); regroup = true; });
      i.addEventListener("change", () => { $("#narrative-title").textContent = a.name || "Agency"; refreshRow(a); });
      return el("label", { class: "agency-pick" }, el("span", { text: label }), i);
    };
    const kids = kidsOf(a);
    return [
      input("name", "Name", "Department of Commerce"), input("short", "Short", "DOC"),
      el("span", { class: "hint", text: agencyMeta(a) }),
      kids.length ? el("div", { class: "siblings" }, ...kids.map(r => el("button", { type: "button", class: "sib", title: "Open this account", text: r.account || "Untitled", onclick: () => openNarrative(r) })))
        : el("button", { type: "button", class: "link-btn", text: "Delete this agency", onclick: () => {
          if (!confirm(`Delete the agency ${a.name || ""}? It has no accounts.`)) return;
          agencies().splice(agencies().indexOf(a), 1); markDirty(); regroup = true; $("#narrative").close();
        } }),
    ];
  }

  // ---------- Links & files ----------
  // row.links = [{id, kind, title, url?, fileId?, name?, size?, mime?, note, at, by}]; files live in /api/files (not in this doc).
  const LINK_KINDS = { google: ["📄", "Google Doc"], web: ["🌐", "Website"], app: ["🚀", "Mission app"], file: ["📎", "File"], other: ["🔗", "Link"] };
  function guessKind(url) {
    try {
      const u = new URL(url);
      if (/(^|\.)(docs|drive|sheets|slides)\.google\.com$/.test(u.hostname)) return "google";
      return "web";
    } catch (_) { return "other"; }
  }
  function googleLabel(url) {
    const m = /docs\.google\.com\/(document|spreadsheets|presentation|forms)/.exec(url || "");
    return m ? { document: "Google Doc", spreadsheets: "Google Sheet", presentation: "Google Slides", forms: "Google Form" }[m[1]] : "Google Drive";
  }
  const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
  function linkHref(l) { return l.kind === "file" ? "/api/files/" + encodeURIComponent(l.fileId) : l.url; }
  function linksChanged(row) { touch(row); markDirty(); refreshRow(row); renderNarrative(); }

  function linksPane(row) {
    row.links = row.links || [];
    const url = el("input", { type: "url", placeholder: "Paste a link: Google Doc, website, mission app…", "aria-label": "Link URL" });
    const title = el("input", { placeholder: "Title (optional)", "aria-label": "Link title" });
    const kind = el("select", { "aria-label": "Link type" }, ...["google", "web", "app", "other"].map(k => el("option", { value: k, text: `${LINK_KINDS[k][0]} ${LINK_KINDS[k][1]}` })));
    const note = el("input", { placeholder: "Note (optional)", "aria-label": "Link note" });
    let kindTouched = false;
    kind.addEventListener("change", () => (kindTouched = true));
    url.addEventListener("input", () => { if (!kindTouched) kind.value = guessKind(url.value.trim()); });
    const add = () => {
      let u = url.value.trim();
      if (!u) return url.focus();
      if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = "https://" + u;
      try { new URL(u); } catch (_) { alert("That doesn’t look like a link."); return url.focus(); }
      const k = kind.value;
      const t = title.value.trim() || (k === "google" ? googleLabel(u) : new URL(u).hostname.replace(/^www\./, ""));
      row.links.push({ id: "k" + Date.now().toString(36), kind: k, title: t, url: u, note: note.value.trim(), at: today(), by: window.TS_OWNER || "Jeff" });
      linksChanged(row);
    };
    [url, title, note].forEach(i => i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }));

    const fileInput = el("input", { type: "file", multiple: true, hidden: true });
    const status = el("span", { class: "hint" });
    async function upload(files) {
      for (const f of files) {
        if (f.size > 25 * 1024 * 1024) { alert(`${f.name} is over 25 MB.`); continue; }
        status.textContent = `Uploading ${f.name}…`;
        try {
          const r = await fetch(`/api/files?row=${encodeURIComponent(row.id)}&name=${encodeURIComponent(f.name)}`,
            { method: "POST", headers: { "Content-Type": f.type || "application/octet-stream" }, body: f });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
          const meta = await r.json();
          row.links.push({ id: "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), kind: "file", title: f.name, fileId: meta.id,
            name: meta.name, size: meta.size, mime: meta.mime, note: "", at: today(), by: window.TS_OWNER || "Jeff" });
        } catch (e) { alert(`Couldn’t upload ${f.name}: ${e.message}`); }
      }
      status.textContent = "";
      linksChanged(row);
    }
    fileInput.addEventListener("change", () => upload([...fileInput.files]));
    const drop = el("div", { class: "drop", tabindex: "0", role: "button", "aria-label": "Attach files",
      onclick: () => fileInput.click(), onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } } },
      "📎 Drop PDFs or other files here, or ", el("u", { text: "choose files" }), el("span", { class: "hint", text: " · up to 25 MB each" }));
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); upload([...e.dataTransfer.files]); });

    const list = [...row.links].reverse().map(l => {
      const [icon, label] = LINK_KINDS[l.kind] || LINK_KINDS.other;
      const what = l.kind === "file" ? `${(l.name || "").split(".").pop().toUpperCase()} · ${fmtSize(l.size || 0)}`
        : l.kind === "google" ? googleLabel(l.url) : `${label} · ${(() => { try { return new URL(l.url).hostname.replace(/^www\./, ""); } catch (_) { return l.url; } })()}`;
      const noteIn = el("input", { class: "link-note", value: l.note || "", placeholder: "Add a note", "aria-label": "Note" });
      noteIn.addEventListener("input", () => { l.note = noteIn.value; touch(row); markDirty(); });
      return el("div", { class: "link-item" },
        el("span", { class: "link-icon", text: icon }),
        el("div", { class: "link-main" },
          el("a", { href: linkHref(l), target: "_blank", rel: "noopener", text: l.title || l.url || l.name }),
          el("div", { class: "narr-meta", text: `${what} · added ${mmdd(l.at)}${l.by ? " by " + l.by : ""}` }),
          noteIn),
        el("button", { type: "button", class: "link-btn", text: "Remove", onclick: async () => {
          if (!confirm(`Remove “${l.title}”${l.kind === "file" ? " and delete the file" : ""}?`)) return;
          if (l.kind === "file" && l.fileId) {
            const r = await fetch("/api/files/" + encodeURIComponent(l.fileId), { method: "DELETE" }).catch(() => null);
            if (!r || !r.ok) { alert("Couldn’t delete the file; try again."); return; }
          }
          row.links.splice(row.links.indexOf(l), 1); linksChanged(row);
        } }));
    });
    return [
      el("div", { class: "link-add" }, url, title, kind, note, el("button", { type: "button", class: "btn primary small", text: "Add link", onclick: add })),
      drop, fileInput, status,
      ...(list.length ? list : [el("p", { class: "hint", text: "No links or files yet." })]),
    ];
  }

  // ---------- rich diary text: light Markdown + images ----------
  // Entries stay plain text, so MCP, search, the change log and the heat map read them unchanged. Rendered:
  // **bold**, *italic*, `code`, [text](https://…), bare https:// links, "- " / "* " bullets, "1. " numbered lists,
  // "# " / "## " headings, "> " quotes, and images ![name](/api/files/<id>), which the editor inserts when an image is
  // pasted, dropped or picked (stored in /api/files like Links & files attachments, but not listed there).
  // Built as DOM nodes, never innerHTML; images only from /api/files/, links only http(s) or /api/files/.
  const FILE_PATH = /^\/api\/files\/[A-Za-z0-9_-]+$/;
  const INLINE_SRC = String.raw`!\[([^\]]*)\]\(([^)\s]*)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|` + "`([^`]+)`" +
    String.raw`|(^|[^\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?!\w)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])`;
  function safeHref(u) {
    if (FILE_PATH.test(u)) return u;
    try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch (_) { return null; }
  }
  function richInline(s) {
    const re = new RegExp(INLINE_SRC, "g"), out = [];
    let last = 0, m;
    while ((m = re.exec(s))) {
      const start = m.index + (m[7] || "").length;  // italic keeps the character before its opening *
      if (start > last) out.push(s.slice(last, start));
      if (m[2] !== undefined) {
        out.push(FILE_PATH.test(m[2])
          ? el("a", { href: m[2], target: "_blank", rel: "noopener", class: "diary-img", title: m[1] || "Image" },
              el("img", { src: m[2], alt: m[1] || "Image", loading: "lazy" }))
          : el("span", { class: "hint", text: m[1] || "image" }));
      } else if (m[4] !== undefined) {
        const h = safeHref(m[4]);
        out.push(h ? el("a", { href: h, target: "_blank", rel: "noopener noreferrer" }, ...richInline(m[3])) : m[0]);
      } else if (m[5] !== undefined) out.push(el("strong", {}, ...richInline(m[5])));
      else if (m[6] !== undefined) out.push(el("code", { text: m[6] }));
      else if (m[8] !== undefined) out.push(el("em", {}, ...richInline(m[8])));
      else if (m[9] !== undefined) out.push(el("a", { href: m[9], target: "_blank", rel: "noopener noreferrer", text: m[9] }));
      last = m.index + m[0].length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }
  function richText(text) {
    const frag = document.createDocumentFragment();
    let block = null, kind = "";  // open <p>, <ul>, <ol> or <blockquote>
    const open = (k, tag) => {
      if (kind !== k) { block = el(tag); frag.append(block); kind = k; return true; }
      return false;
    };
    for (const line of String(text || "").split(/\r?\n/)) {
      let m;
      if (!line.trim()) { kind = ""; continue; }
      if ((m = /^\s{0,3}(#{1,3})\s+(.*)$/.exec(line))) {
        frag.append(el("h" + (m[1].length + 3), { class: "diary-h" }, ...richInline(m[2]))); kind = "";
      } else if ((m = /^\s*[-*•]\s+(.*)$/.exec(line))) {
        open("ul", "ul"); block.append(el("li", {}, ...richInline(m[1])));
      } else if ((m = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line))) {
        open("ol", "ol"); block.append(el("li", {}, ...richInline(m[1])));
      } else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
        if (!open("q", "blockquote")) block.append(el("br"));
        block.append(...richInline(m[1]));
      } else {
        if (!open("p", "p")) block.append(el("br"));
        block.append(...richInline(line));
      }
    }
    return frag;
  }
  // /api/files ids an entry's text refers to
  function fileRefs(text) { return [...String(text || "").matchAll(/\/api\/files\/([A-Za-z0-9_-]+)/g)].map(m => m[1]); }
  // Delete uploaded images nothing points at any more (an entry deleted or edited, an abandoned draft). Checks every
  // account's diary and Links & files first, so an image another entry still shows is kept.
  function dropUnusedFiles(ids) {
    if (!ids || !ids.length || document.documentElement.classList.contains("viewer")) return;
    const used = new Set();
    for (const r of data.rows || []) {
      for (const d of (r.narrative && r.narrative.diary) || []) fileRefs(d.text).forEach(id => used.add(id));
      for (const l of r.links || []) if (l.fileId) used.add(l.fileId);
    }
    for (const id of new Set(ids)) {
      if (!used.has(id)) fetch("/api/files/" + encodeURIComponent(id), { method: "DELETE" }).catch(() => null);
    }
  }
  // Formatting bar for a diary textarea: bold, italic, bullets, link, image, preview; images can also be pasted or
  // dropped onto the box. t._uploads lists this draft's uploads so Cancel / an abandoned draft can clean them up.
  const IMG_TYPES = /^image\/(png|jpeg|gif|webp)$/;
  function diaryToolbar(rowOf, t) {  // rowOf() → the account the images belong to
    t._uploads = [];
    const changed = () => { t.focus(); t.dispatchEvent(new Event("input", { bubbles: true })); if (preview) showPreview(); };
    const wrap = (pre, post, ph) => {
      const a = t.selectionStart, b = t.selectionEnd, sel = t.value.slice(a, b) || ph;
      t.setRangeText(pre + sel + post, a, b, "end");
      t.setSelectionRange(a + pre.length, a + pre.length + sel.length);
      changed();
    };
    const bullets = () => {
      const a = t.value.lastIndexOf("\n", Math.max(0, t.selectionStart - 1)) + 1;
      let b = t.value.indexOf("\n", t.selectionEnd); if (b < 0) b = t.value.length;
      const lines = t.value.slice(a, b).split("\n");
      const on = lines.every(l => /^\s*[-*•]\s/.test(l));
      t.setRangeText(lines.map(l => on ? l.replace(/^(\s*)[-*•]\s+/, "$1") : "- " + l).join("\n"), a, b, "select");
      changed();
    };
    const link = () => {
      const a = t.selectionStart, b = t.selectionEnd, sel = t.value.slice(a, b) || "link text";
      t.setRangeText(`[${sel}](https://)`, a, b, "end");
      const u = a + sel.length + 3;  // select the URL part to type over
      t.setSelectionRange(u, u + 8);
      changed();
    };
    const insert = (s) => {  // on its own line at the cursor
      const a = t.selectionStart, b = t.selectionEnd;
      const pre = a > 0 && t.value[a - 1] !== "\n" ? "\n" : "", post = t.value[b] && t.value[b] !== "\n" ? "\n" : "";
      t.setRangeText(pre + s + post, a, b, "end");
    };
    async function addImages(files) {
      for (const f of files) {
        if (!IMG_TYPES.test(f.type)) { alert(`${f.name || "That file"} isn't a PNG, JPEG, GIF or WebP image. Attach other files on the Links & files tab.`); continue; }
        if (f.size > 25 * 1024 * 1024) { alert(`${f.name} is over 25 MB.`); continue; }
        const ext = f.type.split("/")[1].replace("jpeg", "jpg");
        const name = (f.name && !/^image\.\w+$/.test(f.name) ? f.name : `pasted-${today()}.${ext}`).replace(/[\[\]()]/g, "");
        const marker = `![Uploading ${name}…]()`;
        insert(marker); changed();
        try {
          const r = await fetch(`/api/files?row=${encodeURIComponent(rowOf().id)}&name=${encodeURIComponent(name)}`,
            { method: "POST", headers: { "Content-Type": f.type }, body: f });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
          const meta = await r.json();
          t._uploads.push(meta.id);
          t.value = t.value.replace(marker, `![${name}](/api/files/${meta.id})`);
        } catch (e) {
          t.value = t.value.replace(marker + "\n", "").replace(marker, "");
          alert(`Couldn’t upload ${name}: ${e.message}`);
        }
        changed();
      }
    }
    t.addEventListener("paste", (e) => {
      const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter(f => IMG_TYPES.test(f.type));
      if (files.length) { e.preventDefault(); addImages(files); }
    });
    t.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
    t.addEventListener("drop", (e) => {
      if (e.dataTransfer.files.length) { e.preventDefault(); t.focus(); addImages([...e.dataTransfer.files]); }
    });
    t.addEventListener("keydown", (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "b") { e.preventDefault(); wrap("**", "**", "bold"); }
      else if (k === "i") { e.preventDefault(); wrap("*", "*", "italic"); }
      else if (k === "k") { e.preventDefault(); link(); }
    });
    const pick = el("input", { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple: true, hidden: true });
    pick.addEventListener("change", () => { addImages([...pick.files]); pick.value = ""; });
    let preview = null;
    const showPreview = () => preview.replaceChildren(t.value.trim() ? richText(t.value) : el("p", { class: "hint", text: "Nothing to preview." }));
    const prevBtn = el("button", { type: "button", class: "fmt-btn fmt-preview", title: "Show how the entry will look", text: "Preview" });
    prevBtn.addEventListener("click", () => {
      if (preview) { preview.remove(); preview = null; prevBtn.setAttribute("aria-pressed", "false"); return; }
      preview = el("div", { class: "diary-text diary-preview" }); t.after(preview); showPreview();
      prevBtn.setAttribute("aria-pressed", "true");
    });
    t.addEventListener("input", () => { if (preview) showPreview(); });
    const b = (kid, title, fn) => el("button", { type: "button", class: "fmt-btn", title, onmousedown: (e) => e.preventDefault(), onclick: fn }, kid);
    return el("div", { class: "fmt-bar", role: "toolbar", "aria-label": "Formatting" },
      b(el("b", { text: "B" }), "Bold (⌘B)", () => wrap("**", "**", "bold")),
      b(el("i", { text: "I" }), "Italic (⌘I)", () => wrap("*", "*", "italic")),
      b("•", "Bulleted list", bullets),
      b("🔗", "Link (⌘K)", link),
      b("🖼", "Add an image (or paste / drop one into the box)", () => pick.click()),
      prevBtn, pick,
      el("span", { class: "fmt-hint hint", text: "Paste or drop images" }));
  }

  function diaryEntryEl(d) {
    const row = narrRow, n = narr(row);
    const box = el("div", { class: "diary-entry" + (d.by === "AI Assistant" ? " ai" : ""), "data-id": d.id || "" });
    const show = () => box.replaceChildren(
      el("div", { class: "diary-head" }, el("b", { text: d.at || "" }), el("span", { class: "narr-meta", text: d.by || "" }),
        el("button", { type: "button", class: "link-btn", text: "Edit", onclick: edit }),
        el("button", { type: "button", class: "link-btn", text: "Delete", onclick: () => {
          if (!confirm("Delete this diary entry?")) return;
          n.diary.splice(n.diary.indexOf(d), 1); touch(row); markDirty(); refreshRow(row); renderNarrative();
          dropUnusedFiles(fileRefs(d.text));
        } })),
      el("div", { class: "diary-text" }, richText(d.text)));
    const edit = () => {
      const date = el("input", { type: "date", value: d.at || today() });
      const t = el("textarea", { rows: "4" }); t.value = d.text || "";
      t.addEventListener("input", () => autosize(t));
      box.replaceChildren(diaryToolbar(() => row, t), t, el("div", { class: "diary-new-bar" }, date,
        el("button", { type: "button", class: "btn ghost small", text: "Cancel", onclick: () => { dropUnusedFiles(t._uploads); t._uploads = []; show(); } }),
        el("button", { type: "button", class: "btn primary small", text: "Save", onclick: () => {
          const before = fileRefs(d.text), added = t._uploads; t._uploads = [];
          d.text = t.value.trim(); d.at = date.value || d.at; touch(row); markDirty(); refreshRow(row); renderNarrative();
          dropUnusedFiles([...before, ...added]);
        } })));
      requestAnimationFrame(() => { autosize(t); t.focus(); });
    };
    show();
    return box;
  }
  // uploads in diary drafts that are about to be thrown away (unsaved new entry or edit)
  function dropDraftUploads(root) {
    const ids = [...root.querySelectorAll("textarea")].flatMap(t => { const u = t._uploads || []; t._uploads = []; return u; });
    dropUnusedFiles(ids);
  }
  $("#narrative").addEventListener("close", () => {
    dropDraftUploads($("#narrative-body"));
    if (regroup) { regroup = false; render(); } else if (narrRow) refreshRow(narrRow);
    narrRow = null;
  });

  function sectionTotal(secId) {
    return rowsOf(secId).reduce((t, r) => t + parseAbv(r.abv), 0);
  }

  // Pipeline by product. ROM-linked accounts use their ROM's split (row.abvByProduct, set by the server, support
  // included); the rest split their ABV across their product chips by list price. VKS, vDefend, AgentMinder and PS
  // have no list price, so they get dollars only from ROMs or when they're an account's only products.
  const LIST_PRICE = { spring: 250000, ta: 150000, ds: 87500, tp: 100000, tdi: 72000 };
  function productSplit(row) {
    if (row.napkinId && row.abvByProduct) return row.abvByProduct;
    const abv = parseAbv(row.abv), keys = rowProducts(row).map(o => o.key);
    if (!abv) return {};
    if (!keys.length) return { other: abv };
    const w = keys.map(k => LIST_PRICE[k] || 0), sum = w.reduce((t, x) => t + x, 0);
    return Object.fromEntries(keys.map((k, i) => [k, sum ? abv * w[i] / sum : abv / keys.length]));
  }
  // One entry per product that has dollars or accounts: {key, short, label, total, accounts, bySection:{secId: $}}
  function productBreakdown(rows = data.rows) {
    const list = [...OFFERINGS, { key: "other", short: "Other", label: "No product set" }];
    const out = list.map(o => ({ ...o, total: 0, accounts: 0, bySection: {} }));
    const by = Object.fromEntries(out.map(o => [o.key, o]));
    for (const r of rows) {
      for (const o of rowProducts(r)) by[o.key].accounts++;
      for (const [k, v] of Object.entries(productSplit(r))) {
        const g = by[k] || by.other;
        if (k === "other") g.accounts++;
        g.total += v;
        g.bySection[r.section] = (g.bySection[r.section] || 0) + v;
      }
    }
    return out.filter(g => g.total || g.accounts).sort((a, b) => b.total - a.total || b.accounts - a.accounts);
  }

  // Territory (the QBR "Territory Overview"): FY target vs forecast, qualified pipeline, and the prospect /
  // renewal / qualified-out buckets. Forecast = Closed + Committed + Upside accounts whose quarter is in the target FY;
  // qualified pipeline = accounts at or past the milestone picked in Settings. Qualified-out accounts count in neither.
  function territory() {
    const fy = targetFy(), target = parseAbv((data.settings.target || {}).abv);
    const inFy = (r) => quarterKey(r.quarter).split(" ").pop() === fy;
    const qIdx = stages().findIndex(s => s.id === data.settings.qualifiedStage);
    const isQualified = (r) => qIdx >= 0 && stages().findIndex(s => s.id === r.stage) >= qIdx;
    const sum = (rows, f = (r) => r.abv) => rows.reduce((t, r) => t + parseAbv(f(r)), 0);
    const fc = (rows, cat) => sum(rows.filter(r => inFy(r) && (cat ? r.forecast === cat : IN_FORECAST.includes(r.forecast))));
    const by = (m) => data.rows.filter(r => r.motion === m);
    const live = data.rows.filter(r => r.motion !== "out"), pro = by("prospect"), ren = by("renewal");
    const ear = sum(ren, r => r.isgEar);
    return {
      fy, target, closed: fc(live, "closed"), commit: fc(live, "commit"), best: fc(live, "best"), forecast: fc(live),
      qualifiedStage: qIdx >= 0 ? stages()[qIdx].label : "", qualified: sum(live.filter(isQualified)),
      prospects: { n: pro.length, forecast: fc(pro), qualified: sum(pro.filter(isQualified)) },
      renewals: { n: ren.length, abv: sum(ren), ear, ratio: ear ? sum(ren) / ear : null, ela: sum(ren, r => r.renewalSize) },
      out: by("out").length, unset: data.rows.filter(r => !r.motion).length,
    };
  }

  // Summary cards: by section (default), forecast by quarter, or by milestone. The choice is remembered per browser.
  let summaryMode = "section";
  try { summaryMode = localStorage.getItem("ts-summary") || "section"; } catch (_) { /* storage blocked */ }
  function groups() {
    if (summaryMode === "quarter") {
      const by = new Map();
      for (const r of data.rows) { const k = quarterKey(r.quarter) || "No quarter"; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
      return [...by.entries()].sort((x, y) => quarterOrder(x[0]) - quarterOrder(y[0])).map(([k, rows]) => ({ name: k, rows }));
    }
    if (summaryMode === "stage") {
      const out = stages().map(st => ({ name: st.label, rows: data.rows.filter(r => r.stage === st.id) }));
      out.push({ name: "No milestone", rows: data.rows.filter(r => !stages().some(st => st.id === r.stage)) });
      return out.filter(g => g.rows.length);
    }
    return sections().map(sec => ({ name: sec.name, rows: rowsOf(sec.id) }));
  }
  function renderSummary() {
    const box = $("#summary");
    const tabs = el("div", { class: "seg", role: "tablist", "aria-label": "Summarize by" },
      ...[["section", "Section"], ["quarter", "Quarter"], ["stage", "Milestone"], ["product", "Product"], ["territory", "Territory"]].map(([k, label]) =>
        el("button", { type: "button", role: "tab", "aria-selected": String(summaryMode === k), text: label, onclick: () => {
          summaryMode = k; try { localStorage.setItem("ts-summary", k); } catch (_) { /* ignore */ }
          renderSummary();
        } })));
    const cards = el("div", { class: "cards" });
    if (summaryMode === "territory") {
      const t = territory();
      const motionFilter = (m) => () => { const sel = $('#filters select[name="motion"]'); if (sel) { sel.value = sel.value === m ? "" : m; applyFilter(); } };
      const card = (k, v, s, opts = {}) => cards.append(el(opts.onclick ? "button" : "div",
        { type: opts.onclick ? "button" : null, class: "stat" + (opts.onclick ? " stat-btn" : "") + (opts.cls ? " " + opts.cls : ""), onclick: opts.onclick, title: opts.title },
        el("div", { class: "k", text: k }), el("div", { class: "v", text: v }), el("div", { class: "s", text: s })));
      card(`${t.fy} ABV target`, t.target ? fmtTotal(t.target) : "Not set", t.target ? "Set in Settings" : "Add it in Settings");
      card(`${t.fy} forecast`, fmtTotal(t.forecast), `Closed ${fmtTotal(t.closed)} · Committed ${fmtTotal(t.commit)} · Upside ${fmtTotal(t.best)}`,
        { title: `Accounts at sales stage Closed, Committed or Upside with a ${t.fy} quarter` });
      card("Gap to target", t.target ? fmtTotal(Math.max(0, t.target - t.forecast)) : "—",
        !t.target ? "Needs a target" : t.forecast >= t.target ? "Forecast covers the target" : `${Math.round(t.forecast / t.target * 100)}% covered`, { cls: "gap" });
      card("Qualified pipeline", t.qualifiedStage ? fmtTotal(t.qualified) : "—", t.qualifiedStage ? `${t.qualifiedStage} or later` : "Pick the starting milestone in Settings");
      card("Prospects", String(t.prospects.n), `${fmtTotal(t.prospects.forecast)} forecast · ${fmtTotal(t.prospects.qualified)} qualified`,
        { onclick: motionFilter("prospect"), title: "Show these accounts" });
      card("Renewals", String(t.renewals.n), `${fmtTotal(t.renewals.abv)} ABV · ${t.renewals.ratio != null ? Math.round(t.renewals.ratio * 100) + "% ABV/EAR" : "no EAR yet"}`,
        { onclick: motionFilter("renewal"), title: `ABV/EAR = renewal accounts' ABV ÷ their ISG ${t.fy} EAR. Click to show these accounts.` });
      card("Qualified out", String(t.out), "accounts", { onclick: motionFilter("out"), title: "Show these accounts" });
      if (t.unset) card("No motion set", String(t.unset), "accounts to classify", { onclick: motionFilter("-"), title: "Show these accounts" });
    } else if (summaryMode === "product") {
      // a card per product; clicking one filters the list to it
      for (const g of productBreakdown()) {
        cards.append(el("button", { type: "button", class: "stat stat-btn", title: `${g.label}: show these accounts`, onclick: () => {
          const sel = $('#filters select[name="product"]');
          if (sel && g.key !== "other") { sel.value = sel.value === g.key ? "" : g.key; applyFilter(); }
        } },
          el("div", { class: "k", text: g.short }),
          el("div", { class: "v", text: fmtTotal(Math.round(g.total)) }),
          el("div", { class: "s", text: `${g.label} · ${g.accounts} account${g.accounts === 1 ? "" : "s"}` })));
      }
    } else for (const g of groups()) {
      const tot = g.rows.reduce((t, r) => t + parseAbv(r.abv), 0);
      cards.append(el("div", { class: "stat" },
        el("div", { class: "k", text: g.name }),
        el("div", { class: "v", text: fmtTotal(tot) }),
        el("div", { class: "s", text: `${g.rows.length} accounts` })));
    }
    const all = data.rows.reduce((t, r) => t + parseAbv(r.abv), 0);
    if (summaryMode !== "territory") cards.append(el("div", { class: "stat total" },
      el("div", { class: "k", text: "Total" }),
      el("div", { class: "v", text: fmtTotal(all) }),
      el("div", { class: "s", text: `${data.rows.length} accounts` })));
    const head = el("div", { class: "summary-head" }, tabs);
    if (summaryMode === "product") head.append(
      el("button", { type: "button", class: "btn small", text: "Present slide", onclick: () => present([productSlide()]) }),
      el("button", { type: "button", class: "btn small", text: "Export slide", onclick: () => exportPptx([productSlide()]).catch(err => alert("Export failed: " + err.message)) }),
      el("span", { class: "summary-note", text: "ROM accounts use the ROM's split; others split ABV by product list price." }));
    box.replaceChildren(head, cards);
    document.querySelectorAll(".agency-head").forEach(h => {
      const a = agencies().find(x => x.id === h.dataset.agency);
      if (a) $(".meta", h).textContent = agencyMeta(a);
    });
    document.querySelectorAll(".section[data-section]").forEach(sec => {
      const id = sec.dataset.section;
      const m = $(".meta", sec);
      if (m) m.textContent = `${rowsOf(id).length} accounts · ${fmtTotal(sectionTotal(id))} min ABV · slide title “${sections().find(s => s.id === id).title}”`;
    });
  }

  // Filter bar: text search plus milestone / product / quarter / checklist / flag pickers, combined with AND.
  function renderFilters() {
    const keep = Object.fromEntries([...document.querySelectorAll("#filters select")].map(x => [x.name, x.value]));
    const pick = (name, label, opts) => el("select", { name, "aria-label": label, onchange: applyFilter },
      el("option", { value: "", text: label }), ...opts.map(([v, t]) => el("option", { value: v, text: t, selected: keep[name] === v })));
    const quarters = [...new Set(data.rows.map(r => quarterKey(r.quarter)).filter(Boolean))].sort((x, y) => quarterOrder(x) - quarterOrder(y));
    const view = el("div", { class: "seg view-seg", role: "tablist", "aria-label": "Group accounts by" },
      ...[["section", "Sections"], ["agency", "Agencies"]].map(([k, label]) => el("button", { type: "button", role: "tab", "aria-selected": String(viewMode === k), text: label,
        title: k === "agency" ? "Group accounts under their agency, with rollup ABV" : "Priority, Pipeline and Nurture", onclick: () => {
          if (viewMode === k) return;
          viewMode = k; try { localStorage.setItem("ts-view", k); } catch (_) { /* ignore */ }
          render();
        } })));
    $("#filters").replaceChildren(view,
      pick("agency", "Any agency", [...sortedAgencies().map(a => [a.id, a.short ? `${a.short} · ${a.name}` : a.name]), ["-", "No agency"]]),
      pick("stage", "Any milestone", [...stages().map(st => [st.id, st.label]), ["-", "No milestone"]]),
      pick("product", "Any product", OFFERINGS.map(o => [o.key, o.short])),
      pick("quarter", "Any quarter", [...quarters.map(q => [q, q]), ["-", "No quarter"]]),
      pick("check", "Any checklist", checklist().map(c => [c.id, c.label])),
      pick("motion", "Any motion", [...MOTIONS, ["-", "No motion"]]),
      pick("flag", "Any status", [["stale", "Not updated recently"], ["ai", "Updated by AI"],
        ["removal", "Suggested for removal"], ["latest", "Has Latest"]]),
      el("span", { id: "filter-count", class: "filter-count" }));
  }

  // Upcoming events: free text at the top of the page (webinars, Explore on Tour, Carahsoft events…), stored
  // in the pipeline doc as `events:{text,at}` and saved by the normal autosave. Redrawn on render, except
  // while Jeff is typing in it (polling also pauses then).
  function renderEvents() {
    const t = $("#events-text");
    const ev = data.events || {};
    if (document.activeElement !== t) t.value = ev.text || "";
    autosize(t);
    $("#events-at").textContent = ev.at
      ? "updated " + new Date(ev.at).toLocaleDateString([], { month: "short", day: "numeric" }) : "";
    eventsToggleText();
  }
  function eventsToggleText() {
    const open = $("#events").classList.contains("open");
    const n = (data.events && data.events.text || "").split("\n").filter(x => x.trim()).length;
    $("#events-toggle").textContent = open ? "Hide" : n ? `Show (${n})` : "Show";
    $("#events-toggle").setAttribute("aria-expanded", String(open));
  }
  $("#events-toggle").addEventListener("click", () => {
    $("#events").classList.toggle("open");
    eventsToggleText();
    if ($("#events").classList.contains("open")) autosize($("#events-text"));
  });
  $("#filter-toggle").addEventListener("click", () => {
    const open = document.body.classList.toggle("filters-open");
    $("#filter-toggle").setAttribute("aria-expanded", String(open));
  });
  $("#events-text").addEventListener("input", e => {
    data.events = { text: e.target.value, at: new Date().toISOString() };
    autosize(e.target);
    markDirty();
  });

  function render() {
    renderEvents();
    if (!Array.isArray(data.settings.checklist)) data.settings.checklist = STARTER_CHECKLIST.map(c => ({ ...c }));
    if (!Array.isArray(data.settings.stages)) data.settings.stages = STARTER_STAGES.map(c => ({ ...c }));
    if (!Array.isArray(data.settings.plays)) data.settings.plays = STARTER_PLAYS.map(c => ({ ...c, products: [...c.products] }));
    if (!data.settings.staleDays) data.settings.staleDays = 30;
    if (!data.settings.trackingSince) data.settings.trackingSince = today();
    const due = briefingDue();  // none yet, or a week old: the Monday reminder (no routine writes this copy's)
    $("#btn-briefing").classList.toggle("has-new", due || (!!data.briefing && data.briefing.at !== seenBriefing()));
    $("#btn-briefing").title = due ? "The weekly briefing is due: open it to copy the requests for Claude" : "Weekly pipeline briefing from the AI Assistant";
    const main = $("#sections");
    main.replaceChildren();
    document.body.classList.toggle("by-agency", viewMode === "agency");
    const block = (attrs, head, rows, add) => {
      const table = el("table", { class: "grid" },
        el("colgroup", {}, el("col", { class: "col-n" }), el("col", { class: "col-acct" }), el("col", { class: "col-stage" }),
          el("col", { class: "col-abv" }), el("col", { class: "col-com" }), el("col", { class: "col-latest" }), el("col", { class: "col-act" })),
        el("thead", {}, el("tr", {}, ...["#", "Account", "Milestone", "ABV & quarter", "Commentary & next steps", "Latest research", ""].map(t => el("th", { text: t })))));
      const tb = el("tbody");
      rows.forEach((r, i) => tb.append(rowEl(r, i)));
      table.append(tb);
      main.append(el("section", attrs, head, el("div", { class: "table-wrap" }, table), el("div", { class: "mcards" }, ...rows.map(cardEl)), add));
    };
    if (viewMode === "agency") {
      // new accounts added under an agency start in Nurture, like new prospects
      const nurture = (sections().find(x => x.id === "nurture") || sections()[sections().length - 1]).id;
      for (const a of sortedAgencies()) block({ class: "section agency-group", "data-agency": a.id }, agencyHead(a), kidsOf(a),
        el("button", { class: "btn small add-row", type: "button", text: `+ Add account to ${a.short || a.name}`, onclick: () => addRow(nurture, a.id) }));
      const loose = unassigned();
      if (loose.length) block({ class: "section agency-group", "data-agency": "" },
        el("div", { class: "section-head" }, el("h2", { text: "No agency yet" }), el("span", { class: "meta", text: "Every account needs an agency: open its Profile and pick one." })), loose, null);
      main.append(el("button", { class: "btn small add-agency", type: "button", text: "+ Add agency", onclick: () => { if (addAgency()) render(); } }));
    } else for (const s of sections()) {
      block({ class: "section", "data-section": s.id }, el("div", { class: "section-head" }, el("h2", { text: s.name }), el("span", { class: "meta" })), rowsOf(s.id),
        el("button", { class: "btn small add-row", type: "button", text: `+ Add account to ${s.name}`, onclick: () => addRow(s.id) }));
    }
    const arch = archivedPanel();
    if (arch) main.append(arch);
    renderSummary();
    renderFilters();
    applyFilter();
  }

  // Hidden rows measure as zero height, so re-fit the visible grid textareas whenever filtering or the
  // window width can have changed what they need.
  function fitGrid() {
    requestAnimationFrame(() => document.querySelectorAll(".grid tbody tr:not(.hidden) textarea").forEach(autosize));
  }

  // Archive: an account Jeff no longer covers (a territory change) moves from data.rows to data.archived with its
  // Profile, Diary and links, so nothing that reads the pipeline (summaries, slides, heat map, campaigns, research,
  // the AI tools) sees it. Restore puts it back at the end of its old section. Viewers never get data.archived.
  function archiveRow(row) {
    const reason = prompt(`Archive ${row.account || "this account"}?\n\nIt leaves the pipeline, slides, heat map and research, keeps its Profile and Diary, and can be restored from "Archived accounts" at the bottom of the page.\n\nReason (optional):`,
      row.removal ? row.removal.reason || "" : "");
    if (reason === null) return;
    data.rows.splice(data.rows.indexOf(row), 1);
    delete row.removal;
    row.archived = { at: today(), by: window.TS_OWNER || "Jeff", reason: reason.trim() };
    (data.archived = data.archived || []).push(row);
    render(); markDirty(); toast(`Archived ${row.account || "account"}`);
  }
  function restoreRow(row) {
    data.archived.splice(data.archived.indexOf(row), 1);
    delete row.archived;
    row.touchedAt = today();
    data.rows.push(row);
    render(); markDirty();
    const s = sections().find(x => x.id === row.section);
    toast(`Restored ${row.account || "account"}${s ? " to " + s.name : ""}`);
  }
  function archivedPanel() {
    const list = data.archived || [];
    if (!list.length) return null;
    const tb = el("tbody");
    for (const r of list) {
      const a = agencyOf(r), info = r.archived || {};
      tb.append(el("tr", {},
        el("td", {}, el("b", { text: r.account || "(no name)" })),
        el("td", { text: a ? a.short || a.name : "" }),
        el("td", { class: "num", text: r.abv || "" }),
        el("td", { text: info.at || "" }),
        el("td", { text: info.reason || "" }),
        el("td", {}, el("button", { type: "button", class: "btn small", text: "Restore", onclick: () => restoreRow(r) }))));
    }
    return el("details", { class: "archived-panel" },
      el("summary", { text: `Archived accounts (${list.length})` }),
      el("p", { class: "meta", text: "Not in the pipeline, slides, heat map, campaigns or research. Profile, Diary and links are kept." }),
      el("table", { class: "archived-table" },
        el("thead", {}, el("tr", {}, ...["Account", "Agency", "ABV", "Archived", "Reason", ""].map(t => el("th", { text: t })))), tb));
  }

  function addRow(secId, agencyId) {
    const row = { id: "r" + Date.now().toString(36), section: secId, account: "", stage: "", useCase: "", quarter: "",
      abv: "", offerings: Object.fromEntries(OFFERINGS.map((o) => [o.key, false])), checks: [], commentary: "Next: ",
      touchedAt: today() };
    if (agencyId) row.agencyId = agencyId;
    data.rows.push(row);
    render(); markDirty();
    const tr = document.querySelector(`tr[data-id="${row.id}"] textarea`);
    if (tr) { tr.scrollIntoView({ block: "center" }); tr.focus(); }
  }

  function matches(row, f) {
    if (f.stage && (f.stage === "-" ? stages().some(s => s.id === row.stage) : row.stage !== f.stage)) return false;
    if (f.product && !(row.offerings && row.offerings[f.product])) return false;
    if (f.quarter && (f.quarter === "-" ? quarterKey(row.quarter) : quarterKey(row.quarter) !== f.quarter)) return false;
    if (f.check && !(row.checks || []).includes(f.check)) return false;
    if (f.motion && (f.motion === "-" ? row.motion : row.motion !== f.motion)) return false;
    if (f.agency && (f.agency === "-" ? agencyOf(row) : row.agencyId !== f.agency)) return false;
    if (f.flag === "stale" && !isStale(row)) return false;
    if (f.flag === "ai" && !row.claude) return false;
    if (f.flag === "removal" && !row.removal) return false;
    if (f.flag === "latest" && !row.latest) return false;
    // the header box filters by account name only; 🔍 Search all covers every field
    if (f.q && !(row.account || "").toLowerCase().includes(f.q)) return false;
    return true;
  }
  function applyFilter() {
    const f = Object.fromEntries([...document.querySelectorAll("#filters select")].map(x => [x.name, x.value]));
    f.q = $("#search").value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll(".grid tbody tr").forEach(tr => {
      const row = data.rows.find(r => r.id === tr.dataset.id);
      const ok = !!row && matches(row, f);
      tr.classList.toggle("hidden", !ok);
      if (ok) shown++;
    });
    document.querySelectorAll(".mcard").forEach(c => {
      const row = data.rows.find(r => r.id === c.dataset.id);
      c.classList.toggle("hidden", !(row && matches(row, f)));
    });
    const active = f.q || Object.entries(f).some(([k, v]) => k !== "q" && v);
    const c = $("#filter-count");
    if (c) c.textContent = active ? `Showing ${shown} of ${data.rows.length}` : "";
    $("#filter-count-m").textContent = active ? `Showing ${shown} of ${data.rows.length}` : "";
    const picked = Object.entries(f).filter(([k, v]) => k !== "q" && v).length;
    $("#filter-toggle").textContent = picked ? `Filter (${picked})` : "Filter";
    document.querySelectorAll(".section").forEach(sec => sec.classList.toggle("empty-filtered", !!active && !$("tbody tr:not(.hidden)", sec)));
    fitGrid();
  }

  // ---------- slides (shared by Present and PowerPoint) ----------
  // Opportunity reviews (review.js) for the Priority accounts that have one open the deck, in row order.
  function reviewCtx(extra) {
    return Object.assign({ el, today, autosize, forecastLabel: (v) => optLabel(FORECASTS, v),
      preview: (row) => { if ($("#narrative").open) $("#narrative").close(); present([reviewSlide(row)]); } }, extra);
  }
  function reviewSlide(row) { return { kind: "review", row, footer: "" }; }
  function buildSlides() {
    const out = rowsOf("priority").filter(OppReview.has).map(reviewSlide);
    for (const s of sections()) {
      const rows = rowsOf(s.id);
      const per = Math.max(1, Number(s.rowsPerSlide) || 4);
      for (let i = 0; i < rows.length; i += per) {
        out.push({ section: s, title: i === 0 ? s.title : `${s.title} (cont.)`, rows: rows.slice(i, i + per), dense: per > 4 });
      }
    }
    out.forEach((sl, i) => (sl.footer = `${sl.section && sl.section.footer ? sl.section.footer + " · " : ""}${i + 1} / ${out.length}`));
    return out;
  }

  // The pipeline-by-product slide (from the Product summary tab): a table by section plus a bar chart.
  const PRODUCT_NOTE = "ROM-linked accounts use the ROM's product split (support included); other accounts split ABV by product list price.";
  function productSlide() {
    const groups = productBreakdown();
    return { kind: "product", title: "Pipeline by Product", groups, sections: sections(),
      total: groups.reduce((t, g) => t + g.total, 0), accounts: data.rows.length,
      footer: `${PRODUCT_NOTE} Accounts can carry several products, so account counts overlap.` };
  }
  const productCols = (sl) => ["Product", ...sl.sections.map(s => s.name), "Total ABV", "Accounts"];
  const productRow = (sl, g) => [`${g.short} · ${g.label}`, ...sl.sections.map(s => g.bySection[s.id] ? fmtTotal(Math.round(g.bySection[s.id])) : "—"),
    fmtTotal(Math.round(g.total)), String(g.accounts)];
  const productTotalRow = (sl) => ["Total", ...sl.sections.map(s => fmtTotal(Math.round(sl.groups.reduce((t, g) => t + (g.bySection[s.id] || 0), 0)))),
    fmtTotal(Math.round(sl.total)), String(sl.accounts)];

  function addProductSlide(pptx, sl, X, W) {
    const s = pptx.addSlide();
    s.background = { color: "FFFFFF" };
    s.addText(sl.title, { x: X, y: 0.22, w: W, h: 0.7, fontFace: "Arial", fontSize: 30, color: "00669A" });
    const tw = 8.0, cols = productCols(sl);
    const firstW = 2.75, restW = (tw - firstW) / (cols.length - 1);
    const border = { type: "solid", pt: 1, color: "1A1A1A" };
    const cell = (t, i, o = {}) => ({ text: t, options: { align: i ? "right" : "left", ...o } });
    s.addTable([
      cols.map((t, i) => cell(t, i, { bold: true, color: "FFFFFF", fill: { color: "1F4E79" } })),
      ...sl.groups.map(g => productRow(sl, g).map((t, i) => cell(t, i, { color: "1A1A1A" }))),
      productTotalRow(sl).map((t, i) => cell(t, i, { bold: true, color: "1A1A1A", fill: { color: "EEF2F6" } })),
    ], { x: X, y: 1.05, w: tw, colW: [firstW, ...Array(cols.length - 1).fill(+restW.toFixed(3))], fontFace: "Arial",
      fontSize: sl.groups.length > 8 ? 11 : 12, border, valign: "middle", margin: 0.06, autoPage: false });
    // bar chart drawn as shapes, so it looks the same in PowerPoint, Keynote and Google Slides
    const bars = sl.groups.filter(g => g.total > 0), max = Math.max(1, ...bars.map(g => g.total));
    const cx = X + tw + 0.35, cw = X + W - cx, track = cw - 0.7 - 0.95;
    const txt = { fontFace: "Arial", fontSize: 12, valign: "middle", margin: 0 };
    s.addText("Total ABV by product", { ...txt, x: cx, y: 1.05, w: cw, h: 0.3, color: "5A6470" });
    bars.forEach((g, i) => {
      const y = 1.5 + i * 0.45;
      s.addText(g.short, { ...txt, x: cx, y, w: 0.7, h: 0.32, bold: true, color: "1F4E79" });
      s.addShape(pptx.ShapeType.rect, { x: cx + 0.7, y: y + 0.03, w: Math.max(0.03, track * g.total / max), h: 0.26, fill: { color: "1F4E79" }, line: { color: "1F4E79", width: 0 } });
      s.addText(fmtTotal(Math.round(g.total)), { ...txt, x: cx + 0.7 + track, y, w: 0.95, h: 0.32, align: "right", color: "1A1A1A" });
    });
    s.addText(sl.footer, { x: X, y: 6.85, w: W, h: 0.45, fontFace: "Arial", fontSize: 10, color: "5A6470", valign: "top" });
  }

  // PowerPoint sizes table rows itself, so estimate wrapped heights (Arial ≈ 0.5 em per char) and
  // pick the largest font that keeps the table between the title (1.05 in) and the footer (6.95 in).
  function fitFontPt(sl, W, margin, maxPt) {
    const linesIn = (text, colIn, pt) => {
      const perLine = Math.max(1, Math.floor(((colIn - 2 * margin) * 72) / (0.5 * pt)));
      return String(text).split("\n").reduce((n, p) => n + Math.max(1, Math.ceil(p.length / perLine)), 0);
    };
    const rowIn = (cells, pt) => Math.max(...cells.map((t, i) => linesIn(t, COLS[i].w * W, pt))) * pt * 1.2 / 72 + 2 * margin;
    for (let pt = maxPt; pt > 9; pt--) {
      const h = rowIn(COLS.map(c => c.label), pt) + sl.rows.reduce((t, r) => t + rowIn(COLS.map(c => slideCell(r, c.key)), pt), 0);
      if (h <= 6.95 - 1.05) return pt;
    }
    return 9;
  }

  // Commentary as PptxGenJS text runs: free text, a blank line, then the [checklist] phrases in italics.
  function commentaryRuns(row) {
    const { text, checks } = slideCommentary(row);
    if (!checks) return text;
    if (!text) return [{ text: checks, options: { italic: true } }];
    return [{ text, options: { breakLine: true } }, { text: "", options: { breakLine: true } }, { text: checks, options: { italic: true } }];
  }

  // PowerPoint export, laid out like the exec template (13.33 x 7.5 in)
  async function exportPptx(only) {
    if (typeof PptxGenJS === "undefined") { alert("PowerPoint library failed to load."); return; }
    const slides = only || buildSlides();
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";
    pptx.title = "Sales Workbench";
    const W = 12.63, X = 0.35;
    const border = { type: "solid", pt: 1, color: "1A1A1A" };
    for (const sl of slides) {
      if (sl.kind === "product") { addProductSlide(pptx, sl, X, W); continue; }
      if (sl.kind === "review") { OppReview.addSlide(pptx, sl.row, reviewCtx({ footer: sl.footer })); continue; }
      const s = pptx.addSlide();
      s.background = { color: "FFFFFF" };
      s.addText(sl.title, { x: X, y: 0.22, w: W, h: 0.7, fontFace: "Arial", fontSize: 30, color: "00669A" });
      const fs = fitFontPt(sl, W, sl.dense ? 0.05 : 0.07, sl.dense ? 11 : 12);
      const head = COLS.map(c => ({ text: c.label, options: { bold: true, color: "FFFFFF", fill: { color: "1F4E79" }, fontSize: fs } }));
      const body = sl.rows.map(r => COLS.map(c => c.key === "products"
        ? { text: rowProducts(r).map(o => ({ text: o.short, options: { bold: true, color: "1F4E79", breakLine: true } })), options: { fontSize: fs } }
        : c.key === "commentary" ? { text: commentaryRuns(r), options: { fontSize: fs, color: "1A1A1A" } }
        : { text: slideCell(r, c.key), options: { fontSize: fs, color: "1A1A1A" } }));
      s.addTable([head, ...body], {
        x: X, y: 1.05, w: W, colW: COLS.map(c => +(c.w * W).toFixed(3)),
        fontFace: "Arial", border, valign: "top", margin: sl.dense ? 0.05 : 0.07, autoPage: false,
      });
      s.addText(sl.footer, { x: X, y: 7.0, w: W, h: 0.3, fontFace: "Arial", fontSize: 10, color: "5A6470" });
    }
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    await pptx.writeFile({ fileName: `${only ? "Pipeline_by_Product" : "Sales_Targets"}_${stamp}.pptx` });
    toast(`Exported ${slides.length} slide${slides.length === 1 ? "" : "s"}`);
  }

  // In-browser presenter
  let pIndex = 0, pSlides = [];
  function commentaryTd(row) {
    const { text, checks } = slideCommentary(row);
    return el("td", {}, ...(text ? [el("div", { text })] : []), ...(checks ? [el("div", { class: "slide-checks", text: checks })] : []));
  }
  function productSlideNode(sl) {
    const cols = productCols(sl);
    const t = el("table", { class: "ptable" },
      el("colgroup", {}, ...cols.map((_, i) => el("col", { style: `width:${i ? (62 / (cols.length - 1)) : 38}%` }))),
      el("tr", {}, ...cols.map((c, i) => el("th", { class: i ? "num" : "", text: c }))),
      ...sl.groups.map(g => el("tr", {}, ...productRow(sl, g).map((c, i) => el("td", { class: i ? "num" : "", text: c })))),
      el("tr", { class: "ptotal" }, ...productTotalRow(sl).map((c, i) => el("td", { class: i ? "num" : "", text: c }))));
    const bars = sl.groups.filter(g => g.total > 0), max = Math.max(1, ...bars.map(g => g.total));
    const chart = el("div", { class: "pchart" }, el("div", { class: "pchart-title", text: "Total ABV by product" }),
      ...bars.map(g => el("div", { class: "pbar" }, el("span", { class: "pbar-k", text: g.short }),
        el("span", { class: "pbar-track" }, el("span", { class: "pbar-fill", style: `width:${(g.total / max) * 100}%` })),
        el("span", { class: "pbar-v", text: fmtTotal(Math.round(g.total)) }))));
    return el("div", { class: "slide product-slide" }, el("h2", { text: sl.title }), el("div", { class: "pbody" }, t, chart),
      el("div", { class: "foot", text: sl.footer }));
  }
  function slideNode(sl) {
    if (sl.kind === "product") return productSlideNode(sl);
    if (sl.kind === "review") return OppReview.slideNode(sl.row, reviewCtx({ footer: sl.footer }));
    const t = el("table", {},
      el("colgroup", {}, ...COLS.map(c => el("col", { style: `width:${c.w * 100}%` }))),
      el("tr", {}, ...COLS.map(c => el("th", { text: c.label }))),
      ...sl.rows.map(r => el("tr", {}, ...COLS.map(c => c.key === "products"
        ? el("td", {}, el("div", { class: "slide-chips" }, ...rowProducts(r).map(o => el("span", { class: "slide-chip", text: o.short }))))
        : c.key === "commentary" ? commentaryTd(r)
        : el("td", { text: slideCell(r, c.key) })))));
    return el("div", { class: "slide" + (sl.dense ? " dense" : "") }, el("h2", { text: sl.title }), t, el("div", { class: "foot", text: sl.footer }));
  }
  function showSlide() {
    const stage = $("#stage");
    const node = slideNode(pSlides[pIndex]);
    const scale = Math.min(window.innerWidth / 1920, (window.innerHeight - 30) / 1080);
    node.style.transform = `scale(${scale})`;
    stage.style.width = 1920 * scale + "px";
    stage.style.height = 1080 * scale + "px";
    stage.replaceChildren(node);
    if (pSlides[pIndex].kind === "review") { OppReview.fit(node); $("#present-count").textContent = `${pIndex + 1} / ${pSlides.length}`; return; }
    // shrink the text until the table clears the footer
    const table = $("table", node), foot = $(".foot", node);
    for (let px = 24; px > 14 && table.offsetTop + table.offsetHeight > foot.offsetTop - 12; px--) table.style.fontSize = px - 1 + "px";
    $("#present-count").textContent = `${pIndex + 1} / ${pSlides.length}`;
  }
  function present(only) {
    pSlides = only || buildSlides();
    if (!pSlides.length) return;
    pIndex = 0;
    $("#present").hidden = false;
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    showSlide();
  }
  function closePresent() {
    $("#present").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  document.addEventListener("keydown", (e) => {
    if ($("#present").hidden) return;
    if (e.key === "Escape") closePresent();
    else if (["ArrowRight", "PageDown", " "].includes(e.key)) { pIndex = Math.min(pSlides.length - 1, pIndex + 1); showSlide(); e.preventDefault(); }
    else if (["ArrowLeft", "PageUp"].includes(e.key)) { pIndex = Math.max(0, pIndex - 1); showSlide(); e.preventDefault(); }
  });
  $("#present").addEventListener("click", (e) => { if (e.target.id === "present") closePresent(); else { pIndex = Math.min(pSlides.length - 1, pIndex + 1); showSlide(); } });
  window.addEventListener("resize", () => { if (!$("#present").hidden) showSlide(); else fitGrid(); });
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && !$("#present").hidden) showSlide(); });

  // ---------- settings ----------
  function openSettings() {
    const f = $("#settings-form");
    settingsChecklist = checklist().map(c => ({ ...c }));
    renderChecklistEditor();
    settingsStages = stages().map(c => ({ ...c }));
    renderStageEditor();
    f.elements["stale-days"].value = data.settings.staleDays || 30;
    showQbr();
    const tg = data.settings.target || {};
    f.elements["target-fy"].value = tg.fy || "FY27";
    f.elements["target-abv"].value = tg.abv || "";
    settingsQualified = data.settings.qualifiedStage || "";
    renderQualifiedPick();
    settingsPlays = plays().map(p => ({ ...p, products: [...(p.products || [])] }));
    renderPlayEditor();
    const box = $("#settings-sections");
    box.replaceChildren();
    for (const s of sections()) {
      box.append(el("fieldset", {},
        el("legend", { text: `${s.name} slides` }),
        el("label", {}, "Slide title", el("input", { name: `title-${s.id}`, value: s.title })),
        el("label", {}, "Footer note", el("textarea", { name: `footer-${s.id}`, rows: "2" }, s.footer || "")),
        el("label", {}, "Accounts per slide", el("input", { name: `per-${s.id}`, type: "number", min: "1", max: "10", value: s.rowsPerSlide }))));
    }
    $("#settings").returnValue = "";
    $("#settings").showModal();
  }
  // Settings edits a copy of the checklist; it replaces the real one only on Save.
  let settingsChecklist = [];
  function renderChecklistEditor() {
    const list = settingsChecklist;
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; renderChecklistEditor(); };
    $("#settings-checklist").replaceChildren(...list.map((c, i) => el("div", { class: "check-edit" },
      el("input", { "aria-label": "Checklist item", placeholder: "Checklist item", value: c.label, oninput: (e) => (c.label = e.target.value) }),
      el("input", { "aria-label": "Slide phrase", placeholder: "Slide phrase (blank = item text)", value: c.phrase || "", oninput: (e) => (c.phrase = e.target.value) }),
      weightPicker(c),
      el("button", { class: "icon-btn", type: "button", title: "Move up", text: "↑", onclick: () => move(i, -1) }),
      el("button", { class: "icon-btn", type: "button", title: "Move down", text: "↓", onclick: () => move(i, 1) }),
      el("button", { class: "icon-btn del", type: "button", title: "Remove item", text: "✕", onclick: () => { list.splice(i, 1); renderChecklistEditor(); } }))));
  }
  // Weight 1-5: how much the item counts toward Qualification on the heat map (missing = 1)
  function weightPicker(c) {
    const s = el("select", { "aria-label": "Weight", title: "Weight on the heat map: 1 = minor, 5 = deal-defining",
      onchange: (e) => (c.weight = Number(e.target.value)) });
    for (let w = 1; w <= 5; w++) s.append(el("option", { value: String(w), text: "Weight " + w, selected: (Number(c.weight) || 1) === w }));
    return s;
  }
  let settingsStages = [];
  function renderStageEditor() {
    const list = settingsStages;
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; renderStageEditor(); };
    $("#settings-stages").replaceChildren(...list.map((c, i) => el("div", { class: "check-edit stage-edit" },
      el("input", { "aria-label": "Milestone", placeholder: "Milestone name", value: c.label, oninput: (e) => (c.label = e.target.value) }),
      el("button", { class: "icon-btn", type: "button", title: "Move up", text: "↑", onclick: () => move(i, -1) }),
      el("button", { class: "icon-btn", type: "button", title: "Move down", text: "↓", onclick: () => move(i, 1) }),
      el("button", { class: "icon-btn del", type: "button", title: "Remove milestone", text: "✕", onclick: () => { list.splice(i, 1); renderStageEditor(); } }))));
    renderQualifiedPick();
  }
  // "Qualified pipeline starts at": picked from the milestone list being edited
  let settingsQualified = "";
  function renderQualifiedPick() {
    const s = $("#settings-form").elements["qualified-stage"];
    s.replaceChildren(el("option", { value: "", text: "— not set —" }),
      ...settingsStages.map(st => el("option", { value: st.id, text: st.label || "(unnamed milestone)", selected: st.id === settingsQualified })));
    s.onchange = () => (settingsQualified = s.value);
  }
  // Solution plays: name, short chip label, platform, and the products in each (a product can be in several)
  let settingsPlays = [];
  function renderPlayEditor() {
    const list = settingsPlays;
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; renderPlayEditor(); };
    $("#settings-plays").replaceChildren(...list.map((p, i) => el("div", { class: "play-edit" },
      el("div", { class: "play-edit-top" },
        el("input", { "aria-label": "Play name", placeholder: "Solution play", value: p.name, oninput: (e) => (p.name = e.target.value) }),
        el("input", { "aria-label": "Short label", placeholder: "Chip label", maxlength: "12", value: p.short || "", oninput: (e) => (p.short = e.target.value) }),
        el("input", { "aria-label": "Platform", placeholder: "Platform (optional)", value: p.platform || "", oninput: (e) => (p.platform = e.target.value) }),
        el("button", { class: "icon-btn", type: "button", title: "Move up", text: "↑", onclick: () => move(i, -1) }),
        el("button", { class: "icon-btn", type: "button", title: "Move down", text: "↓", onclick: () => move(i, 1) }),
        el("button", { class: "icon-btn del", type: "button", title: "Remove play", text: "✕", onclick: () => { list.splice(i, 1); renderPlayEditor(); } })),
      el("div", { class: "chips" }, ...OFFERINGS.map(o => el("button", { type: "button", class: "chip", text: o.short, title: o.label,
        "aria-pressed": String(p.products.includes(o.key)), onclick: (e) => {
          p.products = p.products.includes(o.key) ? p.products.filter(k => k !== o.key) : [...p.products, o.key];
          e.currentTarget.setAttribute("aria-pressed", String(p.products.includes(o.key)));
        } }))),
      el("div", { class: "play-bands" }, "Heat map:", ...[["hi", "green above"], ["mid", "yellow above"]].map(([k, label]) =>
        el("label", { class: "inline" }, label, el("input", { inputmode: "decimal", value: PlayHeat.short(PlayHeat.bands(p)[k]),
          "aria-label": `${p.name || "Play"} ${label}`, onchange: (e) => {
            const n = parseAbv(e.target.value);
            if (n > 0) p.bands = { ...PlayHeat.bands(p), [k]: n };
            e.target.value = PlayHeat.short(PlayHeat.bands(p)[k]);
          } }))), el("span", { class: "muted", text: "· gray below · Lost shows $0 in red" })))));
  }
  $("#btn-add-play").addEventListener("click", () => {
    settingsPlays.push({ id: "pl" + Date.now().toString(36), name: "", short: "", platform: "", products: [] });
    renderPlayEditor();
    const inputs = document.querySelectorAll("#settings-plays .play-edit-top input:first-child");
    inputs[inputs.length - 1].focus();
  });
  $("#btn-add-stage").addEventListener("click", () => {
    settingsStages.push({ id: "s" + Date.now().toString(36), label: "" });
    renderStageEditor();
    const inputs = document.querySelectorAll("#settings-stages input");
    inputs[inputs.length - 1].focus();
  });
  // QBR prep (commentary.py): slide-ready drafts, pinned and flagged for review; "Back to automatic" unpins them.
  function qbrCount() { return data.rows.filter(r => r.commentaryPin && r.commentaryPin.kind === "qbr").length; }
  function showQbr(msg) {
    const n = qbrCount();
    $("#btn-qbr-end").hidden = !n;
    $("#btn-qbr-end").textContent = `Back to automatic (${n} QBR draft${n === 1 ? "" : "s"})`;
    $("#qbr-status").textContent = msg || "";
  }
  $("#btn-qbr").addEventListener("click", async () => {
    if (!confirm("Draft slide-ready commentary for every account? Each draft replaces the current commentary, is pinned, and is flagged Updated by AI for review.")) return;
    try {
      const r = await fetch("/api/commentary/qbr", { method: "POST" });
      const j = await r.json();
      if (!r.ok) return showQbr(j.error || "Couldn’t start: HTTP " + r.status);
      showQbr(`Drafting ${j.total} accounts${j.skipped ? ` (${j.skipped} kept as you pinned them or with nothing to write from)` : ""}. They appear over the next several minutes.`);
    } catch (_) { showQbr("Couldn’t reach the server."); }
  });
  $("#btn-qbr-end").addEventListener("click", () => {
    const rows = data.rows.filter(r => r.commentaryPin && r.commentaryPin.kind === "qbr");
    if (!rows.length || !confirm(`Unpin ${rows.length} QBR drafts? Their commentary goes back to being written from the diary.`)) return;
    for (const r of rows) { delete r.commentaryPin; refreshComTag(r); }
    markDirty();
    showQbr("Automatic commentary resumes in a few minutes.");
  });

  $("#btn-add-check").addEventListener("click", () => {
    settingsChecklist.push({ id: "c" + Date.now().toString(36), label: "", phrase: "", weight: 1 });
    renderChecklistEditor();
    const inputs = document.querySelectorAll("#settings-checklist .check-edit input:first-child");
    inputs[inputs.length - 1].focus();
  });

  $("#settings").addEventListener("close", () => {
    if ($("#settings").returnValue !== "save") return;
    data.settings.checklist = settingsChecklist.filter(c => c.label.trim()).map(c => ({ ...c, label: c.label.trim(), phrase: (c.phrase || "").trim(), weight: Math.min(5, Math.max(1, Math.round(Number(c.weight) || 1))) }));
    const ids = new Set(checklist().map(c => c.id));
    for (const r of data.rows) if (r.checks) r.checks = r.checks.filter(id => ids.has(id));
    data.settings.stages = settingsStages.filter(c => c.label.trim()).map(c => ({ id: c.id, label: c.label.trim() }));
    const sids = new Set(stages().map(c => c.id));
    for (const r of data.rows) if (r.stage && !sids.has(r.stage) && /^s[0-9a-z]+$/.test(r.stage)) r.stage = "";
    data.settings.staleDays = Math.max(1, Number($("#settings-form").elements["stale-days"].value) || 30);
    const tf = $("#settings-form").elements;
    data.settings.target = { fy: (tf["target-fy"].value.trim() || "FY27").toUpperCase().replace(/\s+/g, ""),
      abv: tf["target-abv"].value.trim() ? fmtAbv(parseAbv(tf["target-abv"].value)) : "" };
    data.settings.qualifiedStage = sids.has(settingsQualified) ? settingsQualified : "";
    data.settings.plays = settingsPlays.filter(p => p.name.trim()).map(p => ({ id: p.id, name: p.name.trim(),
      short: (p.short || "").trim() || p.name.trim().slice(0, 12), platform: (p.platform || "").trim(), products: p.products,
      ...(p.bands ? { bands: p.bands } : {}) }));
    const pids = new Set(plays().map(p => p.id));
    for (const r of data.rows) for (const f of ["plays", "playAbv"]) if (r[f]) for (const k of Object.keys(r[f])) if (!pids.has(k)) delete r[f][k];
    const f = $("#settings-form");
    for (const s of sections()) {
      s.title = f.elements[`title-${s.id}`].value;
      s.footer = f.elements[`footer-${s.id}`].value;
      s.rowsPerSlide = Math.max(1, Math.min(10, Number(f.elements[`per-${s.id}`].value) || 4));
    }
    render(); markDirty(); toast("Settings saved");
  });

  // ---------- what changed ----------
  const FIELD_NAMES = { account: "Account name", section: "Section", stage: "Milestone", useCase: "Use case", quarter: "Quarter",
    abv: "ABV", offerings: "Products", checks: "Checklist", commentary: "Commentary", nextDate: "Next action date (retired)",
    removal: "Removal suggestion", latest: "Latest", narrative: "Profile", diary: "Diary", links: "Links & files", motion: "Motion", sentiment: "Sentiment", forecast: "Sales stage", renewal: "Renewal",
    isgEar: "ISG EAR", isgArr: "ISG ARR", plays: "Solution plays", agency: "Agency", "agency name": "Agency name", "agency short": "Agency short name",
    added: "Added", deleted: "Deleted", archived: "Archived", restored: "Restored", settings: "Settings" };
  const clip = (t, n = 160) => (t || "").length > n ? t.slice(0, n - 1) + "…" : (t || "");
  // Long text: show only the part that changed, with a little context ("…tail of common text|change…").
  function changedPart(a, b) {
    a = a || ""; b = b || "";
    if (a.length + b.length < 200) return [a, b];
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    const ctx = 30, pre = p > ctx ? "…" + a.slice(p - ctx, p) : a.slice(0, p);
    const post = s > ctx ? a.slice(a.length - s, a.length - s + ctx) + "…" : a.slice(a.length - s);
    return [pre + a.slice(p, a.length - s) + post, pre + b.slice(p, b.length - s) + post];
  }
  async function openChanges() {
    const days = $("#changes-days").value, who = $("#changes-who").value;
    const list = $("#changes-list");
    list.replaceChildren(el("p", { class: "hint", text: "Loading…" }));
    if (!$("#changes").open) $("#changes").showModal();
    try {
      const r = await fetch(`/api/changes?days=${days}`, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      let items = (await r.json()).changes;
      if (who === "ai") items = items.filter(c => c.source === "AI" || c.source === "Auto");
      if (who === "people") items = items.filter(c => c.source !== "AI" && c.source !== "Auto");
      if (!items.length) { list.replaceChildren(el("p", { class: "hint", text: "No changes in this period." })); return; }
      const out = []; let day = "";
      for (const c of items) {
        const d = new Date(c.at);
        const label = d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
        if (label !== day) { day = label; out.push(el("h3", { class: "chg-day", text: label })); }
        const what = c.field === "added" ? `Added to ${c.new}` : c.field === "deleted" ? `Deleted from ${c.old}`
          : c.field === "settings" ? "Settings changed" : null;
        out.push(el("div", { class: "chg" },
          el("span", { class: "chg-time", text: d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }),
          el("span", { class: "chg-who" + (c.source === "AI" || c.source === "Auto" ? " ai" : ""), text: c.source === "AI" ? "AI" : c.source === "Auto" ? "Auto" : c.source === "script" ? "Script" : c.source === "Napkin" ? "ROM" : "You" }),
          el("div", { class: "chg-body" },
            el("b", { text: c.account || (c.field === "settings" ? "" : "(no name)") }), c.account ? " · " : "",
            FIELD_NAMES[c.field] || c.field,
            what ? el("div", { class: "chg-vals", text: what }) : (() => {
              const [o, n] = changedPart(c.old, c.new);
              return el("div", { class: "chg-vals" },
                el("span", { class: "old", title: c.old, text: clip(o, 220) || "(blank)" }), " → ",
                el("span", { class: "new", title: c.new, text: clip(n, 220) || "(blank)" }));
            })())));
      }
      list.replaceChildren(...out);
    } catch (e) {
      list.replaceChildren(el("p", { class: "hint", text: "Couldn’t load changes: " + e.message }));
    }
  }
  // Feedback inbox (Jeff's copy, with TS_PEER_KEYS): what peers sent with their Feedback button.
  let inboxItems = [];
  function inboxLabel() {
    const open = inboxItems.filter(i => !i.done).length;
    $("#btn-inbox").textContent = open ? `Feedback inbox (${open})` : "Feedback inbox";
  }
  async function loadInbox() {
    const r = await fetch("/api/inbox", { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    inboxItems = (await r.json()).items || [];
    inboxLabel();
  }
  function renderInbox() {
    const list = $("#inbox-list"), all = $("#inbox-done").checked;
    const items = inboxItems.slice().reverse().filter(i => all || !i.done);
    if (!items.length) { list.replaceChildren(el("p", { class: "hint", text: all ? "No feedback yet." : "Nothing open." })); return; }
    list.replaceChildren(...items.map(i => {
      const d = new Date(i.at);
      const box = el("input", { type: "checkbox", title: "Done" });
      box.checked = !!i.done;
      box.addEventListener("change", async () => {
        box.disabled = true;
        try {
          const r = await fetch("/api/inbox/done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: i.id, done: box.checked }) });
          if (!r.ok) throw new Error("HTTP " + r.status);
          i.done = box.checked; inboxLabel(); renderInbox();
        } catch (e) { box.checked = !box.checked; box.disabled = false; alert("Couldn’t save: " + e.message); }
      });
      return el("div", { class: "chg" + (i.done ? " done" : "") },
        el("span", { class: "chg-time", text: d.toLocaleDateString([], { month: "short", day: "numeric" }) }),
        el("span", { class: "chg-who", text: i.from || "?" }),
        el("div", { class: "chg-body" },
          el("label", { class: "inline inbox-done", title: "Done" }, box, i.page ? el("b", { text: i.page }) : "Done"),
          el("div", { class: "inbox-text", text: i.text })));
    }));
  }
  async function openInbox() {
    $("#admin").open = false;
    $("#inbox-list").replaceChildren(el("p", { class: "hint", text: "Loading…" }));
    if (!$("#inbox").open) $("#inbox").showModal();
    try { await loadInbox(); renderInbox(); }
    catch (e) { $("#inbox-list").replaceChildren(el("p", { class: "hint", text: "Couldn’t load the inbox: " + e.message })); }
  }
  $("#btn-inbox").addEventListener("click", openInbox);
  $("#inbox-done").addEventListener("change", renderInbox);

  $("#changes-days").addEventListener("change", openChanges);
  $("#changes-who").addEventListener("change", openChanges);

  // ---------- search everything ----------
  // One box over all the data, unlike the account filter in the header: account fields, Profile headings, Sales Diary
  // entries, links & files, Latest research, ROMs, campaigns (incl. draft emails), the briefing and upcoming events.
  // Every word must appear (any order, any case) in the item or its account name. Each hit opens where it lives.
  let campDoc = null;
  async function loadCampaignsForSearch() {
    try { const r = await fetch("/api/campaigns", { cache: "no-store" }); if (r.ok) campDoc = await r.json(); } catch (_) { /* optional */ }
  }
  function searchItems() {
    const out = [];
    const add = (group, title, sub, text, go) => { if (text && String(text).trim()) out.push({ group, title, sub, text: String(text), go }); };
    for (const r of data.rows) {
      const name = r.account || "Untitled";
      const goRow = () => { closeSearchAll(); showRow(r); };
      add("Accounts", name, "Account", name, goRow);
      if (agencyOf(r)) add("Accounts", name, "Agency", `${agencyOf(r).name} ${agencyOf(r).short || ""}`, goRow);
      add("Accounts", name, "Milestone", stageLabel(r), goRow);
      add("Accounts", name, "Use case", r.useCase, goRow);
      add("Accounts", name, "Quarter", r.quarter, goRow);
      add("Accounts", name, "Opportunity numbers", r.opps, goRow);
      add("Accounts", name, "Renewal & forecast", [optLabel(MOTIONS, r.motion), optLabel(FORECASTS, r.forecast), optLabel(SENTIMENTS, r.sentiment),
        r.renewalDate || r.renewalSize ? `Renewal ${r.renewalDate || ""} ${r.renewalSize || ""}`.trim() : "",
        ...plays().filter(p => (r.plays || {})[p.id]).map(p => `${p.name}: ${optLabel(PLAY_STATUS, r.plays[p.id])}`)].filter(Boolean).join(" · "), goRow);
      add("Accounts", name, "Commentary", r.commentary, goRow);
      add("Accounts", name, "Checklist", checkedItems(r).map(c => c.label).join(", "), goRow);
      add("Accounts", name, "Products", rowProducts(r).map(o => `${o.short} ${o.label}`).join(", "), goRow);
      if (r.latest) add("Accounts", name, `Latest · ${mmdd(r.latest.at)}`, r.latest.text, goRow);
      if (r.removal) add("Accounts", name, "Suggested for removal", r.removal.reason, goRow);
      const n = r.narrative || {};
      for (const sec of NARRATIVE) {
        const x = (n.sections || {})[sec.key];
        if (x) add("Profiles", name, sec.label, x.text, () => openAt(r, "narrative", `.narr-sec[data-key="${sec.key}"]`));
      }
      for (const d of n.diary || []) add("Diary entries", name, `${d.at || ""}${d.by ? " · " + d.by : ""}`, d.text,
        () => openAt(r, "diary", d.id ? `.diary-entry[data-id="${CSS.escape(d.id)}"]` : null));
      if (OppReview.has(r)) add("Profiles", name, "Opp review", OppReview.text(r), () => openAt(r, "review", null));
      for (const l of r.links || []) add("Links & files", name, (LINK_KINDS[l.kind] || LINK_KINDS.other)[1],
        [l.title, l.url || l.name, l.note].filter(Boolean).join("\n"), () => openAt(r, "links", null));
    }
    for (const a of agencies()) {
      const name = `${a.name || "Agency"} (agency)`, n = a.narrative || {};
      add("Agencies", name, "Agency", [a.name, a.short].filter(Boolean).join(" "), () => openAt(a, "narrative", null));
      for (const sec of NARRATIVE) {
        const x = (n.sections || {})[sec.key];
        if (x) add("Agencies", name, sec.label, x.text, () => openAt(a, "narrative", `.narr-sec[data-key="${sec.key}"]`));
      }
      for (const d of n.diary || []) add("Diary entries", name, `${d.at || ""}${d.by ? " · " + d.by : ""}`, d.text,
        () => openAt(a, "diary", d.id ? `.diary-entry[data-id="${CSS.escape(d.id)}"]` : null));
      for (const l of a.links || []) add("Links & files", name, (LINK_KINDS[l.kind] || LINK_KINDS.other)[1],
        [l.title, l.url || l.name, l.note].filter(Boolean).join("\n"), () => openAt(a, "links", null));
      if (a.latest) add("Agencies", name, `Latest · ${mmdd(a.latest.at)}`, a.latest.text, () => openAt(a, "latest", null));
    }
    for (const nk of napkins) {
      const acct = data.rows.find(r => r.id === nk.accountId);
      add("ROMs", nk.title || "Untitled ROM", acct ? `ROM · ${acct.account}` : "ROM",
        [nk.title, nk.subtitle, nk.footnote, ...(nk.lines || []).map(l => [l.label, l.sku, l.description].filter(Boolean).join(" "))].filter(Boolean).join("\n"),
        () => { location.href = "napkin.html#" + encodeURIComponent(nk.id); });
    }
    for (const c of (campDoc && campDoc.campaigns) || []) {
      const go = () => { location.href = "campaigns.html#" + encodeURIComponent(c.id); };
      add("Campaigns", c.name || "Untitled campaign", [c.date, c.location].filter(Boolean).join(" · ") || "Campaign",
        [c.name, c.location, c.description, c.summary].filter(Boolean).join("\n"), go);
      for (const t of c.targets || []) add("Campaigns", c.name || "Campaign", `Target · ${t.account || ""}`,
        [t.account, ...(t.why || []), t.subject, t.body].filter(Boolean).join("\n"), go);
    }
    if (data.briefing) add("Briefing & events", "Pipeline briefing", new Date(data.briefing.at).toLocaleDateString([], { month: "short", day: "numeric" }),
      data.briefing.text, () => { closeSearchAll(); openBriefing(); });
    if (data.events) add("Briefing & events", "Upcoming events", "", data.events.text, () => {
      closeSearchAll(); $("#events").classList.add("open"); eventsToggleText(); $("#events").scrollIntoView({ block: "center" });
    });
    return out;
  }
  // a short excerpt around the first match, with every search word highlighted
  function snippet(text, terms) {
    const low = text.toLowerCase();
    const at = Math.min(...terms.map(t => low.indexOf(t)).filter(i => i >= 0), text.length);
    const start = at > 70 ? text.lastIndexOf(" ", at - 60) + 1 : 0;
    let s = text.slice(start, start + 220).replace(/\s+/g, " ");
    s = (start > 0 ? "…" : "") + s + (start + 220 < text.length ? "…" : "");
    const re = new RegExp("(" + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "ig");
    return s.split(re).map((part, i) => (i % 2 ? el("mark", { text: part }) : document.createTextNode(part)));
  }
  let saItems = [], saTimer = null;
  function runSearchAll() {
    const q = $("#sa-q").value.trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    const box = $("#sa-results");
    if (!terms.length) { $("#sa-meta").textContent = "Type a word or two. Every word must appear; any order, any case."; box.replaceChildren(); return; }
    const hits = saItems.filter(it => { const hay = (it.title + " " + it.text).toLowerCase(); return terms.every(t => hay.includes(t)); });
    const groups = new Map();
    for (const h of hits) { if (!groups.has(h.group)) groups.set(h.group, []); groups.get(h.group).push(h); }
    const LIMIT = 60;
    box.replaceChildren(...[...groups.entries()].map(([g, list]) => el("section", { class: "sa-group" },
      el("h3", { text: `${g} (${list.length})` }),
      ...list.slice(0, LIMIT).map(h => el("button", { type: "button", class: "sa-hit", onclick: h.go },
        el("div", { class: "sa-title" }, el("b", { text: h.title }), h.sub ? el("span", { class: "sa-sub", text: " · " + h.sub }) : null),
        el("div", { class: "sa-snip" }, ...snippet(h.text, terms)))),
      list.length > LIMIT ? el("p", { class: "hint", text: `${list.length - LIMIT} more; add a word to narrow it down.` }) : null)));
    $("#sa-meta").textContent = hits.length ? `${hits.length} match${hits.length === 1 ? "" : "es"}` : "No matches.";
  }
  async function openSearchAll() {
    const dlg = $("#searchall");
    if (!dlg.open) dlg.showModal();
    $("#sa-q").focus(); $("#sa-q").select();
    saItems = searchItems(); runSearchAll();
    await Promise.all([loadNapkins(), loadCampaignsForSearch()]);  // the freshest ROMs and campaigns
    saItems = searchItems(); runSearchAll();
  }
  function closeSearchAll() { if ($("#searchall").open) $("#searchall").close(); }
  // jump to an account in the list (clearing filters that would hide it)
  function showRow(row) {
    const sel = isPhone() ? ".mcard" : "tr";
    const node = document.querySelector(`${sel}[data-id="${CSS.escape(row.id)}"]`);
    if (node && node.classList.contains("hidden")) {
      $("#search").value = "";
      document.querySelectorAll("#filters select").forEach(s => { s.value = ""; });
      applyFilter();
    }
    history.replaceState(null, "", "#" + row.id);
    focusHashRow();
  }
  // open the account dialog on a tab and flash the matching heading or diary entry
  function openAt(row, tab, selector) {
    closeSearchAll();
    openNarrative(row, tab);
    const target = selector && $(selector, $("#narrative-body"));
    if (!target) return;
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: "center" });
      target.classList.add("flash-box");
      setTimeout(() => target.classList.remove("flash-box"), 2500);
    });
  }
  $("#sa-q").addEventListener("input", () => { clearTimeout(saTimer); saTimer = setTimeout(runSearchAll, 120); });
  $("#sa-q").addEventListener("keydown", (e) => {  // Enter opens the first result instead of closing the dialog
    if (e.key !== "Enter") return;
    e.preventDefault();
    const first = $("#sa-results .sa-hit");
    if (first) first.click();
  });
  $("#btn-search-all").addEventListener("click", openSearchAll);
  $("#m-search").addEventListener("click", openSearchAll);
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearchAll(); }
  });

  // ---------- briefing (written by the AI Assistant) ----------
  function briefingDue() {
    const at = data.briefing && Date.parse(data.briefing.at);
    return !at || Date.now() - at > 7 * 864e5;
  }
  // The weekly research and briefing as requests to paste into Claude (Desktop or claude.ai), for copies with no
  // scheduled routine (the Mac edition can't be reached by one). Same tools the routines use.
  const RESEARCH_REQUEST = `Run my weekly account research in Sales Workbench.
1. Call get_settings, list_research_prompts (enabled_only true) and list_accounts (full true).
2. For each Priority and Pipeline account, search the web for the last 30 days: news, USAspending awards and SAM.gov opportunities that matter for what I sell. Aim the searches at the people, divisions and competitors in each account's Profile.
3. Save each account's findings with set_latest, newest first, one line per item: "- YYYY-MM-DD · Source · what it is · why it matters · URL". Keep earlier lines that still matter. Only what you can verify, with a link.
4. Then run each enabled research prompt: get_research_prompt, follow its guide, and save with save_prompt_results.
Work through the accounts in batches, and finish with a short list of what you found and what you skipped.`;
  const BRIEFING_REQUEST = `Write my weekly pipeline briefing in Sales Workbench.
1. Read get_settings, list_accounts (full true), get_changes for the last 7 days, find_gaps, and list_research_prompts (enabled_only true).
2. Write plain text with short headed sections and "- " bullets:
   - This week: the 5 most useful things for me to do, each naming the account and why now
   - What moved in the last 7 days
   - At risk: deals that are stale, quiet or have no next step
   - New research worth acting on (from each account's Latest)
   - One section per enabled research prompt, its name as the heading, following its briefing guidance
   - Coming up: renewals, close dates and events in the next 30 days
3. Facts from the data only; say when something is unverified. Save it with save_briefing.`;
  async function copyRequest(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied. Paste it into a chat with Claude"); }
    catch (_) { prompt("Copy this into a chat with Claude:", text); }
  }
  $("#btn-ask-research").addEventListener("click", () => copyRequest(RESEARCH_REQUEST));
  $("#btn-ask-briefing").addEventListener("click", () => copyRequest(BRIEFING_REQUEST));
  function seenBriefing() { try { return localStorage.getItem("ts-briefing-seen") || ""; } catch (_) { return ""; } }
  function openBriefing() {
    const b = data.briefing;
    $("#briefing-when").textContent = b ? "Written " + new Date(b.at).toLocaleString([], { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
    if (b && briefingDue()) $("#briefing-when").textContent += " · over a week old";
    $("#briefing-text").textContent = b ? b.text : "No briefing yet. Copy the requests below into a chat with Claude to write one.";
    if (b) { try { localStorage.setItem("ts-briefing-seen", b.at); } catch (_) { /* ignore */ } }
    $("#btn-briefing").classList.remove("has-new");
    $("#briefing").showModal();
  }

  // ---------- backup / restore ----------
  function backup() {
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `sales-targets-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $("#file-restore").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const j = JSON.parse(await file.text());
      if (!Array.isArray(j.rows) || !j.settings) throw new Error("not a Sales Workbench backup");
      if (!confirm(`Replace the current list with ${j.rows.length} accounts from ${file.name}? (The server keeps a backup of the current version.)`)) return;
      j.version = data.version;
      data = j; render(); dirty = true; save();
    } catch (err) { alert("Couldn’t restore: " + err.message); }
  });

  // ---------- wire up ----------
  $("#search").addEventListener("input", applyFilter);
  $("#btn-export").addEventListener("click", () => exportPptx().catch(err => alert("Export failed: " + err.message)));
  $("#btn-present").addEventListener("click", () => present());
  $("#btn-settings").addEventListener("click", openSettings);
  $("#btn-sharing").addEventListener("click", openSharing);
  $("#btn-backup").addEventListener("click", backup);
  $("#btn-changes").addEventListener("click", openChanges);
  $("#btn-briefing").addEventListener("click", openBriefing);
  $("#m-briefing").addEventListener("click", openBriefing);
  $("#m-changes").addEventListener("click", openChanges);
  $("#m-settings").addEventListener("click", openSettings);
  // Admin and phone menus: close after picking an item, on an outside click, or on Esc
  const menus = () => document.querySelectorAll("details.menu");
  menus().forEach(m => $(".menu-items", m).addEventListener("click", (e) => { if (e.target.closest("button, label, a")) m.open = false; }));
  document.addEventListener("click", (e) => menus().forEach(m => { if (!m.contains(e.target)) m.open = false; }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") menus().forEach(m => (m.open = false)); });
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); clearTimeout(saveTimer); save(); }
  });

  (async function init() {
    try {
      [data] = await Promise.all([fetchData(), loadNapkins()]);
      synced(data);
      render();
      focusHashRow();
      setStatus("All changes saved");
      setInterval(poll, 20000);
      showSignedIn();
      showCoach();
    } catch (e) {
      setStatus("Couldn’t load data", "error");
      banner("error", "Couldn’t load the list from the Mac Mini. Check that the server is running, then reload.");
    }
  })();

  // "/#<row id>" (links from Back of the Napkin) scrolls to that account and flashes it
  function focusHashRow() {
    const id = decodeURIComponent(location.hash.slice(1));
    const sel = matchMedia("(max-width: 700px)").matches ? ".mcard" : "tr";
    const tr = id && document.querySelector(`${sel}[data-id="${CSS.escape(id)}"]`);
    if (!tr) return;
    tr.scrollIntoView({ block: "center" });
    tr.classList.add("flash");
    setTimeout(() => tr.classList.remove("flash"), 2500);
  }

  // Sales Coach button: shown when the server has the coach's address (TS_COACH_URL); opens it in a new tab.
  async function showCoach() {
    try {
      const r = await fetch("/api/config", { cache: "no-store" });
      const cfg = r.ok ? await r.json() : {};
      if (cfg.autoCommentary && !autoCom) { autoCom = true; render(); }
      const qbr = $("#qbr-box");
      if (qbr) qbr.hidden = !autoCom;
      if (cfg.peerInbox) { $("#btn-inbox").hidden = false; loadInbox().catch(() => {}); }
      const url = cfg.coachUrl || "";
      if (!/^https:\/\//.test(url || "")) return;
      for (const a of [$("#btn-coach"), $("#m-coach")]) { a.href = url; a.hidden = false; }
    } catch (_) { /* no coach */ }
  }

  // With SSO (Tanzu), show who is signed in and a sign-out link.
  async function showSignedIn() {
    try {
      const r = await fetch("/auth/me", { cache: "no-store" });
      const me = r.ok && (r.headers.get("Content-Type") || "").includes("json") ? await r.json() : null;
      // just the link: the signed-in email isn't shown on screen (it can end up in screenshots and demos)
      if (me && me.email) { $(".brand").append(el("span", { class: "who" }, el("a", { href: "/auth/logout", text: "Sign out" }))); $("#m-signout").hidden = false; }
    } catch (_) { /* no SSO here */ }
  }

  // test hook
  window.__ts = { buildSlides, exportPptx, get data() { return data; } };
})();
