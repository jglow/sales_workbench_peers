"""Campaigns: the AI Assistant turns a campaign description into a ranked target list with draft emails.

POST /api/campaigns/<id>/generate marks the campaign running and returns 202 right away; a background thread
calls the Anthropic API and writes the result into the campaigns document, which the page polls. (Tanzu's
router cuts requests at ~60 s, and a generation over 72 accounts takes longer.) Needs ANTHROPIC_API_KEY and the
anthropic SDK, both only on Tanzu; without them the page shows Generate as unavailable.
"""
import datetime as dt
import json
import os
import sys
import threading
import time

import mcp_server
import owner

MODEL = "claude-opus-5-5"
FALLBACK_BETA = "server-side-fallback-2026-07-01"  # with fallbacks="default": a declined request is re-run on another model
STALE_SECS = 15 * 60                                # a "running" mark older than this (instance restarted) can be retried
PRICE = {"input": 4.00, "output": 20.00, "cache_write": 5.00, "cache_read": 0.20}  # $ per 1M tokens, Opus 5.5

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "targets": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "accountId": {"type": "string"},
                    "fit": {"type": "string", "enum": ["strong", "good", "worth a try"]},
                    "why": {"type": "array", "items": {"type": "string"}},
                    "invite": {"type": "string"},
                    "subject": {"type": "string"},
                    "body": {"type": "string"},
                    "links": {"type": "array", "items": {
                        "type": "object",
                        "properties": {"title": {"type": "string"}, "url": {"type": "string"}},
                        "required": ["title", "url"], "additionalProperties": False}},
                },
                "required": ["accountId", "fit", "why", "invite", "subject", "body", "links"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["summary", "targets"],
    "additionalProperties": False,
}

SYSTEM = mcp_server.CAMPAIGN_GUIDE  # shared with the connector tools (get_campaign), so both paths draft alike


def available():
    """True when Generate can work here: an API key and the SDK."""
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return False
    try:
        import anthropic  # noqa: F401
        return True
    except ImportError:
        return False


def _now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def _update(store, cid, fn):
    """Load the campaigns doc, apply fn(campaign), save with the version check; retry on conflicts."""
    for _ in range(6):
        doc = store.campaigns_get()
        doc.pop("aiAvailable", None)
        camp = next((c for c in doc.get("campaigns", []) if c.get("id") == cid), None)
        if camp is None:
            return None
        fn(camp)
        status, _ = store.campaigns_put(doc, False)
        if status == 200:
            return camp
        time.sleep(0.3)
    raise RuntimeError("campaigns kept changing; couldn't save")


def start(store, cid):
    if not available():
        return 503, {"error": "The AI Assistant isn't set up on this server (no API key)."}
    doc = store.campaigns_get()
    camp = next((c for c in doc.get("campaigns", []) if c.get("id") == cid), None)
    if camp is None:
        return 404, {"error": "campaign not found"}
    if not (camp.get("description") or "").strip():
        return 400, {"error": "Describe the campaign first."}
    gen = camp.get("gen") or {}
    if gen.get("status") == "running" and time.time() - gen.get("ts", 0) < STALE_SECS:
        return 409, {"error": "Already generating."}
    _update(store, cid, lambda c: c.__setitem__("gen", {"status": "running", "startedAt": _now(), "ts": time.time()}))
    threading.Thread(target=_run, args=(store, cid), daemon=True).start()
    return 202, {"status": "running"}


def _accounts(data, camp=None):
    """Every named account as the MCP tools see it (full view), minus review-only fields; only the campaign's
    agencies when it is limited to some."""
    out = []
    scope = set((camp or {}).get("agencies") or [])
    for row in data.get("rows", []):
        if not (row.get("account") or "").strip() or (scope and row.get("agencyId") not in scope):
            continue
        v = mcp_server.view(data, row, full=True)
        for k in ("aiEditPendingReview", "abvMode", "stale", "daysSinceUpdate"):
            v.pop(k, None)
        out.append(v)
    return out


def _campaign_text(camp, settings):
    links = "\n".join(f"- {l.get('title') or l.get('url')}: {l.get('url')}" for l in camp.get("links") or [] if l.get("url"))
    n = int(camp.get("maxTargets") or settings.get("maxTargets") or 15)
    return (f"Campaign: {camp.get('name') or '(untitled)'}\n"
            f"When: {camp.get('date') or 'not given'}\nWhere: {camp.get('location') or 'not given'}\n"
            f"Description:\n{camp.get('description', '').strip()}\n\n"
            f"Campaign links:\n{links or '(none)'}\n\n"
            f"Return at most {n} targets.\n\nSignature for the emails:\n{settings.get('signature') or owner.FULL_NAME}\n\n"
            f"Today is {dt.date.today().isoformat()}.")


def _cost(usage):
    u = lambda k: getattr(usage, k, 0) or 0
    return round((u("input_tokens") * PRICE["input"] + u("output_tokens") * PRICE["output"]
                  + u("cache_creation_input_tokens") * PRICE["cache_write"] + u("cache_read_input_tokens") * PRICE["cache_read"]) / 1e6, 2)


def _run(store, cid):
    import anthropic
    try:
        data = store.get()
        doc = store.campaigns_get()
        camp = next(c for c in doc["campaigns"] if c.get("id") == cid)
        accounts = _accounts(data, camp)
        client = anthropic.Anthropic()
        with client.beta.messages.stream(
            model=MODEL,
            max_tokens=64000,
            betas=[FALLBACK_BETA],
            thinking={"type": "adaptive"},
            output_config={"effort": "high", "format": {"type": "json_schema", "schema": SCHEMA}},
            system=SYSTEM,
            messages=[{"role": "user", "content": [
                # the account data is the big, stable part: cache it so a regenerate within minutes costs less
                {"type": "text", "text": "Target accounts (JSON):\n" + json.dumps(accounts, ensure_ascii=False),
                 "cache_control": {"type": "ephemeral"}},
                {"type": "text", "text": _campaign_text(camp, doc.get("settings") or {})},
            ]}],
            fallbacks="default",
        ) as stream:
            msg = stream.get_final_message()
        if msg.stop_reason == "refusal":
            raise RuntimeError("The AI Assistant declined this request. Try rewording the campaign description.")
        if msg.stop_reason == "max_tokens":
            raise RuntimeError("The answer ran too long. Ask for fewer targets and try again.")
        text = next((b.text for b in msg.content if b.type == "text"), "")
        result = json.loads(text)
        ids = {a["id"]: a for a in accounts}

        def save(c):
            old = {t.get("accountId"): t for t in c.get("targets") or []}  # keep statuses Jeff already set
            targets = []
            for t in result.get("targets", []):
                if t.get("accountId") not in ids:
                    continue
                t["account"] = ids[t["accountId"]]["account"]
                t["section"] = ids[t["accountId"]]["section"]
                t["status"] = (old.get(t["accountId"]) or {}).get("status", "Not contacted")
                targets.append(t)
            c["summary"] = result.get("summary", "")
            c["targets"] = targets
            c["gen"] = {"status": "done", "at": _now(), "model": msg.model, "cost": _cost(msg.usage),
                        "accounts": len(accounts)}
        _update(store, cid, save)
    except Exception as e:  # report on the campaign; never crash the server
        if "anthropic" in sys.modules and isinstance(e, anthropic.AuthenticationError):
            err = "The API key was rejected. Check ANTHROPIC_API_KEY on the server."
        elif "anthropic" in sys.modules and isinstance(e, anthropic.RateLimitError):
            err = "Rate limited by the API. Try again in a minute."
        elif "anthropic" in sys.modules and isinstance(e, anthropic.APIStatusError):
            err = f"The API returned an error ({e.status_code}): {getattr(e, 'message', e)}"
        elif "anthropic" in sys.modules and isinstance(e, anthropic.APIConnectionError):
            err = "Couldn't reach the API. Try again."
        elif isinstance(e, json.JSONDecodeError):
            err = "The answer wasn't valid JSON. Try again."
        else:
            err = str(e) or e.__class__.__name__
        sys.stderr.write("campaign generate failed: %r\n" % e)
        try:
            _update(store, cid, lambda c: c.__setitem__("gen", {"status": "error", "at": _now(), "error": err[:500]}))
        except Exception as e2:
            sys.stderr.write("campaign error save failed: %r\n" % e2)
