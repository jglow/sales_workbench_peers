/* View-only mode for people on the viewer list (TS_VIEWER_EMAILS or Admin → Sharing; see server.py).
   Adds a banner and locks editing on every page. The server refuses their writes anyway; this keeps the
   page from pretending otherwise. Each page's markDirty() also returns early on html.viewer. */
(function () {
  "use strict";
  const ROOT = document.documentElement;
  const EDITABLE = "input, textarea, select, button.chip, button.play";
  // search boxes, filters and view switches stay usable
  const KEEP = "#search, #sa-q, [type=search], #filters *, .filters *, .seg *, .changes-filters *, .hm-controls *, .viewer-ok";
  const TYPED = /^(text|url|number|email|tel|search|)$/;

  // buttons that only make sense for an editor: add, duplicate, delete, reorder, generate (ROM, Campaigns, Prompts)
  const EDIT_BUTTON = /^(\+ |Duplicate$|Delete$|Remove|Generate|Regenerate)/;
  function lock(root) {
    for (const x of [root, ...root.querySelectorAll("button")]) {
      if (x.tagName === "BUTTON" && !x.matches(KEEP) && (x.classList.contains("icon-btn") || EDIT_BUTTON.test(x.textContent.trim()))) x.style.display = "none";
    }
    const found = root.matches(EDITABLE) ? [root] : [];
    for (const x of [...found, ...root.querySelectorAll(EDITABLE)]) {
      if (x.matches(KEEP)) continue;
      if (x.tagName === "TEXTAREA" || (x.tagName === "INPUT" && TYPED.test(x.type))) x.readOnly = true;
      else x.disabled = true;
    }
  }

  const style = document.createElement("style");
  style.textContent = `
    .viewer-banner { background: #FFF4E5; color: #7A4100; font-size: 13px; text-align: center; padding: 6px 12px; border-bottom: 1px solid #F2D9B3; }
    html.viewer #btn-settings, html.viewer #m-settings, html.viewer #btn-backup, html.viewer #admin label, html.viewer #btn-sharing,
    html.viewer #btn-new, html.viewer .add-row, html.viewer .row-actions, html.viewer .app-add, html.viewer .app-del,
    html.viewer .diary-new, html.viewer .link-add, html.viewer .drop, html.viewer .link-btn:not(.more),
    html.viewer .claude-badge button, html.viewer .removal-flag div, html.viewer .quick-diary,
    html.no-diary .tab[data-k=diary], html.no-diary .diary-last, html.no-diary .mcard-last { display: none !important; }
    html.viewer .grid textarea:hover { border-color: transparent; }
    html.viewer .grid textarea:focus { box-shadow: none; border-color: transparent; background: transparent; }`;
  document.head.append(style);

  window.tsMe = fetch("/auth/me", { cache: "no-store" })
    .then(r => (r.ok && (r.headers.get("Content-Type") || "").includes("json") ? r.json() : null))
    .catch(() => null)
    .then(me => {
      if (!me || me.role !== "viewer") return me;
      ROOT.classList.add("viewer");
      if (me.hideDiary) ROOT.classList.add("no-diary");
      const start = () => {
        const b = document.createElement("div");
        b.className = "viewer-banner";
        b.textContent = "View only: look around, present and export. Nothing you change here is saved.";
        document.body.prepend(b);
        lock(document.body);
        new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && lock(n))))
          .observe(document.body, { childList: true, subtree: true });
      };
      document.body ? start() : addEventListener("DOMContentLoaded", start);
      return me;
    });

  // Whose copy this is (TS_OWNER_NAME on the server; Jeff's by default) and the page links that come from the
  // environment. Pages read window.TS_OWNER when they stamp an edit; [data-owner] elements show the name;
  // [data-config] links get their href from that config key and stay hidden without one.
  window.TS_OWNER = "Jeff";
  window.tsConfig = fetch("/api/config", { cache: "no-store" })
    .then(r => (r.ok && (r.headers.get("Content-Type") || "").includes("json") ? r.json() : {}))
    .catch(() => ({}))
    .then(c => {
      if (c.owner) window.TS_OWNER = c.owner;
      const fill = () => {
        for (const x of document.querySelectorAll("[data-owner]")) x.textContent = window.TS_OWNER;
        for (const a of document.querySelectorAll("[data-config]")) {
          const url = c[a.dataset.config] || "";
          if (/^https:\/\//.test(url)) { a.href = url; a.hidden = false; } else a.hidden = true;
        }
        for (const x of document.querySelectorAll("[data-needs]")) x.hidden = !/^https:\/\//.test(c[x.dataset.needs] || "");
      };
      document.body ? fill() : addEventListener("DOMContentLoaded", fill);
      if (c.feedback && !ROOT.classList.contains("viewer")) document.body ? feedbackButton(c) : addEventListener("DOMContentLoaded", () => feedbackButton(c));
      return c;
    });

  // A peer's copy linked to an upstream Workbench (peers.py): a Feedback button that sends text, and only text, there.
  function feedbackButton(c) {
    const who = c.upstreamName || "the Workbench's maintainer";
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "viewer-ok"; btn.textContent = "Feedback";
    btn.title = "Send a bug or an idea to " + who;
    btn.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:50;padding:8px 14px;border-radius:18px;border:1px solid #1F4E79;background:#fff;color:#1F4E79;font:600 13px system-ui,sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.15);cursor:pointer";
    const dlg = document.createElement("dialog");
    dlg.style.cssText = "max-width:440px;width:90vw;border:1px solid #ccc;border-radius:10px;padding:18px;font:14px system-ui,sans-serif";
    dlg.innerHTML = '<form method="dialog"><h3 style="margin:0 0 8px">Feedback for <span class="fb-who"></span></h3>' +
      '<p style="margin:0 0 8px;color:#555;font-size:13px">A bug, a missing feature, something confusing. Only this text is sent: ' +
      "don't paste account names, contacts or pricing.</p>" +
      '<textarea rows="6" maxlength="4000" style="width:100%;box-sizing:border-box;font:inherit"></textarea>' +
      '<p class="fb-msg" style="min-height:1.2em;margin:6px 0;font-size:13px"></p>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button value="cancel">Cancel</button><button value="send" class="fb-send">Send</button></div></form>';
    dlg.querySelector(".fb-who").textContent = who;
    const ta = dlg.querySelector("textarea"), msg = dlg.querySelector(".fb-msg");
    dlg.querySelector(".fb-send").addEventListener("click", async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) { msg.textContent = "Type a message first."; return; }
      msg.textContent = "Sending…";
      try {
        const r = await fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, page: location.pathname }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "HTTP " + r.status);
        msg.textContent = ""; ta.value = ""; dlg.close();
        btn.textContent = "Sent, thanks"; setTimeout(() => (btn.textContent = "Feedback"), 2500);
      } catch (err) { msg.textContent = "Not sent: " + err.message; }
    });
    btn.addEventListener("click", () => { msg.textContent = ""; dlg.showModal(); ta.focus(); });
    document.body.append(btn, dlg);
  }
})();
