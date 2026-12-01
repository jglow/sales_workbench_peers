"""Links between Jeff's Workbench and peers' copies. Each copy is separate (own data, own sign-in, own AI connector);
these are the only two things that cross, both keyed, both narrow:

On Jeff's copy (the upstream):
  TS_PEER_KEYS     comma-separated name:key pairs, one per peer, e.g. nicole:4f..,andre:9c.. (cf set-env; never in git)
  GET  /peer/catalog   Bearer <key> -> the ROM catalog and support rate (prices only: no ROMs, accounts or notes)
  POST /peer/feedback  Bearer <key>, {"text", "page"} -> appended to the feedback inbox (write-only; text only)

On a peer's copy:
  TS_UPSTREAM_URL  Jeff's app, e.g. https://sales.<apps domain>
  TS_UPSTREAM_KEY  this peer's key
  TS_UPSTREAM_NAME whose copy that is, as the pages name them (default Jeff)
  The catalog syncs at start and once a day (and POST /api/catalog/sync). The Feedback button posts to
  /api/feedback, which forwards the text upstream. Nothing on the peer's copy is ever readable from upstream.

Catalog merge: a product the peer hasn't edited since the last sync takes Jeff's new values. A field the peer has
edited that Jeff also changed is kept as the peer's and listed in settings.catalogConflicts, which the ROM page
offers to resolve. A product the peer deleted stays deleted.
"""
import hmac
import json
import os
import re
import sys
import threading
import time
import urllib.request

import products

PEER_KEYS = {}
for _pair in os.environ.get("TS_PEER_KEYS", "").split(","):
    _name, _, _key = _pair.strip().partition(":")
    if _name.strip() and len(_key.strip()) >= 16:
        PEER_KEYS[_key.strip()] = _name.strip()
UPSTREAM_URL = os.environ.get("TS_UPSTREAM_URL", "").strip().rstrip("/")
UPSTREAM_KEY = os.environ.get("TS_UPSTREAM_KEY", "").strip()
UPSTREAM_NAME = os.environ.get("TS_UPSTREAM_NAME", "").strip() or "Jeff"  # whose copy that is, in this copy's pages
UPSTREAM = bool(UPSTREAM_KEY and re.match(r"https://|http://(localhost|127\.0\.0\.1)[:/]", UPSTREAM_URL + "/"))  # https, or a local test

FIELDS = ("name", "sku", "description", "unit", "price", "minQty", "support", "offering", "tiers")
MAX_FEEDBACK = 4000
RATE = (20, 3600)  # feedback posts per peer per hour
_sent = {}
SYNC_EVERY = 24 * 3600


def peer_of(auth_header):
    """The peer's name for a valid "Bearer <key>", else None (constant-time compare against every key)."""
    tok = (auth_header or "")[7:].strip() if (auth_header or "").startswith("Bearer ") else ""
    found = None
    for key, name in PEER_KEYS.items():
        if tok and hmac.compare_digest(tok.encode(), key.encode()):
            found = name
    return found


def rate_ok(name):
    now = time.time()
    hits = [t for t in _sent.get(name, []) if t > now - RATE[1]]
    if len(hits) >= RATE[0]:
        _sent[name] = hits
        return False
    _sent[name] = hits + [now]
    return True


def catalog_payload(ndoc):
    s = ndoc.get("settings") or {}
    return {"productSet": products.NAME, "updatedAt": ndoc.get("updatedAt", ""),
            "catalog": [{k: p[k] for k in ("id",) + FIELDS if k in p} for p in s.get("catalog") or []],
            "support": s.get("support") or {}}


def feedback_entry(name, body):
    text = str((body or {}).get("text") or "").strip()[:MAX_FEEDBACK]
    page = str((body or {}).get("page") or "").strip()[:200]
    if not text:
        return None
    return {"id": "f%x" % int(time.time() * 1000), "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "from": name, "page": page, "text": text}


# ---------- peer side ----------
def _request(method, path, body=None):
    req = urllib.request.Request(UPSTREAM_URL + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + UPSTREAM_KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8") or "{}")


def send_feedback(text, page):
    return _request("POST", "/peer/feedback", {"text": text, "page": page})


def _same(a, b):
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def merge_catalog(ndoc, up):
    """Apply Jeff's catalog to this copy's napkin document in place. Returns a summary dict."""
    s = ndoc.setdefault("settings", {})
    cat = s.setdefault("catalog", [])
    last = s.setdefault("catalogUpstream", {})  # id -> Jeff's values at the last sync
    conflicts = {(c["id"], c["field"]): c for c in s.get("catalogConflicts") or []}
    mine = {p.get("id"): p for p in cat}
    added = updated = 0
    for u in up.get("catalog") or []:
        pid = u.get("id")
        if not pid:
            continue
        before = last.get(pid)
        p = mine.get(pid)
        if p is None:
            if before is None:  # new from Jeff
                cat.append({k: v for k, v in u.items()})
                added += 1
            # else: the peer deleted it; leave it deleted
        else:
            for f in FIELDS:
                if f not in u or _same(p.get(f), u[f]):
                    conflicts.pop((pid, f), None)
                    continue
                untouched = before is not None and _same(p.get(f), before.get(f))
                if untouched:
                    p[f] = u[f]
                    updated += 1
                    conflicts.pop((pid, f), None)
                elif before is None or not _same(before.get(f), u[f]):  # both changed it
                    conflicts[(pid, f)] = {"id": pid, "name": p.get("name") or u.get("name") or pid, "field": f,
                                           "yours": p.get(f), "jeffs": u[f]}
        last[pid] = {f: u.get(f) for f in FIELDS}
    sup = up.get("support") or {}
    if sup:
        before = last.get("_support")
        for f in ("label", "rate"):
            if f in sup and not _same((s.get("support") or {}).get(f), sup[f]):
                if before is not None and _same((s.get("support") or {}).get(f), before.get(f)):
                    s.setdefault("support", {})[f] = sup[f]
                    updated += 1
        last["_support"] = {f: sup.get(f) for f in ("label", "rate")}
    s["catalogConflicts"] = list(conflicts.values())
    s["catalogSyncedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return {"added": added, "updated": updated, "conflicts": len(conflicts)}


def sync_catalog(store):
    """Fetch Jeff's catalog and merge it into this copy's napkin document. Returns (status, summary)."""
    if not UPSTREAM:
        return 404, {"error": "no upstream configured (TS_UPSTREAM_URL, TS_UPSTREAM_KEY)"}
    try:
        up = _request("GET", "/peer/catalog")
    except Exception as e:
        return 502, {"error": "couldn't reach the upstream Workbench: %s" % e}
    if up.get("productSet") != products.NAME:
        return 409, {"error": "upstream sells the %s set; this copy is %s, so its prices don't apply" % (up.get("productSet"), products.NAME)}
    for _ in range(4):
        ndoc = store.napkin_get()
        summary = merge_catalog(ndoc, up)
        status, _ = store.napkin_put(ndoc, False)
        if status == 200:
            return 200, summary
        time.sleep(0.5)
    return 409, {"error": "the ROM page kept changing; try again"}


def start(store):
    """Peer copies: sync the catalog now and once a day, in the background."""
    if not UPSTREAM:
        return

    def loop():
        while True:
            status, summary = sync_catalog(store)
            print("Catalog sync from upstream: %s %s" % (status, summary), flush=True)
            time.sleep(SYNC_EVERY)
    threading.Thread(target=loop, daemon=True, name="catalog-sync").start()
