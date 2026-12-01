// Research prompts: a library of prompts (often from colleagues) for specific product openings. The weekly research
// routine runs every prompt that's on; "Copy request" runs one now through a chat with the AI Assistant. Each prompt's
// findings land in the account's Latest, marked by its tag ("· K8s: ..."), and are shown here from the pipeline doc.
// Its own document (GET/PUT /api/prompts, same version check as the pipeline).
(() => {
  "use strict";

  let doc = null, data = null, currentId = null;
  let dirty = false, saving = false, saveTimer = null, build = null;
  const TAG_RE = /^[A-Za-z][A-Za-z0-9]{0,11}$/;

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
  const current = () => (doc.prompts || []).find(p => p.id === currentId) || null;
  const autosize = (t) => { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; };
  const when = (iso) => { try { return new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch (_) { return iso || ""; } };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // the tag that starts a finding's "why it matters" (same rule as line_tag in mcp_server.py)
  const hasTag = (line, tag) => new RegExp("(?:^|·\\s*)" + esc(tag) + ":").test(line);

  // ---------- server I/O ----------
  function setStatus(text, cls) { const s = $("#status"); s.textContent = text; s.className = "status" + (cls ? " " + cls : ""); }
  function banner(kind, msg, buttons = []) {
    const b = $("#banner");
    if (!kind) { b.hidden = true; b.replaceChildren(); return; }
    b.className = "banner " + kind; b.hidden = false;
    b.replaceChildren(el("span", { text: msg }), ...buttons.map(([label, fn]) => el("button", { class: "btn small", type: "button", text: label, onclick: fn })));
  }
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600); }
  function checkBuild(r) {
    const b = r.headers.get("X-App-Build");
    if (b && build && b !== build && !dirty) banner("warn", "A newer version of this page is available.", [["Reload", () => location.reload()]]);
    build = build || b;
  }
  async function getJson(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 401) { location.href = "/auth/login?next=/prompts.html"; throw new Error("signed out"); }
    if (!r.ok) throw new Error("HTTP " + r.status);
    checkBuild(r);
    return r.json();
  }
  function markDirty() { if (document.documentElement.classList.contains("viewer")) return; dirty = true; setStatus("Unsaved changes…", "dirty"); clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); renderList(); }
  async function save(force = false) {
    if (saving) { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); return; }
    if (!dirty && !force) return;
    saving = true; setStatus("Saving…", "dirty");
    const snapshot = doc.version;
    try {
      const r = await fetch("/api/prompts", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: doc, force }) });
      if (r.status === 409) {
        const j = await r.json();
        setStatus("Not saved — changed elsewhere", "error");
        banner("warn", "The prompt library changed since this page loaded (perhaps a finished run). Your latest edits aren't saved yet.", [
          ["Keep mine (overwrite)", () => { banner(null); dirty = true; saving = false; save(true); }],
          ["Load theirs (discard mine)", () => { banner(null); dirty = false; doc = j.current; render(); setStatus("Loaded latest"); }],
        ]);
        return;
      }
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (doc.version === snapshot) doc.version = j.version;
      dirty = false; banner(null); checkBuild(r);
      setStatus("Saved " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    } catch (e) {
      setStatus("Offline — not saved", "error");
      setTimeout(() => save(force), 5000);
    } finally { saving = false; }
  }
  // Pick up finished runs (new findings in the pipeline, lastRun here); never swap under unsaved edits or a focused field.
  async function poll() {
    setTimeout(poll, 20000);
    if (dirty || saving || document.hidden) return;
    const a = document.activeElement;
    if (a && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName)) return;
    try {
      const [fresh, freshData] = await Promise.all([getJson("/api/prompts"), getJson("/api/data")]);
      if (fresh.version !== doc.version || freshData.version !== data.version) {
        const ran = current() && JSON.stringify(current().lastRun || null);
        doc = fresh; data = freshData; render();
        if (current() && ran !== JSON.stringify(current().lastRun || null)) toast("New results are in");
      }
    } catch (_) { /* ignore */ }
  }

  // ---------- requests for the AI Assistant ----------
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied. Paste it into a chat with the AI Assistant"); }
    catch (_) { prompt("Copy this into a chat with the AI Assistant:", text); }
  }
  const runOne = (p) => `Run my research prompt “${p.name || p.tag}” (tag ${p.tag}) in the Sales Targets app now: call get_research_prompt with prompt "${p.tag}", follow its guide for every account in scope, and save the findings with save_prompt_results.`;
  const RUN_ALL = "Run all my enabled research prompts in the Sales Targets app now: call list_research_prompts, then for each enabled prompt call get_research_prompt, follow its guide for every account in scope, and save the findings with save_prompt_results.";

  // ---------- rendering ----------
  function render() { renderList(); renderEditor(); }
  const sections = () => (data && data.settings.sections) || [];
  const secName = (id) => (sections().find(s => s.id === id) || {}).name || id;

  function renderList() {
    const list = $("#prompt-list");
    const ps = doc.prompts || [];
    if (!ps.length) { list.replaceChildren(el("p", { class: "hint", text: "No prompts yet." })); return; }
    list.replaceChildren(...ps.map(p => {
      const run = p.lastRun;
      const meta = [p.enabled === false ? "off" : "", p.from && p.from !== "Built in" ? "from " + p.from : "",
        run ? `ran ${when(run.at)}` : "not run yet"].filter(Boolean).join(" · ");
      return el("button", { type: "button", class: "camp-card" + (p.enabled === false ? " off" : ""), "aria-current": String(p.id === currentId), onclick: () => select(p.id) },
        el("b", {}, p.tag ? el("span", { class: "tag-chip", text: p.tag }) : null, p.name || "Untitled prompt"),
        el("span", { text: meta }));
    }));
  }
  function select(id) {
    currentId = id;
    history.replaceState(null, "", id ? "#" + id : location.pathname);
    render();
  }

  function renderEditor() {
    const ed = $("#editor");
    const p = current();
    if (!p) {
      ed.replaceChildren(el("div", { class: "camp-sheet" },
        el("h2", { text: "Research prompts" }),
        el("p", { class: "hint", text: "Save the prompts colleagues share for specific product openings. The AI Assistant runs them during the weekly research, or now when you copy a request into a chat." }),
        el("button", { class: "btn primary", type: "button", text: "+ New prompt", style: "margin-top:12px", onclick: newPrompt })));
      return;
    }
    const changed = () => { p.updatedAt = new Date().toISOString(); markDirty(); };
    const input = (label, key, attrs = {}) => {
      const i = el("input", { value: p[key] ?? "", ...attrs });
      i.addEventListener("input", () => { p[key] = i.value; changed(); });
      return el("label", {}, label, i);
    };
    // the tag must stay valid and unique: findings are matched to prompts by it
    const tagWarn = el("span", { class: "p-warn" });
    const tag = el("input", { value: p.tag || "", maxlength: "12", placeholder: "e.g. TDS", "aria-label": "Tag" });
    const checkTag = () => {
      const v = tag.value.trim().replace(/:$/, "");
      const dup = (doc.prompts || []).some(q => q !== p && (q.tag || "").toLowerCase() === v.toLowerCase());
      const bad = !TAG_RE.test(v) || v.toLowerCase() === "narrative" || dup;
      tag.classList.toggle("bad", bad);
      tagWarn.textContent = !v ? "" : dup ? "Another prompt uses this tag." : bad ? "Letters and digits only, starting with a letter." : "";
      return bad ? null : v;
    };
    tag.addEventListener("input", () => { const v = checkTag(); if (v) { p.tag = v; changed(); } });
    checkTag();

    const area = (label, key, help, ph) => {
      const t = el("textarea", { placeholder: ph || "" });
      t.value = p[key] || "";
      t.addEventListener("input", () => { p[key] = t.value; autosize(t); changed(); });
      requestAnimationFrame(() => autosize(t));
      return el("label", { class: "p-text" }, label, t, help ? el("small", { text: help }) : null);
    };
    const secs = sections().map(s => {
      const c = el("input", { type: "checkbox" });
      c.checked = (p.sections || []).includes(s.id);
      c.addEventListener("change", () => {
        const on = new Set(p.sections || []);
        c.checked ? on.add(s.id) : on.delete(s.id);
        p.sections = sections().map(x => x.id).filter(id => on.has(id));
        changed();
      });
      return el("label", {}, c, s.name);
    });
    const enabled = el("input", { type: "checkbox" });
    enabled.checked = p.enabled !== false;
    enabled.addEventListener("change", () => { p.enabled = enabled.checked; changed(); });

    const run = p.lastRun;
    const runInfo = run
      ? el("span", { class: "hint", text: `Last run ${when(run.at)} by the ${run.by || "AI Assistant"}: ${(run.accounts || []).length} accounts researched, ${(run.withFindings || []).length} with findings.` })
      : el("span", { class: "hint", text: "Not run yet. Copy the request into a chat with the AI Assistant, or wait for the weekly research." });

    ed.replaceChildren(
      el("div", { class: "camp-sheet" },
        el("div", { class: "camp-sheet-actions" },
          el("button", { type: "button", class: "btn small ghost", text: "Duplicate", onclick: () => duplicate(p) }),
          el("button", { type: "button", class: "btn small ghost", text: "Delete", onclick: () => removePrompt(p) })),
        el("h2", { text: p.name || "New prompt" }),
        el("div", { class: "p-fields" },
          input("Name", "name", { placeholder: "e.g. Oracle database exits" }),
          el("label", {}, "Tag", tag, tagWarn),
          input("From", "from", { placeholder: "Who shared it" })),
        area("What to look for", "lookFor", "The signals, programs, competitors and purchases that mean an opening for this product.",
          "e.g. Agencies running Oracle Database with a migration, license audit or cost-cutting mandate…"),
        area("How to search (optional)", "howToSearch", "Specific searches, keywords, USAspending queries or sources to use.",
          "e.g. USAspending keywords [\"Oracle\",\"database license\"] over the last 365 days…"),
        area("Monday briefing section (optional)", "briefing", "What this prompt’s briefing section should list and the next step by situation.",
          "e.g. For each account (at most 5): the signal and the next step…"),
        el("div", { class: "p-opts" },
          el("label", {}, enabled, "On (included in the weekly research and briefing)"),
          el("span", { class: "hint", text: "Accounts:" }), ...secs),
        el("div", { class: "camp-gen" },
          el("button", { type: "button", class: "btn primary", text: "Copy request: run now", disabled: !p.tag || !(p.lookFor || "").trim(),
            title: "Copies a request to paste into a chat with the AI Assistant (Sales Targets connector)", onclick: () => copy(runOne(p)) }),
          runInfo)),
      findingsSheet(p));
  }

  // what this prompt found, read from each account's Latest
  function findingsSheet(p) {
    const box = el("div", { class: "camp-sheet" }, el("h2", { text: "Current findings" }));
    if (!p.tag || !data) { box.append(el("p", { class: "hint", text: "Give the prompt a tag to see its findings." })); return box; }
    const hits = data.rows.map(r => ({ r, lines: ((r.latest || {}).text || "").split("\n").map(s => s.trim()).filter(s => s && hasTag(s, p.tag)) }))
      .filter(x => x.lines.length);
    if (!hits.length) { box.append(el("p", { class: "hint", text: `No findings tagged “${p.tag}:” in any account’s Latest yet.` })); return box; }
    box.append(el("p", { class: "hint", text: `${hits.length} account${hits.length === 1 ? "" : "s"} with findings tagged “${p.tag}:”.` }),
      ...hits.map(({ r, lines }) => el("div", { class: "find-acct" },
        el("a", { class: "acct", href: "/#" + r.id, text: r.account || r.id, title: "Open in the pipeline" }),
        el("span", { class: "hint", text: "  " + secName(r.section) }),
        el("ul", {}, ...lines.map(lineEl)))));
    return box;
  }
  function lineEl(line) {
    const li = el("li");
    const m = line.replace(/^- /, "").match(/^(.*?)(https?:\/\/\S+)\s*$/);
    if (!m) { li.textContent = line.replace(/^- /, ""); return li; }
    li.append(m[1], el("a", { href: m[2], target: "_blank", rel: "noopener", text: m[2].replace(/^https?:\/\/(www\.)?/, "").slice(0, 48) + (m[2].length > 60 ? "…" : "") }));
    return li;
  }

  function newPrompt() {
    const p = { id: uid("p"), name: "", tag: "", from: "", enabled: true, sections: ["priority", "pipeline"], lookFor: "", howToSearch: "", briefing: "",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    doc.prompts.push(p);
    select(p.id); markDirty();
    setTimeout(() => { const i = $(".p-fields input"); if (i) i.focus(); }, 0);
  }
  function duplicate(p) {
    const q = Object.assign(JSON.parse(JSON.stringify(p)), { id: uid("p"), name: (p.name || "") + " (copy)", tag: "", lastRun: undefined,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    delete q.lastRun;
    doc.prompts.splice(doc.prompts.indexOf(p) + 1, 0, q);
    select(q.id); markDirty();
  }
  function removePrompt(p) {
    if (!confirm(`Delete the prompt “${p.name || "untitled"}”? Its findings already in Latest stay until the next weekly research.`)) return;
    doc.prompts.splice(doc.prompts.indexOf(p), 1);
    select(doc.prompts[0] ? doc.prompts[0].id : null); markDirty();
  }

  $("#btn-new").addEventListener("click", newPrompt);
  $("#btn-run-all").addEventListener("click", () => copy(RUN_ALL));
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); clearTimeout(saveTimer); save(); } });

  (async function init() {
    try {
      [doc, data] = await Promise.all([getJson("/api/prompts"), getJson("/api/data")]);
      doc.prompts = doc.prompts || [];
      const h = decodeURIComponent(location.hash.slice(1));
      currentId = doc.prompts.some(p => p.id === h) ? h : (doc.prompts[0] || {}).id || null;
      setStatus("All changes saved");
      render();
      setTimeout(poll, 3000);
    } catch (e) {
      setStatus("Couldn’t load prompts", "error");
      banner("error", "Couldn’t load the prompt library from the server. Check that it’s running, then reload.");
    }
  })();
})();
