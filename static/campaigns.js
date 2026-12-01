// Campaigns: describe a campaign, let the AI Assistant pick targets from the pipeline and draft emails.
// Its own document (GET/PUT /api/campaigns, same version check as the pipeline). Generate runs on the server in the
// background (POST /api/campaigns/<id>/generate -> 202); this page polls until the campaign's gen status changes.
(() => {
  "use strict";

  let doc = null, currentId = null;
  let dirty = false, saving = false, saveTimer = null, build = null;
  const STATUSES = ["Not contacted", "Invited", "Registered", "Attended", "Follow-up", "Not a fit"];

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
  const current = () => (doc.campaigns || []).find(c => c.id === currentId) || null;
  // Agencies come with GET /api/campaigns (not stored): the scope picker and each target's agency for grouping.
  const agencyList = () => [...(doc.agencyList || [])].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const agencyOfTarget = (t) => agencyList().find(a => a.id === (doc.accountAgency || {})[t.accountId]) || null;
  let targetOrder = "rank";
  try { targetOrder = localStorage.getItem("camp-order") === "agency" ? "agency" : "rank"; } catch (_) { /* storage blocked */ }
  const autosize = (t) => { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; };
  const when = (iso) => { try { return new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch (_) { return iso || ""; } };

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
    if (b && build && b !== build && !dirty) banner("warn", "A newer version of Campaigns is available.", [["Reload", () => location.reload()]]);
    build = build || b;
  }
  async function fetchDoc() {
    const r = await fetch("/api/campaigns", { cache: "no-store" });
    if (r.status === 401) { location.href = "/auth/login?next=/campaigns.html"; throw new Error("signed out"); }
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
      const r = await fetch("/api/campaigns", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: doc, force }) });
      if (r.status === 409) {
        const j = await r.json();
        setStatus("Not saved — changed elsewhere", "error");
        banner("warn", "Campaigns changed since this page loaded (perhaps a finished generation). Your latest edits aren't saved yet.", [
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
  // Poll fast while something is generating, slowly otherwise; never swap the doc under unsaved edits or a focused field.
  async function poll() {
    const running = (doc.campaigns || []).some(c => (c.gen || {}).status === "running");
    setTimeout(poll, running ? 3000 : 20000);
    if (dirty || saving || document.hidden) return;
    const a = document.activeElement;
    if (!running && a && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName)) return;
    try {
      const fresh = await fetchDoc();
      if (fresh.version !== doc.version) {
        const was = current() && (current().gen || {}).status;
        doc = fresh; render();
        const now = current() && (current().gen || {}).status;
        if (was === "running" && now === "done") toast("Targets are ready");
      }
    } catch (_) { /* ignore */ }
  }

  // ---------- rendering ----------
  function render() { renderSettings(); renderList(); renderEditor(); }

  function renderSettings() {
    const s = doc.settings || (doc.settings = {});
    const sig = $("#set-signature"), max = $("#set-max");
    if (document.activeElement !== sig) sig.value = s.signature || "";
    if (document.activeElement !== max) max.value = s.maxTargets || 15;
  }
  $("#set-signature").addEventListener("input", (e) => { doc.settings.signature = e.target.value; markDirty(); });
  $("#set-max").addEventListener("input", (e) => { doc.settings.maxTargets = Math.max(1, Math.min(40, parseInt(e.target.value, 10) || 15)); markDirty(); });

  function renderList() {
    const list = $("#camp-list");
    const cs = doc.campaigns || [];
    if (!cs.length) { list.replaceChildren(el("p", { class: "hint", text: "No campaigns yet." })); return; }
    list.replaceChildren(...cs.map(c => el("button", { type: "button", class: "camp-card", "aria-current": String(c.id === currentId), onclick: () => select(c.id) },
      el("b", { text: c.name || "Untitled campaign" }),
      el("span", { text: [c.date, (c.targets || []).length ? `${c.targets.length} targets` : "", (c.gen || {}).status === "running" ? "generating…" : ""].filter(Boolean).join(" · ") || "draft" }))));
  }
  function select(id) {
    currentId = id;
    history.replaceState(null, "", id ? "#" + id : location.pathname);
    render();
  }

  function renderEditor() {
    const ed = $("#editor");
    const c = current();
    if (!c) {
      ed.replaceChildren(el("div", { class: "camp-sheet" },
        el("h2", { text: "Campaigns" }),
        el("p", { class: "hint", text: "Describe an event or promotion, and the AI Assistant ranks the accounts it fits best across Priority, Pipeline and Nurture, with a draft email for each." }),
        el("button", { class: "btn primary", type: "button", text: "+ New campaign", style: "margin-top:12px", onclick: newCampaign })));
      return;
    }
    const changed = () => markDirty();
    const field = (label, key, attrs = {}) => {
      const i = el("input", { value: c[key] ?? "", ...attrs });
      i.addEventListener("input", () => { c[key] = attrs.type === "number" ? (parseInt(i.value, 10) || "") : i.value; changed(); });
      return el("label", {}, label, i);
    };
    const desc = el("textarea", { placeholder: "e.g. We have an upcoming Explore on Tour in DC this December where we're covering private AI and TrueSource. Agencies running VCF or with AI initiatives are the best fit." });
    desc.value = c.description || "";
    desc.addEventListener("input", () => { c.description = desc.value; autosize(desc); changed(); });
    requestAnimationFrame(() => autosize(desc));

    c.links = c.links || [];
    const linkTitle = el("input", { placeholder: "Link title (e.g. Registration)" });
    const linkUrl = el("input", { placeholder: "https://…" });
    const addLink = () => {
      let u = linkUrl.value.trim();
      if (!u) return linkUrl.focus();
      if (!/^https?:\/\//i.test(u)) u = "https://" + u;
      c.links.push({ title: linkTitle.value.trim() || u, url: u }); changed(); renderEditor();
    };
    linkUrl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } });

    const gen = c.gen || {};
    const running = gen.status === "running";
    // Without an API key on the server, targets come from the AI Assistant through the connector (get_campaign /
    // save_campaign_targets): the button copies a request to paste into a chat, and the page picks up the result.
    const ask = `${(c.targets || []).length ? "Regenerate" : "Generate"} targets for my “${c.name || "untitled"}” campaign in Sales Targets.`;
    const genBtn = doc.aiAvailable
      ? el("button", { type: "button", class: "btn primary", disabled: running,
          text: (c.targets || []).length ? "Regenerate targets" : "Generate targets", onclick: () => generate(c) })
      : el("button", { type: "button", class: "btn primary",
          title: "Copies a request to paste into a chat with the AI Assistant (Sales Targets connector)",
          text: (c.targets || []).length ? "Copy regenerate request" : "Copy request for the AI Assistant",
          onclick: async () => {
            try { await navigator.clipboard.writeText(ask); toast("Copied. Paste it into a chat with the AI Assistant"); }
            catch (_) { prompt("Copy this into a chat with the AI Assistant:", ask); }
          } });
    const genInfo = running ? el("span", { class: "hint" }, el("span", { class: "spinner" }), ` Working through your accounts… (started ${when(gen.startedAt)}; usually 1–3 minutes)`)
      : gen.status === "error" ? el("span", { class: "err", text: gen.error || "Generation failed." })
      : gen.status === "done" ? el("span", { class: "hint", text: `Generated ${when(gen.at)}${gen.by ? " by the " + gen.by : ""} from ${gen.accounts} accounts${gen.cost != null ? ` · about $${Number(gen.cost).toFixed(2)}` : ""}` })
      : !doc.aiAvailable ? el("span", { class: "hint", text: "Paste the request into a chat with the AI Assistant (Sales Targets connector). The targets appear here when it saves them." })
      : el("span", { class: "hint", text: "Uses your accounts' products, checklist, profile, diary and research." });

    ed.replaceChildren(
      el("div", { class: "camp-sheet" },
        el("div", { class: "camp-sheet-actions" },
          el("button", { type: "button", class: "btn small ghost", text: "Delete", onclick: () => removeCampaign(c) })),
        el("h2", { text: c.name || "New campaign" }),
        el("div", { class: "camp-fields" },
          field("Name", "name", { placeholder: "Explore on Tour DC" }),
          field("When", "date", { placeholder: "December 9, 2026" }),
          field("Where", "location", { placeholder: "Washington, DC" }),
          field("Targets", "maxTargets", { type: "number", min: "1", max: "40", placeholder: String(doc.settings.maxTargets || 15) })),
        el("label", { class: "camp-desc" }, "What's the campaign, and who should it reach?", desc),
        scopeBox(c),
        el("div", { class: "camp-links" }, el("b", { text: "Campaign links" }),
          c.links.length ? el("ul", {}, ...c.links.map((l, i) => el("li", {}, el("a", { href: l.url, target: "_blank", rel: "noopener", text: l.title }), " ",
            el("button", { type: "button", class: "link-btn", text: "remove", onclick: () => { c.links.splice(i, 1); changed(); renderEditor(); } })))) : null,
          el("div", { class: "camp-link-add" }, linkTitle, linkUrl, el("button", { type: "button", class: "btn small", text: "Add link", onclick: addLink }))),
        el("div", { class: "camp-gen" }, genBtn, genInfo)),
      ...((c.targets || []).length ? [el("div", { class: "camp-sheet" },
        el("div", { class: "targets-head" }, el("h2", { text: `Targets (${c.targets.length})` }),
          el("div", { class: "seg", role: "tablist", "aria-label": "Order targets by" },
            ...[["rank", "Best first"], ["agency", "By agency"]].map(([k, label]) => el("button", { type: "button", role: "tab", "aria-selected": String(targetOrder === k), text: label,
              onclick: () => { targetOrder = k; try { localStorage.setItem("camp-order", k); } catch (_) { /* ignore */ } renderEditor(); } })))),
        c.summary ? el("p", { class: "camp-summary", text: c.summary }) : null,
        ...targetList(c))] : []));
  }

  // Limit a campaign to some agencies ("all of Commerce"); none picked = every account.
  function scopeBox(c) {
    const list = agencyList();
    if (!list.length) return null;
    const picked = new Set(c.agencies || []);
    const note = picked.size ? `Only accounts under ${list.filter(a => picked.has(a.id)).map(a => a.short || a.name).join(", ")}.` : "Every account. Pick agencies to limit the campaign to them.";
    return el("div", { class: "camp-scope" }, el("b", { text: "Agencies" }), el("span", { class: "hint", text: " " + note }),
      el("div", { class: "scope-chips" }, ...list.map(a => el("button", { type: "button", class: "scope-chip", "aria-pressed": String(picked.has(a.id)),
        title: a.name, text: a.short || a.name, onclick: () => {
          if (picked.has(a.id)) picked.delete(a.id); else picked.add(a.id);
          if (picked.size) c.agencies = [...picked]; else delete c.agencies;
          markDirty(); renderEditor();
        } }))));
  }
  // Targets best first, or grouped under their agency (rank kept), agencies in order of their best target.
  function targetList(c) {
    const items = c.targets.map((t, i) => targetEl(c, t, i));
    if (targetOrder !== "agency") return items;
    const groups = new Map();
    c.targets.forEach((t, i) => {
      const a = agencyOfTarget(t), k = a ? a.id : "";
      if (!groups.has(k)) groups.set(k, { name: a ? a.name : "No agency", items: [] });
      groups.get(k).items.push(items[i]);
    });
    return [...groups.values()].flatMap(g => [el("h3", { class: "target-group", text: `${g.name} (${g.items.length})` }), ...g.items]);
  }

  function targetEl(c, t, i) {
    const status = el("select", { "aria-label": "Status" }, ...STATUSES.map(s => el("option", { value: s, text: s, selected: (t.status || "Not contacted") === s })));
    const box = el("div", { class: "target" + (["Attended", "Not a fit"].includes(t.status) ? " done" : "") });
    status.addEventListener("change", () => { t.status = status.value; box.classList.toggle("done", ["Attended", "Not a fit"].includes(t.status)); markDirty(); });
    const subject = el("input", { value: t.subject || "", "aria-label": "Email subject" });
    const body = el("textarea", { "aria-label": "Email body" });
    body.value = t.body || "";
    subject.addEventListener("input", () => { t.subject = subject.value; markDirty(); });
    body.addEventListener("input", () => { t.body = body.value; autosize(body); markDirty(); });
    requestAnimationFrame(() => autosize(body));
    const copy = async () => {
      try { await navigator.clipboard.writeText(`Subject: ${t.subject}\n\n${t.body}`); toast("Email copied"); }
      catch (_) { body.select(); document.execCommand("copy"); toast("Email copied"); }
    };
    const mailto = `mailto:?subject=${encodeURIComponent(t.subject || "")}&body=${encodeURIComponent(t.body || "")}`;
    box.append(
      el("div", { class: "target-head" },
        el("span", { class: "rank", text: `${i + 1}.` }),
        el("a", { class: "acct", href: "/#" + t.accountId, text: t.account || t.accountId, title: "Open in the pipeline" }),
        el("span", { class: "badge", text: t.section || "" }),
        agencyOfTarget(t) ? el("span", { class: "badge", title: agencyOfTarget(t).name, text: agencyOfTarget(t).short || agencyOfTarget(t).name }) : null,
        el("span", { class: "badge fit-" + (t.fit || "").split(" ")[0], text: t.fit || "" }),
        status),
      el("ul", { class: "why" }, ...(t.why || []).map(w => el("li", { text: w }))),
      t.invite ? el("div", { class: "invite" }, el("b", { text: "Invite: " }), t.invite) : null,
      el("div", { class: "email" }, subject, body,
        el("div", { class: "email-actions" },
          el("button", { type: "button", class: "btn small", text: "Copy email", onclick: copy }),
          el("a", { href: mailto, text: "Open in email app" }),
          ...(t.links || []).map(l => el("a", { href: l.url, target: "_blank", rel: "noopener", text: "🔗 " + (l.title || l.url) })))));
    return box;
  }

  // ---------- actions ----------
  function newCampaign() {
    const c = { id: uid("c"), name: "", date: "", location: "", description: "", links: [], maxTargets: "", targets: [], createdAt: new Date().toISOString() };
    doc.campaigns.unshift(c);
    select(c.id); markDirty();
    setTimeout(() => { const i = $(".camp-fields input"); if (i) i.focus(); }, 0);
  }
  function removeCampaign(c) {
    if (!confirm(`Delete the campaign “${c.name || "untitled"}” and its target list?`)) return;
    doc.campaigns.splice(doc.campaigns.indexOf(c), 1);
    select(doc.campaigns[0] ? doc.campaigns[0].id : null); markDirty();
  }
  async function generate(c) {
    if (!(c.description || "").trim()) { alert("Describe the campaign first."); return; }
    if ((c.targets || []).length && !confirm("Replace the current target list and drafts? (Statuses you've set are kept for accounts that stay on the list.)")) return;
    clearTimeout(saveTimer);
    if (dirty) await save();
    if (dirty) { alert("Save your changes first (see the banner)."); return; }
    try {
      const r = await fetch(`/api/campaigns/${encodeURIComponent(c.id)}/generate`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
      doc = await fetchDoc(); render();
    } catch (e) { alert("Couldn’t start: " + e.message); }
  }

  $("#btn-new").addEventListener("click", newCampaign);
  window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); clearTimeout(saveTimer); save(); } });

  (async function init() {
    try {
      doc = await fetchDoc();
      doc.campaigns = doc.campaigns || [];
      const h = decodeURIComponent(location.hash.slice(1));
      currentId = doc.campaigns.some(c => c.id === h) ? h : (doc.campaigns[0] || {}).id || null;
      setStatus("All changes saved");
      render();
      setTimeout(poll, 3000);
    } catch (e) {
      setStatus("Couldn’t load campaigns", "error");
      banner("error", "Couldn’t load campaigns from the server. Check that it’s running, then reload.");
    }
  })();
})();
