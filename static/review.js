/* Opportunity review: one per account (row.review), for the QBR "Opportunity Review" slide.
   Shared by the pipeline page: the Profile's "Opp review" tab (editor), the in-browser presenter (slideNode)
   and the PowerPoint export (addSlide). Both slide renderers use the same layout, in inches on the
   13.33 x 7.5 in slide (HTML: 144 px per inch on the 1920 x 1080 stage).
   row.review = {name, org, targetClose, type, abv, term, product,
     stakeholders:[{group:"eb"|"influencer", name, title, status}],
     current, pain, why, impact, criteria, path, competition, risks,   // text, one item per line
     steps:[{date, action, cust, bcm, status}],
     rag:{stakeholders, pain, event, buying, competition, risks},     // green | yellow | red | ""
     at, by}
   Sales Stage and EAR come from the Deal tab (row.forecast, row.isgEar); ABV falls back to the row's ABV, Type to the
   Deal tab's Motion (Renewal → Renewal, Prospect → Standalone) and Target close to the row's quarter. Those three
   store a value only when typed, so they follow the account until then.
   Value lists are kept in sync with REVIEW_CHOICES in mcp_server.py. */
window.OppReview = (function () {
  "use strict";
  const TYPES = [["renewal", "Renewal"], ["standalone", "Standalone"]];
  const STK_GROUPS = [["eb", "Economic Buyer"], ["influencer", "Key Influencer"]];
  const STK_STATUS = [["champion", "CHAMPION"], ["aligned", "ALIGNED"], ["influencer", "INFLUENCER"], ["neutral", "NEUTRAL"],
    ["gatekeeper", "GATEKEEPER"], ["blocker", "BLOCKER"], ["unengaged", "NOT ENGAGED"], ["unknown", "UNKNOWN"]];
  const STEP_STATUS = [["done", "DONE"], ["cleared", "CLEARED"], ["inprog", "IN PROG"], ["confirmed", "CONFIRMED"],
    ["target", "TARGET"], ["risk", "AT RISK"]];
  const RAGS = [["green", "Green"], ["yellow", "Yellow"], ["red", "Red"]];
  const RAG_COLOR = { green: "22C55E", yellow: "FACC15", red: "EF4444" };
  const STK_COLOR = { champion: "15803D", aligned: "15803D", influencer: "15803D", neutral: "6B7280", gatekeeper: "D97706",
    blocker: "B91C1C", unengaged: "6B7280", unknown: "6B7280" };
  const STEP_COLOR = { done: "15803D", cleared: "15803D", inprog: "B45309", confirmed: "B45309", target: "B91C1C", risk: "B91C1C" };
  const NAVY = "1A2236", RED_HEAD = "9B1C1C", INK = "1A1A1A", MUTED = "5A6470", LINE = "C9CFD6";
  const label = (list, v) => (list.find(x => x[0] === v) || [null, ""])[1];
  const MOTION_TYPE = { renewal: "renewal", prospect: "standalone" };
  const typeOf = (row) => (row.review || {}).type || MOTION_TYPE[row.motion] || "";

  // section ids, titles and where they sit (inches)
  const BOX = {
    stakeholders: { n: 1, title: "KEY STAKEHOLDERS", x: 0.35, y: 1.58, w: 3.95, h: 2.62 },
    pain: { n: 2, title: "PAIN & CURRENT STATE", x: 0.35, y: 4.3, w: 3.95, h: 2.78 },
    event: { n: 3, title: "COMPELLING EVENT & MEASURED IMPACT", x: 4.4, y: 1.58, w: 4.65, h: 2.2 },
    steps: { n: 4, title: "KEY STEPS TO CLOSE (OWNERS & TIMELINES)", x: 4.4, y: 3.88, w: 4.65, h: 3.2, noRag: true },
    buying: { n: 5, title: "BUYING PROCESS & CRITERIA", x: 9.15, y: 1.58, w: 3.83, h: 1.78 },
    competition: { n: 6, title: "COMPETITIVE DYNAMICS", x: 9.15, y: 3.46, w: 3.83, h: 1.72 },
    risks: { n: 7, title: "DEAL RISKS & MITIGATION", x: 9.15, y: 5.28, w: 3.83, h: 1.8, red: true },
  };
  const HEAD_H = 0.28;

  function blank() {
    return { name: "", org: "", targetClose: "", type: "", abv: "", term: "", product: "", stakeholders: [], current: "", pain: "",
      why: "", impact: "", criteria: "", path: "", competition: "", risks: "", steps: [], rag: {} };
  }
  function has(row) {
    const r = row && row.review;
    if (!r) return false;
    return ["name", "org", "targetClose", "current", "pain", "why", "impact", "criteria", "path", "competition", "risks"].some(k => (r[k] || "").trim())
      || (r.stakeholders || []).length > 0 || (r.steps || []).length > 0;
  }
  const lines = (t) => String(t || "").split("\n").map(s => s.replace(/^\s*[-•*]\s+/, "").trim()).filter(Boolean);
  // "Threat A: Databricks" -> ["Threat A", "Databricks"]; plain lines -> [null, line]
  const labelled = (s) => { const m = /^([^:]{1,24}):\s*(.*)$/.exec(s); return m ? [m[1], m[2]] : [null, s]; };
  function money(s) {
    const n = Number(String(s || "").replace(/[^0-9.]/g, ""));
    return isFinite(n) ? n : 0;
  }
  // Header numbers: Type, EAR, ABV, ABV / EAR, term, product, target close, sales stage
  function header(row, ctx) {
    const r = row.review || blank();
    const abv = r.abv || row.abv || "";
    const ear = row.isgEar || "";
    const ratio = money(abv) && money(ear) ? (money(abv) / money(ear)).toFixed(2) + "x" : "";
    return {
      title: `Opportunity Review: ${row.account || "Account"}${r.org ? ", " + r.org : ""}`,
      name: r.name || "",
      type: label(TYPES, typeOf(row)) || "", ear, abv, ratio, term: r.term || "", product: r.product || "",
      targetClose: r.targetClose || row.quarter || "", stage: ctx.forecastLabel(row.forecast) || "",
    };
  }

  // ---------- HTML slide (presenter) ----------
  const PX = 144;
  const px = (inch) => Math.round(inch * PX) + "px";
  function slideNode(row, ctx) {
    const { el } = ctx, r = row.review || blank(), h = header(row, ctx);
    const pos = (b) => `left:${px(b.x)};top:${px(b.y)};width:${px(b.w)};height:${px(b.h)}`;
    const rag = (k) => BOX[k].noRag ? null : el("span", { class: "rv-rag", style: `background:#${RAG_COLOR[(r.rag || {})[k]] || "E5E7EB"}` });
    const panel = (k, ...body) => el("div", { class: "rv-panel" + (BOX[k].red ? " red" : ""), style: pos(BOX[k]) },
      el("div", { class: "rv-head" }, el("span", { text: `${BOX[k].n}. ${BOX[k].title}` }), rag(k)),
      el("div", { class: "rv-body" }, ...body));
    const sub = (t) => el("div", { class: "rv-sub", text: t });
    const bullets = (t) => { const l = lines(t); return l.length ? el("ul", {}, ...l.map(s => el("li", { text: s }))) : el("div", { class: "rv-empty", text: "—" }); };
    const labelledLines = (t) => el("div", { class: "rv-lab" }, ...lines(t).map(s => {
      const [k, v] = labelled(s);
      return el("div", {}, ...(k ? [el("b", { text: k + ": " })] : []), v);
    }));
    const stk = (g) => (r.stakeholders || []).filter(s => (s.group || "influencer") === g);
    const stkRows = (g, title) => stk(g).length ? [el("tr", { class: "rv-grp" }, el("td", { colspan: "3", text: title })),
      ...stk(g).map(s => el("tr", {}, el("td", { class: "b", text: s.name || "" }), el("td", { text: s.title || "" }),
        el("td", { class: "st", style: `color:#${STK_COLOR[s.status] || MUTED}`, text: label(STK_STATUS, s.status) || "" })))] : [];
    const node = el("div", { class: "slide review-slide" },
      el("div", { class: "rv-title", style: `left:${px(0.35)};top:${px(0.12)};width:${px(8.15)};height:${px(0.66)}` }, el("div", { class: "rv-t1", text: h.title }),
        h.name ? el("div", { class: "rv-name", text: h.name }) : null),
      el("div", { class: "rv-close", style: `left:${px(8.6)};top:${px(0.22)};width:${px(2.35)};height:${px(0.46)}` },
        el("b", { text: "Target Close: " }), el("span", { class: "red", text: h.targetClose || "—" })),
      el("div", { class: "rv-stage", style: `left:${px(11.05)};top:${px(0.22)};width:${px(1.93)};height:${px(0.46)}` },
        el("b", { text: "Sales Stage: " }), h.stage),
      el("div", { class: "rv-bar", style: `left:${px(0.35)};top:${px(0.82)};width:${px(12.63)};height:${px(0.64)}` },
        el("div", { class: "rv-kv", style: "flex:1.2" }, "Type - ", el("b", { text: h.type || "—" })),
        el("div", { class: "rv-kv", style: "flex:1" }, "EAR = ", el("b", { text: h.ear || "—" })),
        el("div", { class: "rv-kv", style: "flex:1" }, "ABV = ", el("b", { text: h.abv || "—" })),
        el("div", { class: "rv-kv", style: "flex:.9" }, "ABV / EAR = ", el("b", { text: h.ratio || "—" })),
        el("div", { class: "rv-kv2", style: "flex:1.3" }, el("span", { text: "DURATION (TERM)" }), el("b", { text: h.term || "—" })),
        el("div", { class: "rv-kv2", style: "flex:1.7" }, el("span", { text: "PRODUCT & QUANTITY" }), el("b", { text: h.product || "—" }))),
      panel("stakeholders", el("table", { class: "rv-t" },
        el("tr", {}, el("th", { text: "Name" }), el("th", { text: "Title" }), el("th", { text: "Status" })),
        ...stkRows("eb", "Economic Buyer"), ...stkRows("influencer", "Key Influencers"))),
      panel("pain", sub("Current State (How Addressed Today)"), bullets(r.current), sub("Business Pain (Why Do Anything?)"), bullets(r.pain)),
      panel("event", el("div", { class: "rv-cols" },
        el("div", {}, sub("Why Do Anything Now?"), bullets(r.why)),
        el("div", { class: "rv-impact" }, sub("How Impact Is Measured (ROI)"), bullets(r.impact)))),
      panel("steps", el("table", { class: "rv-t steps" },
        el("tr", {}, ...["Milestone", "Specific Action Required", "Cust. Owner", "BCM Owner", "Status"].map(t => el("th", { text: t }))),
        ...(r.steps || []).map(s => el("tr", {}, el("td", { class: "b", text: s.date || "" }), el("td", { text: s.action || "" }),
          el("td", { text: s.cust || "" }), el("td", { text: s.bcm || "" }),
          el("td", { class: "st", style: `color:#${STEP_COLOR[s.status] || MUTED}`, text: label(STEP_STATUS, s.status) || "" }))))),
      panel("buying", sub("Formal Decision Criteria"), bullets(r.criteria), sub("Procurement & Governance Path"),
        el("div", { class: "rv-path", text: r.path || "—" })),
      panel("competition", sub("Primary Threats"), labelledLines(r.competition)),
      panel("risks", labelledLines(r.risks)),
      el("div", { class: "foot rv-foot", text: ctx.footer || "" }));
    return node;
  }
  // After the node is on screen: shrink each panel's text until it fits.
  function fit(node) {
    for (const b of node.querySelectorAll(".rv-body")) {
      for (let f = 20; f > 11 && b.scrollHeight > b.clientHeight + 1; f--) b.style.fontSize = f - 1 + "px";
    }
    const t = node.querySelector(".rv-t1"), box = node.querySelector(".rv-title");
    for (let f = 46; f > 24 && box.scrollHeight > box.clientHeight + 1; f -= 2) t.style.fontSize = f - 2 + "px";
  }

  // ---------- PowerPoint slide ----------
  // Estimated wrapped height (in) of runs in a box, Arial ≈ 0.5 em per character.
  function heightIn(items, w, pt) {
    const per = Math.max(1, Math.floor((w * 72) / (0.5 * pt)));
    return items.reduce((t, s) => t + Math.max(1, Math.ceil(String(s).length / per)), 0) * pt * 1.25 / 72;
  }
  function pickPt(items, w, h, max, min) {
    for (let pt = max; pt > min; pt -= 0.5) if (heightIn(items, w, pt) <= h) return pt;
    return min;
  }
  function addSlide(pptx, row, ctx) {
    const r = row.review || blank(), h = header(row, ctx);
    const s = pptx.addSlide();
    s.background = { color: "FFFFFF" };
    const F = "Arial";
    s.addText([{ text: h.title, options: { bold: true, fontSize: h.title.length > 60 ? 18 : 22, color: "111111", breakLine: !!h.name } },
      ...(h.name ? [{ text: h.name, options: { fontSize: 11, color: MUTED } }] : [])],
      { x: 0.35, y: 0.14, w: 8.3, h: 0.64, fontFace: F, valign: "middle", margin: 0, fit: "shrink" });
    s.addText([{ text: "Target Close: ", options: { bold: true, color: "111111" } }, { text: h.targetClose || "—", options: { bold: true, color: "C00000" } }],
      { x: 8.6, y: 0.22, w: 2.35, h: 0.46, fontFace: F, fontSize: 10, align: "center", valign: "middle", fit: "shrink",
        fill: { color: "F3F4F6" }, line: { color: LINE, width: 1 }, rectRadius: 0.06, shape: pptx.ShapeType.roundRect });
    s.addText([{ text: "Sales Stage: ", options: { bold: true } }, { text: h.stage || "", options: { bold: true } }],
      { x: 11.05, y: 0.22, w: 1.93, h: 0.46, fontFace: F, fontSize: 10.5, color: "B91C1C", align: "center", valign: "middle", fit: "shrink",
        fill: { color: "FDE2E2" }, line: { color: "EF4444", width: 1 }, rectRadius: 0.06, shape: pptx.ShapeType.roundRect });
    // header bar
    s.addShape(pptx.ShapeType.rect, { x: 0.35, y: 0.82, w: 12.63, h: 0.64, fill: { color: "FFFFFF" }, line: { color: INK, width: 1 } });
    const kv = [["Type - ", h.type, 1.75], ["EAR = ", h.ear, 1.75], ["ABV = ", h.abv, 1.75], ["ABV / EAR = ", h.ratio, 1.6]];
    let x = 0.45;
    for (const [k, v, w] of kv) {
      s.addText([{ text: k, options: { color: MUTED, bold: true } }, { text: v || "—", options: { color: INK, bold: true } }],
        { x, y: 0.86, w, h: 0.56, fontFace: F, fontSize: 11, valign: "middle", margin: 0, fit: "shrink" });
      x += w;
    }
    for (const [k, v, w] of [["DURATION (TERM)", h.term, 2.25], ["PRODUCT & QUANTITY", h.product, 3.25]]) {
      s.addText([{ text: k, options: { color: MUTED, bold: true, fontSize: 9, breakLine: true } }, { text: v || "—", options: { color: INK, bold: true, fontSize: 11 } }],
        { x, y: 0.86, w, h: 0.56, fontFace: F, valign: "middle", margin: 0, fit: "shrink" });
      x += w;
    }
    // panels
    const panel = (k) => {
      const b = BOX[k];
      s.addShape(pptx.ShapeType.rect, { x: b.x, y: b.y, w: b.w, h: b.h, fill: { color: "FFFFFF" }, line: { color: b.red ? "B91C1C" : LINE, width: b.red ? 1.5 : 0.75 } });
      s.addShape(pptx.ShapeType.rect, { x: b.x, y: b.y, w: b.w, h: HEAD_H, fill: { color: b.red ? RED_HEAD : NAVY }, line: { color: b.red ? RED_HEAD : NAVY, width: 0 } });
      s.addText(`${b.n}. ${b.title}`, { x: b.x + 0.08, y: b.y, w: b.w - 0.6, h: HEAD_H, fontFace: F, fontSize: 9, bold: true, color: "FFFFFF", valign: "middle", margin: 0, fit: "shrink" });
      if (!b.noRag) s.addShape(pptx.ShapeType.rect, { x: b.x + b.w - 0.5, y: b.y + 0.05, w: 0.42, h: HEAD_H - 0.1,
        fill: { color: RAG_COLOR[(r.rag || {})[k]] || "E5E7EB" }, line: { color: "FFFFFF", width: 0 } });
      return { x: b.x + 0.08, y: b.y + HEAD_H + 0.04, w: b.w - 0.16, h: b.h - HEAD_H - 0.08 };
    };
    // a text area of (subheading, bulleted lines | labelled lines | plain) blocks, font fitted to the box
    const textArea = (area, blocks) => {
      const flat = blocks.flatMap(b => [b.sub || "", ...(b.items || [])]).filter(Boolean);
      const pt = pickPt(flat.map(t => "    " + t), area.w, area.h, 9.5, 6.5);
      const runs = [];
      for (const b of blocks) {
        if (b.sub) runs.push({ text: b.sub, options: { bold: true, color: "111111", breakLine: true, paraSpaceBefore: runs.length ? 4 : 0 } });
        const items = b.items || [];
        if (!items.length && b.sub) runs.push({ text: "—", options: { color: MUTED, breakLine: true } });
        for (const it of items) {
          if (b.kind === "labelled") {
            const [k, v] = labelled(it);
            if (k) runs.push({ text: k + ": ", options: { bold: true, color: INK } });
            runs.push({ text: v, options: { color: INK, breakLine: true } });
          } else if (b.kind === "plain") runs.push({ text: it, options: { color: INK, breakLine: true } });
          else runs.push({ text: it, options: { color: INK, bullet: { indent: 10 }, breakLine: true } });
        }
      }
      if (runs.length) runs[runs.length - 1].options.breakLine = false;
      s.addText(runs.length ? runs : [{ text: "" }], { x: area.x, y: area.y, w: area.w, h: area.h, fontFace: F, fontSize: pt, valign: "top", margin: 0.02 });
    };
    // 1. stakeholders
    let a = panel("stakeholders");
    const head = (t) => ({ text: t, options: { bold: true, color: "FFFFFF", fill: { color: "2B3650" } } });
    const grp = (g, title) => {
      const list = (r.stakeholders || []).filter(x => (x.group || "influencer") === g);
      return list.length ? [[{ text: title, options: { colspan: 3, bold: true, underline: true, color: "111111", fill: { color: "E8ECF1" } } }],
        ...list.map(x => [{ text: x.name || "", options: { bold: true } }, { text: x.title || "" },
          { text: label(STK_STATUS, x.status) || "", options: { bold: true, color: STK_COLOR[x.status] || MUTED } }])] : [];
    };
    const stRows = [...grp("eb", "Economic Buyer"), ...grp("influencer", "Key Influencers")];
    const stPt = stRows.length > 7 ? 7.5 : 8.5;
    s.addTable([[head("Name"), head("Title"), head("Status")], ...stRows],
      { x: a.x, y: a.y, w: a.w, colW: [1.25, 1.55, a.w - 2.8], fontFace: F, fontSize: stPt, color: INK, margin: 0.03, valign: "middle",
        border: { type: "none" }, autoPage: false });
    // 2. pain
    textArea(panel("pain"), [{ sub: "Current State (How Addressed Today)", items: lines(r.current) }, { sub: "Business Pain (Why Do Anything?)", items: lines(r.pain) }]);
    // 3. compelling event (two columns)
    a = panel("event");
    const half = (a.w - 0.12) / 2;
    textArea({ ...a, w: half }, [{ sub: "Why Do Anything Now?", items: lines(r.why) }]);
    s.addShape(pptx.ShapeType.rect, { x: a.x + half + 0.06, y: a.y, w: half + 0.06, h: a.h, fill: { color: "F7F8FA" }, line: { color: "E5E7EB", width: 0.5 } });
    textArea({ ...a, x: a.x + half + 0.12, w: half - 0.04 }, [{ sub: "How Impact Is Measured (ROI)", items: lines(r.impact) }]);
    // 4. key steps
    a = panel("steps");
    const steps = r.steps || [];
    const stepPt = steps.length > 6 ? 7 : 8;
    s.addTable([["Milestone", "Specific Action Required", "Cust. Owner", "BCM Owner", "Status"].map(head),
      ...steps.map(x => [{ text: x.date || "", options: { bold: true } }, { text: x.action || "" }, { text: x.cust || "" }, { text: x.bcm || "" },
        { text: label(STEP_STATUS, x.status) || "", options: { bold: true, fontSize: 6.5, color: STEP_COLOR[x.status] || MUTED, align: "center" } }])],
      { x: a.x, y: a.y, w: a.w, colW: [0.6, 1.72, 0.76, 0.76, a.w - 3.84], fontFace: F, fontSize: stepPt, color: INK, margin: 0.03,
        valign: "top", border: { type: "none" }, autoPage: false });
    // 5-7
    textArea(panel("buying"), [{ sub: "Formal Decision Criteria", items: lines(r.criteria) }, { sub: "Procurement & Governance Path", items: lines(r.path), kind: "plain" }]);
    textArea(panel("competition"), [{ sub: "Primary Threats", items: lines(r.competition), kind: "labelled" }]);
    textArea(panel("risks"), [{ items: lines(r.risks), kind: "labelled" }]);
    if (ctx.footer) s.addText(ctx.footer, { x: 0.35, y: 7.12, w: 12.63, h: 0.28, fontFace: F, fontSize: 9, color: MUTED, margin: 0 });
  }

  // ---------- editor (Profile → "Opp review" tab) ----------
  function editor(row, ctx) {
    const { el, onEdit } = ctx;
    const r = () => (row.review = Object.assign(blank(), row.review || {}));
    const edited = () => { const x = r(); x.at = ctx.today(); x.by = window.TS_OWNER || "Jeff"; onEdit(); };
    const text = (key, lab, ph) => {
      const i = el("input", { value: (row.review || {})[key] || "", placeholder: ph || "", "aria-label": lab });
      i.addEventListener("input", () => { r()[key] = i.value; edited(); });
      return el("label", { class: "rv-f" }, el("span", { text: lab }), i);
    };
    const area = (key, lab, ph) => {
      const t = el("textarea", { rows: "3", placeholder: ph || "One item per line", "aria-label": lab });
      t.value = (row.review || {})[key] || "";
      t.addEventListener("input", () => { r()[key] = t.value; ctx.autosize(t); edited(); });
      requestAnimationFrame(() => ctx.autosize(t));
      return el("label", { class: "rv-f" }, el("span", { text: lab }), t);
    };
    const select = (list, value, lab, onChange, blankLabel) => {
      const s = el("select", { "aria-label": lab, title: lab }, el("option", { value: "", text: blankLabel || "—" }),
        ...list.map(([v, t]) => el("option", { value: v, text: t, selected: value === v })));
      s.addEventListener("change", () => onChange(s.value));
      return s;
    };
    const ragPick = (k) => {
      const s = select(RAGS, ((row.review || {}).rag || {})[k] || "", "Status color", (v) => {
        const x = r(); x.rag = Object.assign({}, x.rag); if (v) x.rag[k] = v; else delete x.rag[k]; paint(); edited();
      }, "Not set");
      const paint = () => { s.dataset.rag = s.value; };
      paint();
      s.classList.add("rv-ragpick");
      return s;
    };
    const sec = (k, ...nodes) => el("fieldset", { class: "rv-sec" },
      el("legend", {}, `${BOX[k].n}. ${BOX[k].title.charAt(0)}${BOX[k].title.slice(1).toLowerCase()}`, BOX[k].noRag ? null : ragPick(k)), ...nodes);
    // rows editor for stakeholders / steps
    const rowsEditor = (key, cols, addLabel) => {
      const box = el("div", { class: "rv-rows" });
      const draw = () => {
        const list = (row.review || {})[key] || [];
        box.replaceChildren(...list.map((item, i) => el("div", { class: "rv-row" },
          ...cols.map(c => {
            if (c.list) return select(c.list, item[c.key] || "", c.label, (v) => { item[c.key] = v; edited(); }, c.blank);
            const inp = el("input", { value: item[c.key] || "", placeholder: c.label, "aria-label": c.label, class: c.cls || "" });
            inp.addEventListener("input", () => { item[c.key] = inp.value; edited(); });
            return inp;
          }),
          el("button", { type: "button", class: "icon-btn", title: "Move up", text: "↑", disabled: i === 0, onclick: () => {
            [list[i - 1], list[i]] = [list[i], list[i - 1]]; edited(); draw(); } }),
          el("button", { type: "button", class: "icon-btn", title: "Remove", text: "✕", onclick: () => { list.splice(i, 1); edited(); draw(); } }))),
          el("button", { type: "button", class: "btn ghost small", text: addLabel, onclick: () => {
            const x = r(); x[key] = x[key] || []; x[key].push(Object.fromEntries(cols.map(c => [c.key, c.def || ""]))); edited(); draw();
            const ins = box.querySelectorAll(".rv-row:last-of-type input"); if (ins[0]) ins[0].focus(); } }));
      };
      draw();
      return box;
    };
    const rv = row.review || {};
    const meta = el("span", { class: "hint", text: rv.at ? `Updated ${rv.at}${rv.by ? " · " + rv.by : ""}` : "Not started" });
    const fromDeal = el("p", { class: "hint", text: `From the Deal tab: Sales Stage ${ctx.forecastLabel(row.forecast) || "not set"} · EAR ${row.isgEar || "not set"}. Left blank, ABV uses ${row.abv || "the row's ABV"}, Type follows Motion and Target close follows the quarter.` });
    return [
      el("div", { class: "rv-top" }, meta, el("button", { type: "button", class: "btn small", text: "Preview slide", onclick: () => ctx.preview(row) })),
      el("div", { class: "rv-grid" },
        text("name", "Opportunity", "e.g. Greenplum EDW option-year renewal"), text("org", "Licensee / Org", "e.g. OSOHE / Enterprise Data Warehouse"),
        text("targetClose", "Target close", row.quarter ? `${row.quarter} (from the quarter)` : "e.g. FY27 Q1 (Dec 2026)"),
        el("label", { class: "rv-f" }, el("span", { text: "Type" }), select(TYPES, rv.type || "", "Type", (v) => { r().type = v; edited(); },
          MOTION_TYPE[row.motion] ? `${label(TYPES, MOTION_TYPE[row.motion])} (from Motion)` : "—")),
        text("abv", "ABV (this opportunity)", row.abv || "$"), text("term", "Duration (term)", "e.g. 36 months"),
        text("product", "Product & quantity", "e.g. TrueSource Spring — 24,000 cores")),
      fromDeal,
      sec("stakeholders", rowsEditor("stakeholders", [
        { key: "group", label: "Role", list: STK_GROUPS, def: "influencer", blank: "Role" },
        { key: "name", label: "Name" }, { key: "title", label: "Title", cls: "wide" },
        { key: "status", label: "Status", list: STK_STATUS, blank: "Status" }], "+ Stakeholder")),
      sec("pain", area("current", "Current state (how addressed today)"), area("pain", "Business pain (why do anything?)")),
      sec("event", area("why", "Why do anything now?"), area("impact", "How impact is measured (ROI)", "TCO reduction: …\nOperations velocity: …\nPayback period: …")),
      sec("steps", rowsEditor("steps", [
        { key: "date", label: "Milestone", cls: "narrow" }, { key: "action", label: "Specific action required", cls: "wide" },
        { key: "cust", label: "Cust. owner" }, { key: "bcm", label: "BCM owner" },
        { key: "status", label: "Status", list: STEP_STATUS, blank: "Status" }], "+ Step")),
      sec("buying", area("criteria", "Formal decision criteria"), area("path", "Procurement & governance path", "Tech ARB → InfoSec sign-off → …")),
      sec("competition", area("competition", "Primary threats", "Threat A: …\nDefense: …\nThreat B: …\nDefense: …")),
      sec("risks", area("risks", "Risks & mitigation", "Risk 1: …\nMitigation: …\nRisk 2: …\nMitigation: …")),
    ];
  }

  // plain text for search and the change log
  function text(row) {
    const r = row.review;
    if (!r) return "";
    return [r.name, r.org, r.targetClose, r.term, r.product, ...(r.stakeholders || []).map(s => `${s.name} ${s.title}`),
      r.current, r.pain, r.why, r.impact, r.criteria, r.path, r.competition, r.risks,
      ...(r.steps || []).map(s => `${s.date} ${s.action} ${s.cust} ${s.bcm}`)].filter(Boolean).join("\n");
  }

  return { has, slideNode, fit, addSlide, editor, text, blank };
})();
