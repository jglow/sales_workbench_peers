// ROM (rough order of magnitude; formerly Back of the Napkin): rough pricing proposals from a product catalog, presented or exported as one slide.
// Its own document (GET/PUT /api/napkin, same version check as the pipeline); napkins can link to a
// Sales Targets account by row id, read from /api/data (never written from here).
(() => {
  "use strict";

  let doc = null;           // {version, updatedAt, settings:{titlePrefix, subtitle, catalog:[...]}, napkins:[...]}
  let accounts = [];        // [{id, account, section}] from Sales Targets
  let currentId = null;
  let dirty = false, saving = false, saveTimer = null, retryTimer = null;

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
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  // ---------- money ----------
  // "5m", "180k", "$1,200", "87.5K" -> number; blank -> null
  function parseMoney(s) {
    const t = String(s ?? "").trim();
    if (!t) return null;
    const m = /(-?[\d,]*\.?\d+)\s*([KkMmBb])?/.exec(t);
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/,/g, ""));
    if (m[2]) n *= { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()];
    return Math.round(n * 100) / 100;
  }
  const parseQty = (s) => { const n = parseFloat(String(s ?? "").replace(/,/g, "")); return isFinite(n) ? n : 0; };
  const fmtFull = (n) => "$" + Math.round(n || 0).toLocaleString("en-US");
  // napkin style: $5M, $1.25M, $180K, $87.5K, $950
  function fmtShort(n) {
    n = Math.round(n || 0);
    const trim = (x, d) => x.toFixed(d).replace(/\.?0+$/, "");
    if (Math.abs(n) >= 1e9) return `$${trim(n / 1e9, 2)}B`;
    if (Math.abs(n) >= 1e6) return `$${trim(n / 1e6, 2)}M`;
    if (Math.abs(n) >= 1e3) return `$${trim(n / 1e3, 1)}K`;
    return `$${n}`;
  }
  const fmtPct = (n) => (Math.round((Number(n) || 0) * 100) / 100) + "%";
  const parsePct = (s) => { const n = parseFloat(String(s ?? "").replace(/[%,\s]/g, "")); return isFinite(n) ? Math.min(100, Math.max(0, n)) : 0; };
  const fmtQty = (n) => (Math.round((n || 0) * 100) / 100).toLocaleString("en-US");

  // Pipeline products (mirrors OFFERINGS in app.js). Catalog products carry `offering` (one of these keys). A napkin
  // linked to an account drives that account's ABV and product chips: the server applies the newest linked napkin
  // (by editedAt) on every save (apply_napkins in server.py, which mirrors the totals below).
  const OFFERINGS = window.TS_PRODUCTS ? window.TS_PRODUCTS.map(p => [p.key, p.short])  // /api/products.js (products.py)
    : [["spring", "TSSE"], ["ta", "TSTA"], ["ds", "TSDS"], ["vks", "VKS"], ["vdf", "VDF"], ["tp", "TP"], ["tdi", "TDI"], ["am", "AM"], ["ps", "PS"]];
  const offeringShort = (k) => (OFFERINGS.find(o => o[0] === k) || [k, k])[1];
  function napkinOfferings(n) {  // keys of the Sales Targets products on this napkin
    const keys = new Set();
    for (const l of n.lines) {
      const p = catalog().find(x => x.id === l.productId);
      const k = l.offering != null ? l.offering : p && p.offering;
      if (k) keys.add(k);
    }
    return OFFERINGS.map(o => o[0]).filter(k => keys.has(k));
  }
  // The napkin that drives an account: the one Jeff made its default (row.defaultNapkinId), else the most
  // recently edited one linked to it (same rule as apply_napkins on the server).
  const editedKey = (n) => n.editedAt || n.updatedAt || "";
  function drivingNapkin(accountId) {
    const a = accounts.find(x => x.id === accountId);
    const chosen = a && a.defaultNapkinId && doc.napkins.find(x => x.id === a.defaultNapkinId && x.accountId === accountId);
    if (chosen) return chosen;
    let best = null;
    for (const x of doc.napkins) if (x.accountId === accountId && (!best || editedKey(x) > editedKey(best))) best = x;
    return best;
  }
  const romsFor = (accountId) => doc.napkins.filter(x => x.accountId === accountId).length;
  async function makeDefault(n) {
    if (dirty || saving) { clearTimeout(saveTimer); await save(); }  // the server checks the link, so save it first
    if (dirty) return toast("Save this ROM first");
    try {
      const r = await fetch("/api/rom-default", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: n.accountId, napkinId: n.id }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
      await fetchAccounts();
      render();
      toast(`Default ROM for ${accountName(n.accountId)}`);
    } catch (e) { toast("Couldn’t set the default: " + e.message); }
  }

  // ---------- model ----------
  const catalog = () => doc.settings.catalog;
  const current = () => doc.napkins.find(n => n.id === currentId) || null;
  const billedQty = (l) => Math.max(parseQty(l.qty), parseQty(l.minQty));
  const discountPct = (l) => Math.min(100, Math.max(0, Number(l.discount) || 0));
  const computedTotal = (l) => (Number(l.price) || 0) * (1 - discountPct(l) / 100) * billedQty(l);
  const lineTotal = (l) => (l.total != null ? Number(l.total) || 0 : computedTotal(l));
  // Mandatory support charge (CONUS support, 10%): a percent of the discounted total of the lines it applies to
  // (catalog products flagged support, not services), shown as one line above the total. Lines without a stored
  // flag follow their catalog product; napkins can turn it off (includeSupport: false).
  const supportCfg = () => ({ label: (doc.settings.support || {}).label || "CONUS support", rate: Number((doc.settings.support || {}).rate ?? 10) || 0 });
  function lineSupport(l) {
    if (l.support != null) return !!l.support;
    const p = catalog().find(x => x.id === l.productId);
    return p ? p.support !== false : true;
  }
  const subtotal = (n) => n.lines.reduce((t, l) => t + lineTotal(l), 0);
  const supportAmt = (n) => (n.includeSupport === false ? 0 : n.lines.reduce((t, l) => t + (lineSupport(l) ? lineTotal(l) : 0), 0) * supportCfg().rate / 100);
  const napkinTotal = (n) => subtotal(n) + supportAmt(n);
  const accountName = (id) => (accounts.find(a => a.id === id) || {}).account || "";
  function lineFromProduct(p) {
    return { id: uid("l"), productId: p ? p.id : "", label: p ? p.name : "", sku: p ? p.sku || "" : "", description: p ? p.description || "" : "",
      qty: p ? Math.max(1, Number(p.minQty) || 0) : 1, unit: p ? p.unit || "" : "each", price: p ? Number(p.price) || 0 : 0,
      minQty: p ? Number(p.minQty) || 0 : 0, discount: 0, model: "", support: p ? p.support !== false : true, offering: p ? p.offering || "" : "", total: null };
  }
  // Site licenses: a product may carry tiers [{id, name, cores, minCores, price}]; a line then prices either per
  // unit (model "") or as one site license (model = tier id). unitQty remembers the per-unit quantity across switches.
  const tiersOf = (p) => (p && Array.isArray(p.tiers) ? p.tiers.filter(t => (t.name || "").trim()) : []);
  function suggestTier(p, cores) {
    const ts = [...tiersOf(p)].sort((a, b) => (Number(a.minCores) || 0) - (Number(b.minCores) || 0));
    return ts.filter(t => (Number(t.minCores) || 0) <= cores).pop() || ts[0] || null;
  }
  const isAutoLabel = (l, p) => !l.label || l.label === p.name || l.label.startsWith(p.name + " site license");
  function applyModel(l, p, tierId) {
    const t = tiersOf(p).find(x => x.id === tierId);
    const auto = isAutoLabel(l, p);
    if (t) {
      if (!l.model) l.unitQty = l.qty;
      Object.assign(l, { model: t.id, qty: 1, minQty: 1, unit: "site", price: Number(t.price) || 0, total: null,
        description: `Site license, ${t.name}${t.cores ? " (" + t.cores + ")" : ""}` });
      if (auto) l.label = `${p.name} site license (${t.name})`;
    } else {
      Object.assign(l, { model: "", qty: l.unitQty || Math.max(1, Number(p.minQty) || 0), minQty: Number(p.minQty) || 0, unit: p.unit || "",
        price: Number(p.price) || 0, total: null, description: p.description || "" });
      if (auto) l.label = p.name;
    }
  }
  function newNapkin(accountId) {
    const acct = accountName(accountId);
    const n = { id: uid("n"), title: acct || "", subtitle: doc.settings.subtitle || "", accountId: accountId || "",
      view: "simple", showTotal: false, includeSupport: true, footnote: "", lines: [], createdAt: today(), updatedAt: today() };
    doc.napkins.unshift(n);
    return n;
  }
  function touch(n) { n.updatedAt = today(); n.editedAt = new Date().toISOString(); }  // editedAt picks the driving napkin

  // ---------- server I/O ----------
  // A deploy changes X-App-Build; offer a reload so this tab doesn't keep running old code.
  let build = null;
  function checkBuild(r) {
    const b = r.headers.get("X-App-Build");
    if (!b) return;
    if (build && b !== build && !dirty) banner("warn", "A newer version of ROM is available.", [["Reload", () => location.reload()]]);
    build = build || b;
  }
  async function fetchDoc() {
    const r = await fetch("/api/napkin", { cache: "no-store" });
    checkBuild(r);
    if (r.status === 401) { location.href = "/auth/login?next=" + encodeURIComponent(location.pathname + location.hash); throw new Error("signed out"); }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }
  async function fetchAccounts() {
    try {
      const r = await fetch("/api/data", { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      const names = Object.fromEntries(d.settings.sections.map(s => [s.id, s.name]));
      accounts = d.rows.filter(r => (r.account || "").trim()).map(r => ({ id: r.id, account: r.account.trim(), section: names[r.section] || r.section,
        offerings: r.offerings || {}, abv: r.abv || "", defaultNapkinId: r.defaultNapkinId || "" }));
    } catch (_) { /* napkins still work without the pipeline */ }
  }
  function setStatus(text, cls) { const s = $("#status"); s.textContent = text; s.className = "status" + (cls ? " " + cls : ""); }
  function banner(kind, msg, buttons = []) {
    const b = $("#banner");
    if (!kind) { b.hidden = true; b.replaceChildren(); return; }
    b.className = "banner " + kind; b.hidden = false;
    b.replaceChildren(el("span", { text: msg }), ...buttons.map(([label, fn]) => el("button", { class: "btn small", type: "button", text: label, onclick: fn })));
  }
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 2600);
  }
  function markDirty() {
    if (document.documentElement.classList.contains("viewer")) return;  // view only: nothing to save
    dirty = true; setStatus("Unsaved changes…", "dirty");
    clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);
    renderList();
  }
  async function save(force = false) {
    if (saving) { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); return; }
    if (!dirty && !force) return;
    saving = true; setStatus("Saving…", "dirty");
    const snapshot = doc.version;
    try {
      const r = await fetch("/api/napkin", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: doc, force }) });
      if (r.status === 401) { setStatus("Not saved — signed out", "error"); banner("error", "Your sign-in expired, so your latest edits aren’t saved. Copy anything important, then sign in again.", [["Sign in", () => { dirty = false; location.href = "/auth/login?next=/napkin.html"; }]]); return; }
      if (r.status === 409) {
        const j = await r.json();
        setStatus("Not saved — changed elsewhere", "error");
        banner("warn", "ROMs were changed on another device since you loaded them. Your latest edits are not saved yet.", [
          ["Keep mine (overwrite)", () => { banner(null); dirty = true; saving = false; save(true); }],
          ["Load theirs (discard mine)", () => { banner(null); dirty = false; doc = j.current; render(); setStatus("Loaded latest"); }],
        ]);
        return;
      }
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (doc.version === snapshot) doc.version = j.version;
      dirty = false; banner(null); clearTimeout(retryTimer); checkBuild(r);
      setStatus("Saved " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    } catch (e) {
      setStatus("Offline — not saved", "error");
      banner("error", "Can’t reach the server. Your edits are kept in this tab and will save when it’s reachable again — don’t close the tab.");
      clearTimeout(retryTimer); retryTimer = setTimeout(() => save(force), 5000);
    } finally { saving = false; }
  }
  async function poll() {
    if (dirty || saving || document.hidden || $("#settings").open || !$("#present").hidden) return;
    const a = document.activeElement;
    if (a && ["INPUT", "SELECT", "TEXTAREA"].includes(a.tagName)) return;
    try {
      const [fresh] = await Promise.all([fetchDoc(), fetchAccounts()]);  // accounts too: names may change in the pipeline
      if (fresh.version !== doc.version) { doc = fresh; render(); toast("Updated with changes from another device"); }
    } catch (_) { /* ignore */ }
  }

  // ---------- rendering ----------
  function render() { renderList(); renderEditor(); }

  function renderList() {
    const list = $("#napkin-list");
    if (!doc.napkins.length) { list.replaceChildren(el("div", { class: "empty-list", text: "No ROMs yet." })); return; }
    list.replaceChildren(...doc.napkins.map(n => el("button", {
      type: "button", class: "napkin-card", "aria-current": String(n.id === currentId), onclick: () => select(n.id) },
      el("b", { text: n.title || "Untitled ROM" }),
      el("div", { class: "meta" }, el("span", { text: accountName(n.accountId) || n.updatedAt || "" },
        n.accountId && romsFor(n.accountId) > 1 && drivingNapkin(n.accountId) === n ? el("span", { class: "def-badge", text: "default" }) : ""),
        el("span", { class: "amt", text: fmtShort(napkinTotal(n)) })))));
  }

  function select(id) {
    currentId = id;
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
    render();
  }

  function renderEditor() {
    const ed = $("#editor");
    const n = current();
    if (!n) {
      ed.replaceChildren(el("div", { class: "sheet blank" },
        el("img", { src: "brand/rom-logo.svg", alt: "" }),
        el("h2", { text: doc.napkins.length ? "Pick a ROM" : "Start a ROM" }),
        el("p", { text: "Build a rough order of magnitude price in a minute, then present it or export a slide." }),
        el("button", { class: "btn primary", type: "button", text: "+ New ROM", onclick: () => { select(newNapkin().id); markDirty(); } })));
      return;
    }
    const totalAmt = el("span", { class: "amt", text: fmtShort(napkinTotal(n)) });
    const breakdown = el("div", { class: "breakdown" });
    const refreshTotals = () => {
      totalAmt.textContent = fmtShort(napkinTotal(n));
      const s = supportAmt(n), cfg = supportCfg();
      breakdown.replaceChildren(...(s ? [
        el("div", {}, el("span", { text: "Subtotal" }), el("b", { text: fmtFull(subtotal(n)) })),
        el("div", {}, el("span", { text: `${cfg.label} (${fmtPct(cfg.rate)})` }), el("b", { text: fmtFull(s) })),
        el("div", {}, el("span", { text: "Total" }), el("b", { text: fmtFull(napkinTotal(n)) }))] : []));
      refreshDrive();  // declared below; refreshTotals only runs after the editor is built
      renderList();
    };
    const changed = () => { touch(n); markDirty(); };

    const title = el("input", { value: n.title || "", placeholder: "agency", "aria-label": "ROM for" });
    title.addEventListener("input", () => { n.title = title.value; changed(); });
    const sub = el("input", { class: "subtitle-input", value: n.subtitle || "", placeholder: "Subtitle (optional)", "aria-label": "Subtitle" });
    sub.addEventListener("input", () => { n.subtitle = sub.value; changed(); });

    const acct = el("select", { "aria-label": "Pipeline account" }, el("option", { value: "", text: "— not linked —" }));
    const bySection = {};
    for (const a of accounts) (bySection[a.section] = bySection[a.section] || []).push(a);
    for (const [sec, list] of Object.entries(bySection)) acct.append(el("optgroup", { label: sec }, ...list.map(a => el("option", { value: a.id, text: a.account, selected: a.id === n.accountId }))));
    if (n.accountId && !accounts.some(a => a.id === n.accountId)) acct.append(el("option", { value: n.accountId, text: "(account not found)", selected: true }));
    const acctLink = el("a", { class: "acct-link", href: "/#" + n.accountId, text: "open in pipeline", hidden: !n.accountId });
    // Whether this napkin drives the linked account's ABV and products in the pipeline (see drivingNapkin).
    const driveNote = el("div", { class: "match-note" });
    const refreshDrive = () => {
      const name = accountName(n.accountId) || "the account";
      const drives = n.accountId && drivingNapkin(n.accountId) === n;
      driveNote.className = "match-note" + (n.accountId && !drives ? " off" : "");
      const others = n.accountId ? romsFor(n.accountId) - 1 : 0;
      driveNote.replaceChildren(!n.accountId ? ""
        : drives ? `${others ? "Default ROM: " : ""}Sets ${name}’s ABV (${fmtFull(Math.round(napkinTotal(n)))}) and products (${napkinOfferings(n).map(offeringShort).join(", ") || "none"}) in the pipeline.`
        : `${drivingNapkin(n.accountId).title || "Another ROM"} is the default for ${name} and sets its ABV and products. `,
        n.accountId && !drives ? el("button", { type: "button", class: "btn small", text: "Make default", onclick: () => makeDefault(n) }) : "");
    };
    acct.addEventListener("change", () => {
      n.accountId = acct.value;
      if (!n.title && acct.value) { n.title = accountName(acct.value); title.value = n.title; }
      delete n.applied;
      acctLink.hidden = !n.accountId; acctLink.href = "/#" + n.accountId; changed(); refreshDrive();
    });

    const seg = el("span", { class: "seg", role: "group", "aria-label": "Slide style" },
      ...[["simple", "Simple"], ["detailed", "Detailed"]].map(([k, label]) => el("button", { type: "button", "aria-pressed": String(n.view === k), text: label,
        onclick: () => { n.view = k; changed(); renderEditor(); } })));
    const showTotal = el("input", { type: "checkbox", checked: !!n.showTotal });
    showTotal.addEventListener("change", () => { n.showTotal = showTotal.checked; changed(); });
    const inclSupport = el("input", { type: "checkbox", checked: n.includeSupport !== false });
    inclSupport.addEventListener("change", () => { n.includeSupport = inclSupport.checked; changed(); renderEditor(); });

    const tbody = el("tbody");
    n.lines.forEach((l, i) => tbody.append(lineRow(n, l, i, refreshTotals, changed)));

    const addSel = el("select", { "aria-label": "Add a line" }, el("option", { value: "", text: "+ Add a line…" }),
      ...catalog().map(p => el("option", { value: p.id, text: `${p.name} — ${p.price ? fmtShort(p.price) + (p.unit ? " / " + p.unit : "") : "price TBD"}` })),
      el("option", { value: "__custom", text: "Custom line (type your own)" }));
    addSel.addEventListener("change", () => {
      if (!addSel.value) return;
      const p = catalog().find(x => x.id === addSel.value);
      n.lines.push(lineFromProduct(p));
      changed(); renderEditor();
      const rows = document.querySelectorAll(".lines tbody tr");
      const last = rows[rows.length - 1];
      if (last) $(p ? ".qty-input" : ".label-input", last).focus();
    });

    const foot = el("input", { class: "footnote-input", value: n.footnote || "", placeholder: "Slide footnote (optional), e.g. “Pricing is illustrative and not a quote.”", "aria-label": "Slide footnote" });
    foot.addEventListener("input", () => { n.footnote = foot.value; changed(); });

    refreshTotals();
    ed.replaceChildren(el("div", { class: "sheet" },
      el("div", { class: "sheet-top" },
        el("div", { class: "titles" },
          el("div", { class: "title-line" }, el("span", { class: "prefix", text: doc.settings.titlePrefix || "ROM for" }), title), sub),
        el("div", { class: "sheet-actions" },
          el("button", { type: "button", class: "btn small ghost", text: "Duplicate", onclick: () => duplicate(n) }),
          el("button", { type: "button", class: "btn small ghost danger", text: "Delete", onclick: () => remove(n) }))),
      el("div", { class: "opts" },
        el("label", {}, "Account ", acct), acctLink, driveNote,
        el("label", {}, "Slide ", seg),
        el("label", {}, showTotal, "Total row on slide"),
        el("label", { title: "Mandatory support charge on the discounted price of products (set the rate in Settings)" }, inclSupport, `${supportCfg().label} ${fmtPct(supportCfg().rate)}`)),
      el("table", { class: "lines" },
        el("colgroup", {}, ...[32, 8, 9, 12, 8, 9, 14, 8].map(w => el("col", { style: `width:${w}%` }))),
        el("thead", {}, el("tr", {}, el("th", { text: "Item" }), el("th", { class: "num", text: "Qty" }), el("th", { text: "Unit" }),
          el("th", { class: "num", text: "Unit price" }), el("th", { class: "num", text: "Min qty" }), el("th", { class: "num", text: "Discount" }),
          el("th", { class: "num", text: "Total" }), el("th"))),
        tbody),
      n.lines.length ? null : el("p", { class: "hint", style: "margin:12px 4px", text: "Nothing on this ROM yet. Add a product below." }),
      el("div", { class: "add-line" }, addSel),
      breakdown,
      el("div", { class: "grand" }, el("span", { class: "lbl", text: "Roughly" }), totalAmt),
      foot,
      el("div", { class: "updated", text: `Started ${n.createdAt || "?"} · last edited ${n.updatedAt || "?"}` })));
  }

  function lineRow(n, l, i, refreshTotals, changed) {
    const p = catalog().find(x => x.id === l.productId);
    const tr = el("tr");
    const label = el("input", { class: "label-input", value: l.label || "", placeholder: "What is it?", "aria-label": "Item" });
    label.addEventListener("input", () => { l.label = label.value; changed(); });
    const desc = el("div", { class: "desc", text: l.description || "" });
    const sku = el("input", { class: "sku-input", value: l.sku || "", placeholder: "SKU", "aria-label": "SKU" });
    sku.addEventListener("input", () => { l.sku = sku.value; changed(); });
    const source = !p ? el("div", { class: "prod-select", text: "custom line" }) : !isAutoLabel(l, p) ? el("div", { class: "prod-select", text: `from catalog: ${p.name}` }) : null;
    // per-unit vs site license, with a nudge showing what the other model would cost
    const sup = el("input", { type: "checkbox", checked: lineSupport(l) });
    sup.addEventListener("change", () => { l.support = sup.checked; refreshTotals(); changed(); });
    const supportBox = n.includeSupport === false ? null : el("label", { class: "support-box", title: "Include this line in the support charge" }, sup, `${supportCfg().label} ${fmtPct(supportCfg().rate)}`);
    let pricing = null, hint = null, updateHint = () => {};
    if (tiersOf(p).length) {
      pricing = el("select", { class: "model-select", "aria-label": "Pricing model" },
        el("option", { value: "", text: `Per ${p.unit || "unit"} (${fmtFull(p.price)}/${p.unit || "unit"}, min ${fmtQty(p.minQty)})`, selected: !l.model }),
        ...tiersOf(p).map(t => el("option", { value: t.id, text: `Site license · ${t.name}${t.cores ? " (" + t.cores + ")" : ""} · ${fmtShort(t.price)}`, selected: l.model === t.id })));
      pricing.addEventListener("change", () => { applyModel(l, p, pricing.value); changed(); renderEditor(); });
      hint = el("div", { class: "model-hint" });
      updateHint = () => {
        hint.replaceChildren();
        if (!l.model) {
          const cores = parseQty(l.qty), t = suggestTier(p, cores);
          if (t) hint.append(`Site license for ${fmtQty(cores)} ${p.unit || "unit"}s: ${t.name} · ${fmtShort(t.price)} `,
            el("button", { type: "button", class: "link-btn", text: "switch", onclick: () => { applyModel(l, p, t.id); changed(); renderEditor(); } }));
        } else if (l.unitQty) {
          const perUnit = (Number(p.price) || 0) * Math.max(parseQty(l.unitQty), Number(p.minQty) || 0);
          hint.append(`Per ${p.unit || "unit"} for ${fmtQty(parseQty(l.unitQty))}: ${fmtShort(perUnit)} `,
            el("button", { type: "button", class: "link-btn", text: "switch", onclick: () => { applyModel(l, p, ""); changed(); renderEditor(); } }));
        }
      };
    }

    const total = el("input", { "aria-label": "Total" });
    const note = el("div", { class: "override" });
    const minNote = el("div", { class: "min-note" });
    const showTotal = () => {
      total.value = fmtFull(lineTotal(l));
      note.replaceChildren(...(l.total != null ? ["custom total · ", el("button", { type: "button", class: "link-btn", text: "use qty × price",
        onclick: () => { l.total = null; showTotal(); refreshTotals(); changed(); } })] : []));
      minNote.textContent = l.total == null && parseQty(l.minQty) > parseQty(l.qty) ? `billed at min ${fmtQty(parseQty(l.minQty))}` : "";
      updateHint();
    };
    const num = (key, parse, fmt, aria, cls = "") => {
      const inp = el("input", { class: cls, value: fmt(l[key]), "aria-label": aria, inputmode: "decimal" });
      inp.addEventListener("input", () => { l[key] = parse(inp.value) ?? 0; showTotal(); refreshTotals(); changed(); });
      inp.addEventListener("change", () => { inp.value = fmt(l[key]); });
      return inp;
    };
    const unit = el("input", { value: l.unit || "", list: "units", "aria-label": "Unit" });
    unit.addEventListener("input", () => { l.unit = unit.value; changed(); });
    total.addEventListener("input", () => {
      const v = parseMoney(total.value);
      l.total = v; note.textContent = v == null ? "" : "custom total"; refreshTotals(); changed();
    });
    total.addEventListener("change", showTotal);
    showTotal();

    const move = (d) => { const j = i + d; if (j < 0 || j >= n.lines.length) return; [n.lines[i], n.lines[j]] = [n.lines[j], n.lines[i]]; changed(); renderEditor(); };
    tr.append(
      el("td", { class: "item-cell" }, label, sku, pricing, hint, desc, source, supportBox),
      el("td", { class: "num", "data-label": "Qty" }, num("qty", parseQty, fmtQty, "Quantity", "qty-input"), minNote),
      el("td", { class: "unit-cell", "data-label": "Unit" }, unit),
      el("td", { class: "num", "data-label": "Unit price" }, num("price", parseMoney, fmtFull, "Unit price")),
      el("td", { class: "num", "data-label": "Min qty" }, num("minQty", parseQty, fmtQty, "Minimum quantity")),
      el("td", { class: "num", "data-label": "Discount" }, num("discount", parsePct, fmtPct, "Discount percent")),
      el("td", { class: "num total-cell", "data-label": "Total" }, total, note),
      el("td", { class: "btn-cell" }, el("div", { class: "row-btns" },
        el("button", { type: "button", class: "icon-btn", title: "Move up", text: "↑", onclick: () => move(-1) }),
        el("button", { type: "button", class: "icon-btn", title: "Move down", text: "↓", onclick: () => move(1) }),
        el("button", { type: "button", class: "icon-btn del", title: "Remove line", text: "✕", onclick: () => { n.lines.splice(i, 1); changed(); renderEditor(); } }))));
    return tr;
  }

  function duplicate(n) {
    const copy = JSON.parse(JSON.stringify(n));
    copy.id = uid("n"); copy.title = (n.title || "Untitled") + " (copy)"; copy.createdAt = copy.updatedAt = today();
    copy.lines.forEach(l => (l.id = uid("l")));
    doc.napkins.splice(doc.napkins.indexOf(n), 0, copy);
    select(copy.id); markDirty(); toast("Duplicated");
  }
  function remove(n) {
    if (!confirm(`Delete the ROM for ${n.title || "this account"}?`)) return;
    doc.napkins.splice(doc.napkins.indexOf(n), 1);
    currentId = doc.napkins[0] ? doc.napkins[0].id : null;
    history.replaceState(null, "", currentId ? "#" + currentId : location.pathname);
    render(); markDirty();
  }

  // ---------- slide ----------
  function slideModel(n) {
    const title = `${doc.settings.titlePrefix || "ROM for"} ${n.title || ""}`.trim();
    const lines = n.lines.filter(l => (l.label || "").trim() || lineTotal(l));
    const grand = napkinTotal(n), sup = supportAmt(n), cfg = supportCfg();
    const supLabel = `${cfg.label} (${fmtPct(cfg.rate)})`;
    // tail rows: the support charge is always shown when it applies; Subtotal/Total only with "Total row on slide"
    const tail = [
      ...(sup && n.showTotal ? [["Subtotal", subtotal(n), false]] : []),
      ...(sup ? [[supLabel, sup, false]] : []),
      ...(n.showTotal ? [["Total", grand, true]] : []),
    ];
    if (n.view === "detailed") {
      // SKU and Discount columns appear only when some line has one
      const cols = [
        { head: "Item", w: 3.3, val: l => ({ text: l.label || "", desc: l.description || "" }) },
        lines.some(l => (l.sku || "").trim()) && { head: "SKU", w: 2.1, val: l => l.sku || "" },
        { head: "Qty", w: .9, num: true, val: l => fmtQty(billedQty(l)) },
        { head: "Unit", w: 1, val: l => l.unit || "" },
        { head: "Unit price", w: 1.4, num: true, val: l => fmtFull(l.price) },
        lines.some(l => discountPct(l) > 0) && { head: "Discount", w: 1.25, num: true, val: l => (discountPct(l) ? fmtPct(discountPct(l)) : "—") },
        { head: "Total", w: 1.3, num: true, val: l => fmtShort(lineTotal(l)) },
      ].filter(Boolean);
      const sum = cols.reduce((t, c) => t + c.w, 0);
      const rows = lines.map(l => cols.map(c => c.val(l)));
      const bold = [];
      for (const [text, amt, b] of tail) {
        if (b) bold.push(rows.length);
        rows.push(cols.map((c, j) => (j === 0 ? { text } : j === cols.length - 1 ? fmtShort(amt) : "")));
      }
      return { title, subtitle: n.subtitle || "", footnote: n.footnote || "", head: cols.map(c => c.head), rows, bold,
        widths: cols.map(c => c.w / sum), numCols: cols.map((c, j) => (c.num ? j : -1)).filter(j => j >= 0) };
    }
    const rows = lines.map(l => [{ text: l.label || "" }, fmtShort(lineTotal(l))]);
    const bold = [];
    for (const [text, amt, b] of tail) { if (b) bold.push(rows.length); rows.push([{ text }, fmtShort(amt)]); }
    return { title, subtitle: n.subtitle || "", footnote: n.footnote || "", head: null, rows, bold, widths: [.62, .38], numCols: [] };
  }

  function slideNode(m) {
    const cell = (tag, v, j) => {
      const c = el(tag, { class: m.numCols.includes(j) ? "num" : null });
      if (typeof v === "object") { c.append(v.text); if (v.desc) c.append(el("span", { class: "d", text: v.desc })); }
      else c.textContent = v;
      return c;
    };
    const t = el("table", {},
      el("colgroup", {}, ...m.widths.map(w => el("col", { style: `width:${w * 100}%` }))),
      m.head ? el("tr", {}, ...m.head.map((h, j) => cell("th", h, j))) : null,
      ...m.rows.map((r, i) => el("tr", { class: m.bold.includes(i) ? "total" : null }, ...r.map((v, j) => cell("td", v, j)))));
    return el("div", { class: "slide" + (m.head ? " detailed" : "") }, el("h1", { text: m.title }), m.subtitle ? el("p", { class: "sub", text: m.subtitle }) : null, t,
      m.footnote ? el("div", { class: "foot", text: m.footnote }) : null);
  }

  function present() {
    const n = current();
    if (!n) return toast("Pick a ROM first");
    const stage = $("#stage");
    const node = slideNode(slideModel(n));
    const show = () => {
      const scale = Math.min(window.innerWidth / 1920, (window.innerHeight - 30) / 1080);
      node.style.transform = `scale(${scale})`;
      stage.style.width = 1920 * scale + "px"; stage.style.height = 1080 * scale + "px";
      stage.replaceChildren(node);
      const table = $("table", node), limit = 1080 - (m_foot(node) ? 120 : 60);
      for (let px = 38; px > 16 && table.offsetTop + table.offsetHeight > limit; px--) table.style.fontSize = px - 1 + "px";
      if (table.offsetTop + table.offsetHeight > limit) table.style.marginTop = "40px";
    };
    const m_foot = (nd) => $(".foot", nd);
    $("#present").hidden = false;
    document.documentElement.requestFullscreen?.().catch(() => {});
    show();
    present.onresize = show;
  }
  function closePresent() {
    $("#present").hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  window.addEventListener("resize", () => { if (!$("#present").hidden && present.onresize) present.onresize(); });
  $("#present").addEventListener("click", closePresent);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#present").hidden) closePresent();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); clearTimeout(saveTimer); save(); }
  });

  async function exportPptx() {
    const n = current();
    if (!n) return toast("Pick a ROM first");
    if (typeof PptxGenJS === "undefined") { alert("PowerPoint library failed to load."); return; }
    const m = slideModel(n);
    const pptx = new PptxGenJS();
    pptx.layout = "LAYOUT_WIDE";  // 13.33 x 7.5 in
    pptx.title = m.title;
    const s = pptx.addSlide();
    s.background = { color: "FFFFFF" };
    s.addText(m.title, { x: 0.45, y: 0.3, w: 12.4, h: 0.8, fontFace: "Arial", fontSize: 32, color: "00669A" });
    if (m.subtitle) s.addText(m.subtitle, { x: 0.45, y: 1.1, w: 12.4, h: 0.55, fontFace: "Arial", fontSize: 20, color: "1A1A1A" });
    const count = m.rows.length + (m.head ? 1 : 0);
    const fs = count <= 6 ? 18 : count <= 9 ? 15 : count <= 13 ? 12 : 10;
    const W = m.head ? 12.4 : 10, X = (13.33 - W) / 2, border = { type: "solid", pt: 1, color: "A6A6A6" };
    const cell = (v, j, opts = {}) => {
      const align = m.numCols.includes(j) ? "right" : "left";
      if (typeof v === "object") {
        const text = v.desc ? [{ text: v.text, options: { breakLine: true } }, { text: v.desc, options: { fontSize: Math.max(8, fs - 5), color: "5A6470" } }] : v.text;
        return { text, options: { align, ...opts } };
      }
      return { text: v, options: { align, ...opts } };
    };
    const rows = [];
    if (m.head) rows.push(m.head.map((h, j) => cell(h, j, { bold: true, fill: { color: "F2F2F2" } })));
    m.rows.forEach((r, i) => rows.push(r.map((v, j) => cell(v, j, m.bold.includes(i) ? { bold: true } : {}))));
    s.addTable(rows, { x: X, y: m.subtitle ? 2.1 : 1.6, w: W, colW: m.widths.map(w => +(w * W).toFixed(3)), fontFace: "Arial", fontSize: fs,
      color: "1A1A1A", border, valign: "middle", margin: 0.1, autoPage: false });
    if (m.footnote) s.addText(m.footnote, { x: 0.45, y: 6.9, w: 12.4, h: 0.4, fontFace: "Arial", fontSize: 11, color: "5A6470" });
    const safe = (n.title || "ROM").replace(/[^\w-]+/g, "_").replace(/^_|_$/g, "") || "ROM";
    await pptx.writeFile({ fileName: `ROM_${safe}_${today()}.pptx` });
    toast("Exported");
  }

  // ---------- settings ----------
  let working = null;
  function openSettings() {
    working = JSON.parse(JSON.stringify(doc.settings));
    $("#set-prefix").value = working.titlePrefix || "";
    $("#set-subtitle").value = working.subtitle || "";
    working.support = working.support || { label: "CONUS support", rate: 10 };
    $("#set-support-label").value = working.support.label || "";
    $("#set-support-rate").value = fmtPct(working.support.rate ?? 10);
    renderCatalog();
    $("#settings").returnValue = "";
    $("#settings").showModal();
  }
  const openTiers = new Set();
  const STANDARD_SIZES = [["Small", "< 5K cores", 0], ["Medium", "5K–10K cores", 5000], ["Large", "10K–50K cores", 10000], ["X-Large", "50K+ cores", 50000]];
  function tiersPanel(p) {
    p.tiers = p.tiers || [];
    const field = (t, key, attrs, parse = (v) => v, fmt = (v) => v ?? "") => {
      const x = el("input", { value: fmt(t[key]), ...attrs });
      x.addEventListener("input", () => (t[key] = parse(x.value)));
      x.addEventListener("change", () => (x.value = fmt(t[key])));
      return x;
    };
    return el("div", { class: "tiers" },
      el("div", { class: "tier-head" }, el("span", { text: "Site license size" }), el("span", { text: "Covers" }), el("span", { text: "From (cores)" }), el("span", { text: "Price" }), el("span")),
      ...p.tiers.map((t, k) => el("div", { class: "tier-row" },
        field(t, "name", { placeholder: "Small", "aria-label": "Size" }),
        field(t, "cores", { placeholder: "< 5K cores", "aria-label": "Covers" }),
        field(t, "minCores", { class: "num", inputmode: "numeric", "aria-label": "From cores" }, parseQty, fmtQty),
        field(t, "price", { class: "num", inputmode: "decimal", "aria-label": "Site license price" }, (v) => parseMoney(v) ?? 0, fmtFull),
        el("button", { type: "button", class: "icon-btn del", title: "Remove size", text: "✕", onclick: () => { p.tiers.splice(k, 1); renderCatalog(); } }))),
      el("div", { class: "tier-actions" },
        el("button", { type: "button", class: "btn small", text: "+ Size", onclick: () => { p.tiers.push({ id: uid("t"), name: "", cores: "", minCores: 0, price: 0 }); renderCatalog(); } }),
        p.tiers.length ? null : el("button", { type: "button", class: "btn small ghost", text: "Add Small / Medium / Large / X-Large", onclick: () => {
          p.tiers = STANDARD_SIZES.map(([name, cores, minCores]) => ({ id: uid("t"), name, cores, minCores, price: 0 })); renderCatalog(); } })),
      el("p", { class: "hint", text: "“From (cores)” lets a ROM suggest the right size from the core count." }));
  }
  function renderCatalog() {
    const box = $("#set-catalog");
    box.replaceChildren(...working.catalog.flatMap((p, i) => {
      const inp = (key, attrs = {}, parse = (v) => v, fmt = (v) => v ?? "") => {
        const x = el("input", { value: fmt(p[key]), ...attrs });
        x.addEventListener("input", () => (p[key] = parse(x.value)));
        x.addEventListener("change", () => (x.value = fmt(p[key])));
        return x;
      };
      const move = (d) => { const j = i + d; if (j < 0 || j >= working.catalog.length) return; [working.catalog[i], working.catalog[j]] = [working.catalog[j], working.catalog[i]]; renderCatalog(); };
      return [el("div", { class: "cat-row" },
        inp("name", { placeholder: "Product name", "aria-label": "Product name" }),
        inp("sku", { placeholder: "SKU", "aria-label": "SKU" }),
        (() => { const s = el("select", { "aria-label": "Pipeline product", title: "Which pipeline product chip this counts as" },
            el("option", { value: "", text: "—" }), ...OFFERINGS.map(([k, short]) => el("option", { value: k, text: short, selected: p.offering === k })));
          s.addEventListener("change", () => (p.offering = s.value)); return s; })(),
        inp("description", { placeholder: "Short description", "aria-label": "Description" }),
        inp("unit", { list: "units", placeholder: "unit", "aria-label": "Unit" }),
        inp("price", { class: "num", "aria-label": "Unit price", inputmode: "decimal" }, (v) => parseMoney(v) ?? 0, fmtFull),
        inp("minQty", { class: "num", "aria-label": "Minimum quantity", inputmode: "decimal" }, parseQty, fmtQty),
        (() => { const c = el("input", { type: "checkbox", checked: p.support !== false, "aria-label": "Support charge applies", title: "Support charge applies (off for services)" });
          c.addEventListener("change", () => (p.support = c.checked)); return el("label", { class: "sup-cell" }, c); })(),
        el("div", { class: "row-btns" },
          el("button", { type: "button", class: "icon-btn" + (tiersOf(p).length ? " on" : ""), title: "Site license sizes", text: "Site",
            onclick: () => { openTiers.has(p.id) ? openTiers.delete(p.id) : openTiers.add(p.id); renderCatalog(); } }),
          el("button", { type: "button", class: "icon-btn", title: "Move up", text: "↑", onclick: () => move(-1) }),
          el("button", { type: "button", class: "icon-btn", title: "Move down", text: "↓", onclick: () => move(1) }),
          el("button", { type: "button", class: "icon-btn del", title: "Remove product", text: "✕", onclick: () => { working.catalog.splice(i, 1); renderCatalog(); } })),
      ), ...(openTiers.has(p.id) ? [tiersPanel(p)] : [])];
    }));
  }
  $("#btn-add-product").addEventListener("click", () => {
    working.catalog.push({ id: uid("p"), name: "", sku: "", description: "", unit: "each", price: 0, minQty: 1, support: true });
    renderCatalog();
    const rows = document.querySelectorAll("#set-catalog .cat-row");
    $("input", rows[rows.length - 1]).focus();
  });
  $("#settings").addEventListener("close", () => {
    if ($("#settings").returnValue !== "save" || !working) return;
    working.titlePrefix = $("#set-prefix").value.trim();
    working.subtitle = $("#set-subtitle").value.trim();
    working.support = { label: $("#set-support-label").value.trim() || "CONUS support", rate: parsePct($("#set-support-rate").value) };
    working.catalog = working.catalog.filter(p => (p.name || "").trim()).map(p => ({ ...p, tiers: (p.tiers || []).filter(t => (t.name || "").trim()).map(t => ({ ...t, name: t.name.trim(), cores: (t.cores || "").trim() })), name: p.name.trim(), sku: (p.sku || "").trim(), description: (p.description || "").trim(), unit: (p.unit || "").trim() }));
    doc.settings = working; working = null;
    render(); markDirty(); toast("Settings saved");
  });

  // ---------- wire up ----------
  $("#btn-new").addEventListener("click", () => { select(newNapkin().id); markDirty(); });
  $("#btn-settings").addEventListener("click", openSettings);
  $("#btn-present").addEventListener("click", present);
  $("#btn-export").addEventListener("click", () => exportPptx().catch(err => alert("Export failed: " + err.message)));
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  // #<napkin id> opens that napkin; #new=<account id> starts one for a Sales Targets account
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith("new=")) {
      const acct = h.slice(4);
      const existing = doc.napkins.find(n => n.accountId === acct);
      const n = newNapkin(acct);
      select(n.id); markDirty();
      if (existing) toast(`Started another ROM for ${accountName(acct)}`);
      return;
    }
    if (h && doc.napkins.some(n => n.id === h)) return select(h);
    currentId = doc.napkins[0] ? doc.napkins[0].id : null;
    render();
  }

  // A peer's copy: prices synced from the upstream Workbench (peers.py) that the peer had also edited. Offer to take
  // theirs or keep these; either way the list clears, and the next sync only flags fields that change again.
  async function catalogConflicts() {
    const list = (doc.settings.catalogConflicts || []);
    if (!list.length) return;
    const c = await (window.tsConfig || Promise.resolve({}));
    const who = c.upstreamName || "Upstream";
    const val = (x) => typeof x === "number" ? fmtShort(x) : (x && typeof x === "object" ? "changed" : String(x ?? "—"));
    const names = list.slice(0, 4).map(x => `${x.name} ${x.field} (yours ${val(x.yours)}, ${who}'s ${val(x.jeffs)})`).join("; ");
    const done = (take) => {
      if (take) for (const x of list) { const p = catalog().find(q => q.id === x.id); if (p) p[x.field] = x.jeffs; }
      doc.settings.catalogConflicts = [];
      banner(null); markDirty(); toast(take ? `Using ${who}'s values` : "Kept yours");
    };
    banner("warn", `${who} updated ${list.length} catalog value${list.length > 1 ? "s" : ""} you had changed: ${names}${list.length > 4 ? "…" : ""}.`,
      [[`Use ${who}'s`, () => done(true)], ["Keep mine", () => done(false)]]);
  }

  (async function init() {
    try {
      [doc] = await Promise.all([fetchDoc(), fetchAccounts()]);
      setStatus("All changes saved");
      route();
      catalogConflicts();
      window.addEventListener("hashchange", route);  // select() uses replaceState, so this only fires for followed links
      setInterval(poll, 20000);
    } catch (e) {
      setStatus("Couldn’t load ROMs", "error");
      banner("error", "Couldn’t load ROMs from the server. Check that it’s running, then reload.");
    }
  })();

  window.__napkin = { get doc() { return doc; }, slideModel, exportPptx };
})();
