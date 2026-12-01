"""Commentary written from the Sales Diary (2026-11-30).

Each account's Commentary is rewritten by a platform-hosted model whenever its diary, opportunity review or Profile
plan changes, so it never goes stale. A hand edit (in the app or by the AI Assistant's update_account) pins it:
auto-generation skips that account until Jeff unpins it. "QBR prep" drafts slide-ready commentary for every account,
pins it as a QBR draft and flags it "Updated by AI" for review; unpinning resumes the automatic version.

row.commentaryAuto = {at, hash, through, text}: the last automatic write (hash of its inputs, the newest diary date it
read, the text it wrote). row.commentaryPin = {at, kind: hand|ai|qbr}. Only the model's credentials come from the
environment: a bound ai-models service (credentials.endpoint.{openai_api_base, api_key}) or TS_MODEL_URL/TS_MODEL_KEY,
model TS_MODEL (default openai/gpt-oss-120b, US-made). Without one, nothing runs and the app works as before.

The background pass runs on one instance (CF_INSTANCE_INDEX 0) every minute, only after the pipeline has been quiet
for QUIET seconds, so it doesn't collide with an open browser tab; the app rebases its own unsaved edits over these
writes (rebaseAuto in app.js). Writes use change-log source "Auto" and never touch touchedAt or the review flag.
"""
import datetime as dt
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.request

import mcp_server

MODEL = os.environ.get("TS_MODEL", "openai/gpt-oss-120b")
import owner as _owner
OWNER = _owner.FULL_NAME  # the account manager, never named in their own commentary
PROMPT_VERSION = "2"  # bump to rewrite every automatic commentary after a prompt change
SOURCE = "Auto"       # change-log source; the heat map doesn't count it as working an account
QUIET = int(os.environ.get("TS_AUTO_QUIET", "120"))  # seconds since the last pipeline save before a pass runs
TICK = 60
BATCH = 12            # accounts per pass, written in one save
RETRY_AFTER = 1800    # a failed account waits this long before another try
DIARY_ENTRIES = 6
DONE_STEPS = ("done", "cleared")

INSTRUCTIONS = """You write the Commentary for one account in a federal sales pipeline. It is read in the pipeline \
table by the account manager ({owner}), his peers and his manager, and on review slides.

Write plain text, no Markdown, in exactly two lines:
Line 1: where the deal stands, in at most 35 words. Weigh all the recent entries, not just the newest, and lead with \
what moves the deal: proposals, pricing or best-and-final offers sent, procurement and contract steps, customer \
decisions, executive meetings, pilots, competitive moves. Skip logistics and Broadcom-internal coordination (who on our \
side is assigned, meeting cadence, internal hand-offs, relationship color ratings, usage statistics). For example, \
leave out "weekly cadence with the VCF team", "TAM assigned", "relationship is green" and who the Broadcom core \
account director (AD), rep or manager is.
Line 2: starts with "Next: " and gives the next step, with who and when if known. If a scheduled next step is given, \
use it. Otherwise use the most recent next step the diary or "Our plan" states. If there is none, write \
"Next: none recorded".

Rules:
- Compare every date with Today. Anything dated before Today already happened: write it as done ("briefed", \
"sent"), never as scheduled or planned. Only dates after Today are upcoming.
- If the diary has nothing that moves the deal (only account-team or propensity notes), build line 1 from "Why now" and \
"Our plan" as the current position ("Positioning ... on ..."). Only if those are missing too, write one short sentence \
about the most recent real activity, such as "Propensity briefing reviewed 10/28." Never invent activity.
- Use only facts in the input. Don't add judgments, adjectives or predictions the notes don't make (no "strong \
sponsorship" from "good call", no "successful" unless the notes say so, no "likely to close").
- This text is shared with people who can't read the diary. Leave out frank or internal notes: opinions of a person's \
competence or commitment, frustration, internal Broadcom politics, staffing or compensation, pricing or discount \
tactics, and anything marked private or confidential.
- Never state EAR, ARR or ELA dollar amounts, prices or discounts.
- Don't list what hasn't happened ("no proposal yet", "no pricing sent", "no next steps").
- Don't mention AI, the diary or "the notes". Write as the account manager would, without "I". Never name {owner} \
(or his first name): when he owns a step, leave the owner out.
- Write dates as M/D. Use plain ASCII punctuation.
Output only the two lines."""

QBR_EXTRA = """
This version goes on a quarterly business review slide: keep both lines together under 220 characters, crisp and \
specific."""


def model_config():
    url, key = os.environ.get("TS_MODEL_URL", "").strip(), os.environ.get("TS_MODEL_KEY", "").strip()
    if url:
        return {"url": url.rstrip("/"), "key": key}
    try:
        services = json.loads(os.environ.get("VCAP_SERVICES") or "{}")
    except ValueError:
        return None
    for label in sorted(services, key=lambda x: x != "ai-models"):  # ai-models first
        for s in services[label] or []:
            ep = (s.get("credentials") or {}).get("endpoint") or {}
            if ep.get("openai_api_base"):
                return {"url": ep["openai_api_base"].rstrip("/"), "key": ep.get("api_key", "")}
    return None


CONFIG = model_config()


def available():
    return CONFIG is not None


def _clean(text, limit):
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text or "")       # diary images
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1", text)  # links: keep the words
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


def pinned(row):
    return bool(row.get("commentaryPin"))


def _next_step(row, today):
    """The first open opportunity-review step dated today or later (the coach's no_next_step rule)."""
    steps = []
    for s in (row.get("review") or {}).get("steps") or []:
        if (s.get("status") or "") in DONE_STEPS or not str(s.get("action") or "").strip():
            continue
        day = mcp_server.loose_date(s.get("date"), today)
        if day and day >= today:
            steps.append((day, s))
    if not steps:
        return ""
    day, s = min(steps, key=lambda x: x[0])
    me = {OWNER.lower(), OWNER.split()[0].lower()} if OWNER.strip() else set()
    who = " / ".join(x for x in (str(s.get("bcm") or "").strip(), str(s.get("cust") or "").strip())
                     if x and x.lower() not in me)  # the account manager isn't named in his own commentary
    for name in sorted(me, key=len, reverse=True):
        who = re.sub(r"(?i)\s*[/,&]?\s*\b" + re.escape(name) + r"\b\s*[/,&]?\s*", " / ", who).strip(" /")
    return f"{day.month}/{day.day}: {_clean(s.get('action'), 200)}" + (f" (owner: {who})" if who else "")


def inputs(data, row, today=None):
    """(text for the model, newest diary date) or (None, None) when there's nothing to write from."""
    today = today or dt.date.today()
    diary = mcp_server.worked_diary(row)[:DIARY_ENTRIES]
    step = _next_step(row, today)
    if not diary and not step:
        return None, None
    review = row.get("review") or {}
    plan = (((row.get("narrative") or {}).get("sections") or {}).get("plan") or {}).get("text", "")
    head = " · ".join(x for x in (
        row.get("account", ""), (mcp_server.agency_of(data, row) or {}).get("name", ""),
        mcp_server.stage_label(data, row.get("stage")), row.get("quarter", ""),
        mcp_server.CHOICES["forecast"].get(row.get("forecast"), "") if row.get("forecast") else "") if x)
    parts = [f"Account: {head}"]
    if step:
        parts.append(f"Scheduled next step: {step}")
    if str(review.get("why") or "").strip():
        parts.append(f"Why now (opportunity review): {_clean(review['why'], 400)}")
    if plan.strip():
        parts.append(f"Our plan (Profile): {_clean(plan, 600)}")
    if diary:
        parts.append("Diary, newest first:\n" + "\n".join(f"- {e.get('at', '')}: {_clean(e.get('text'), 1200)}" for e in diary))
    return "\n".join(parts), (diary[0].get("at", "") if diary else "")


def _hash(text, mode):
    return hashlib.sha256(f"{PROMPT_VERSION}|{mode}|{text}".encode()).hexdigest()[:16]


def due(data, row):
    """The inputs hash when this account needs a new automatic commentary, else None."""
    if pinned(row) or not (row.get("account") or "").strip():
        return None
    text, _ = inputs(data, row)
    if text is None:
        return None
    h = _hash(text, "auto")
    auto = row.get("commentaryAuto") or {}
    if auto.get("hash") == h and (row.get("commentary") or "").strip() == (auto.get("text") or "").strip():
        return None
    return h


def _final(content):
    """The answer without any reasoning a model leaks into the content."""
    content = re.sub(r"(?s)<think>.*?</think>", "", content or "")
    content = content.split("assistantfinal")[-1]
    content = re.sub(r"(?<=\S)\s+(Next:)", r"\n\1", content)  # "Next:" run onto the status line
    lines = [ln.strip().strip("*").strip() for ln in content.strip().splitlines() if ln.strip()]
    nxt = next((i for i, ln in enumerate(lines) if ln.lower().startswith("next:")), None)
    if nxt is not None:
        lines = lines[max(0, nxt - 1):nxt + 1]
    out = "\n".join(lines[:2])[:600]
    return out.translate({0x2010: "-", 0x2011: "-", 0x2012: "-", 0x00a0: " ", 0x202f: " ", 0x2019: "'", 0x2018: "'", 0x201c: '"', 0x201d: '"'})


SYSTEMS_MONEY = re.compile(r"\b(EAR|ARR|ELA)\b[^.;\n]*\$|\$[^.;\n]*\b(EAR|ARR)\b")  # Broadcom-systems figures


NOT_HAPPENED = re.compile(r"(?i)\bno (formal )?(proposals?|pricing|quotes?|next steps?|decisions?|procurement)\b|\b(not|yet to be) (yet )?(issued|sent|scheduled)\b")


def _drop_not_happened(text):
    """Remove filler about what hasn't happened from the status line; keep the line if nothing else is left."""
    lines = text.split("\n")
    parts = [p for p in re.split(r"(?<=[;.])\s+", lines[0]) if not NOT_HAPPENED.search(p)]  # whole clauses only
    if parts:
        first = " ".join(parts).strip().rstrip(",;")
        lines[0] = first[:1].upper() + first[1:] + ("" if first.endswith(".") else ".")
    return "\n".join(lines)


def _drop_money(text):
    """Remove any clause that states an EAR/ARR/ELA dollar figure (these come from Broadcom systems, never from the model)."""
    out = []
    for line in text.split("\n"):
        parts = [p for p in re.split(r"(?<=[;.])\s+", line) if not SYSTEMS_MONEY.search(p)]
        out.append(" ".join(parts).strip())
    return "\n".join(x for x in out if x)


def generate(text, mode="auto"):
    if not CONFIG:
        raise RuntimeError("no model bound")
    body = {"model": MODEL, "max_tokens": 2000, "temperature": 0.2, "reasoning_effort": "low",
            "messages": [{"role": "system", "content": INSTRUCTIONS.format(owner=OWNER) + (QBR_EXTRA if mode == "qbr" else "")},
                         {"role": "user", "content": f"Today: {dt.date.today().isoformat()}\n\n{text}"}]}
    headers = {"Content-Type": "application/json", "User-Agent": "SalesWorkbench/1.0"}
    if CONFIG.get("key"):
        headers["Authorization"] = "Bearer " + CONFIG["key"]
    req = urllib.request.Request(CONFIG["url"] + "/chat/completions", data=json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=120) as r:
        msg = json.load(r)["choices"][0]["message"]
    out = _final(msg.get("content") or "")
    if SYSTEMS_MONEY.search(out):
        out = _drop_money(out)
    if out and not out.lower().startswith("next:"):
        out = _drop_not_happened(out)
    if not out:
        raise RuntimeError("empty answer")
    return out


# ---------- the background pass ----------
_failed = {}  # row id -> (hash, time) of the last failure


def _write(save, results, mode):
    """Apply generated text in one save, only where the account still needs exactly that (inputs unchanged, not pinned
    by a hand edit meanwhile). save(fn) loads the pipeline, runs fn on it and saves it as SOURCE, retrying on conflict."""
    def fn(data):
        n = 0
        for row in data.get("rows") or []:
            got = results.get(row.get("id"))
            if not got:
                continue
            h, text, through = got
            if mode == "auto":
                if due(data, row) != h:
                    continue
                row["commentary"] = text
                row["commentaryAuto"] = {"at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                                         "hash": h, "through": through, "text": text}
            else:  # qbr: a reviewed draft, pinned until Jeff unpins it
                if (row.get("commentaryPin") or {}).get("kind") in ("hand", "ai"):
                    continue
                row["commentary"] = text
                row["commentaryPin"] = {"at": dt.date.today().isoformat(), "kind": "qbr"}
                row["claude"] = {"at": dt.date.today().isoformat(), "note": "QBR prep: commentary draft to review"}
            n += 1
        return n
    return save(fn)


def run_pass(store, save):
    """One background pass: up to BATCH accounts whose inputs changed. Returns the number written."""
    if not CONFIG:
        return 0
    data = store.get()
    try:
        last = dt.datetime.fromisoformat(str(data.get("updatedAt") or "").replace("Z", "+00:00"))
        if (dt.datetime.now(dt.timezone.utc) - last.astimezone(dt.timezone.utc)).total_seconds() < QUIET:
            return 0
    except ValueError:
        pass
    now = time.time()
    todo = []
    for row in data.get("rows") or []:
        h = due(data, row)
        f = _failed.get(row.get("id"))
        if h and not (f and f[0] == h and now - f[1] < RETRY_AFTER):
            todo.append((row, h))
    todo.sort(key=lambda x: (bool(x[0].get("commentaryAuto")), -mcp_server.parse_abv(x[0].get("abv"))))  # never written, then biggest
    results = {}
    for row, h in todo[:BATCH]:
        text, through = inputs(data, row)
        try:
            results[row["id"]] = (h, generate(text), through)
        except Exception as e:
            _failed[row["id"]] = (h, time.time())
            sys.stderr.write("auto commentary failed for %s: %r\n" % (row.get("account"), e))
    return _write(save, results, "auto") if results else 0


def start(store, save):
    """The background pass, on instance 0 only (every instance shares one database)."""
    if not CONFIG or os.environ.get("CF_INSTANCE_INDEX", "0") != "0":
        return

    def loop():
        time.sleep(20)
        while True:
            try:
                n = run_pass(store, save)
                if n:
                    sys.stderr.write("auto commentary: wrote %d\n" % n)
            except Exception as e:
                sys.stderr.write("auto commentary pass failed: %r\n" % e)
            time.sleep(TICK)
    threading.Thread(target=loop, daemon=True, name="auto-commentary").start()


# ---------- QBR prep ----------
QBR = {"status": "idle"}  # this instance's run: {status: running|done|error, startedAt, at, total, written, skipped}


def qbr_start(store, save):
    """Draft slide-ready commentary for every account with something to write from, pinned as QBR drafts and flagged
    for review. Hand-pinned accounts keep Jeff's text. Runs in a thread (the router cuts requests at ~60 s)."""
    if not CONFIG:
        return 409, {"error": "No model is bound to the Workbench, so commentary can't be drafted."}
    if QBR.get("status") == "running" and time.time() - QBR.get("ts", 0) < 1800:
        return 202, dict(QBR)
    data = store.get()
    rows = [r for r in data.get("rows") or [] if (r.get("account") or "").strip()]
    todo = [r for r in rows if (r.get("commentaryPin") or {}).get("kind") not in ("hand", "ai") and inputs(data, r)[0]]
    QBR.clear()
    QBR.update(status="running", ts=time.time(), startedAt=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               total=len(todo), written=0, skipped=len(rows) - len(todo))

    def run():
        try:
            for i in range(0, len(todo), BATCH):
                results = {}
                fresh = store.get()
                for r in todo[i:i + BATCH]:
                    row = next((x for x in fresh.get("rows") or [] if x.get("id") == r.get("id")), None)
                    text, through = inputs(fresh, row) if row else (None, None)
                    if not text:
                        continue
                    try:
                        results[row["id"]] = (_hash(text, "qbr"), generate(text, "qbr"), through)
                    except Exception as e:
                        sys.stderr.write("QBR commentary failed for %s: %r\n" % (row.get("account"), e))
                QBR["written"] += _write(save, results, "qbr") if results else 0
                QBR["ts"] = time.time()
            QBR.update(status="done", at=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
        except Exception as e:
            QBR.update(status="error", error=str(e)[:300])
            sys.stderr.write("QBR prep failed: %r\n" % e)
    threading.Thread(target=run, daemon=True, name="qbr-prep").start()
    return 202, dict(QBR)
