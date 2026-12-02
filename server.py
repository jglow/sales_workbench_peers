#!/usr/bin/env python3
"""Sales Targets — small web app for the target-account list.

Runs on the Mac Mini (data in data.json next to this file, rolling backups in
backups/) or on Tanzu Platform (data in a bound Postgres service, since app disks
there are wiped on restart). Python 3.9+; the Mac Mini needs only the standard
library, Postgres mode needs psycopg (requirements.txt).

Environment variables:
  PORT / TS_PORT  port to listen on       (PORT is set by Tanzu Platform; default 8787)
  TS_HOST         interface to bind       (default 0.0.0.0)
  TS_PASSWORD     require this password   (default: none)
  TS_USER         username for the password (default: the owner's first name in lower case, e.g. jeff)
  TS_OWNER_NAME, TS_OWNER_FULL_NAME, TS_TERRITORY  whose copy this is (see owner.py; default Jeff)
  TS_PRODUCTS     product set: tanzu (default) or vcf (see products.py)
  TS_HUB_URL, TS_APPS_MANAGER_URL, TS_COACH_APPS_MANAGER_URL  About-page links to this app on the platform (hidden if unset)
  DATABASE_URL    Postgres URL; otherwise a bound postgres service in VCAP_SERVICES;
                  otherwise data.json
  TS_ALLOWED_EMAILS  comma-separated emails allowed to sign in with SSO (full access)
  TS_VIEWER_EMAILS   comma-separated emails allowed in view-only; Admin → Sharing adds more
                     (settings.sharing.viewers). Viewers can't write anything, never get the
                     MCP connector, and with settings.sharing.hideDiary (default on) get the
                     Sales Diary without its text.
  TS_REDIRECT_URL    retire this copy: pages redirect there, saves are refused (410)
  TS_LOCAL        1 = the Mac app (local edition): listen on 127.0.0.1 only and refuse requests whose Host
                  isn't this machine (so no web page can reach it through DNS rebinding)
  TS_LAN          1 = with TS_LOCAL, also answer the home network (TS_HOST 0.0.0.0): other machines need
                  TS_PASSWORD (Basic auth); this Mac itself still needs none
  TS_DATA_DIR     where data.json and the other documents, attachments and change log live (default: next to this file)
  TS_BACKUP_DIR   where the rolling backups go (default: backups/ in the data folder), e.g. a folder in iCloud Drive

Single sign-on turns on when a p-identity (Tanzu SSO) service is bound (or TS_SSO_AUTH_DOMAIN,
TS_SSO_CLIENT_ID and TS_SSO_CLIENT_SECRET are set): browsers sign in with OIDC (authorization
code + PKCE) and get a signed 30-day session cookie. With SSO on, TS_PASSWORD still works as
Basic auth for scripts and the MCP server.

/mcp serves the mcp_server.py tools over MCP Streamable HTTP (JSON responses, no sessions) for
Claude's custom connector (claude.ai, Desktop, mobile). With SSO on, the app is also the OAuth
authorization server for it (DCR + PKCE, approval after SSO sign-in); without SSO, /mcp follows
the same rules as the rest of the app.
"""
import base64
import datetime as dt
import hashlib
import hmac
import json
import secrets
import time
import os
import re
import shutil
import socket
import sys
import threading
import urllib.parse
import urllib.request
from http import HTTPStatus

import campaigns
import commentary
import owner
import peers
import products
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
LOCAL = os.environ.get("TS_LOCAL", "").strip() == "1"


def _self_hosts():
    """Names this Mac may call itself: localhost, its host name and its Bonjour (.local) name."""
    names = {"127.0.0.1", "localhost", "::1", socket.gethostname().lower()}
    if LOCAL:
        try:
            import subprocess
            bonjour = subprocess.run(["scutil", "--get", "LocalHostName"], capture_output=True, text=True, timeout=3).stdout.strip()
            if bonjour:
                names.add(bonjour.lower() + ".local")
        except Exception:
            pass
    return names


SELF_HOSTS = _self_hosts()
LAN = LOCAL and os.environ.get("TS_LAN", "").strip() == "1" and bool(os.environ.get("TS_PASSWORD"))  # never open without one
DATA_DIR = Path(os.environ["TS_DATA_DIR"]).expanduser() if os.environ.get("TS_DATA_DIR", "").strip() else ROOT
DATA_DIR.mkdir(parents=True, exist_ok=True)


def static_build_id():
    """Hash of the page code, the same on every instance; open pages compare it to notice a deploy."""
    import hashlib
    h = hashlib.sha256()
    for p in sorted(STATIC.glob("*.*")):
        if p.suffix in (".html", ".js", ".css"):
            h.update(p.name.encode()); h.update(p.read_bytes())
    return h.hexdigest()[:12]


BUILD_ID = static_build_id()
DATA = DATA_DIR / "data.json"
SEED = ROOT / "seed-data.json"          # Jeff's accounts; a peer copy has none and starts from the empty seed
SEED_EMPTY = ROOT / "seed-empty.json"   # settings (sections, checklist, stages) with no accounts
NAPKIN = DATA_DIR / "napkin.json"            # Back of the Napkin: its own document, so napkin saves never
NAPKIN_SEED = ROOT / "napkin-seed.json"  # conflict with pipeline edits
CAMPAIGNS = DATA_DIR / "campaigns.json"      # Campaigns: their own document too (Postgres row 3)
CAMPAIGNS_SEED = {"version": 1, "updatedAt": "", "settings": {"signature": owner.FULL_NAME + "\nBroadcom", "maxTargets": 15}, "campaigns": []}
PROMPTS = DATA_DIR / "prompts.json"          # Research prompt library: its own document (Postgres row 4)
PROMPTS_SEED = ROOT / "prompts-seed.json"
INBOX = DATA_DIR / "inbox.json"              # feedback from peers' copies (peers.py; Postgres row 5)
INBOX_KEEP = 500
BACKUPS = Path(os.environ["TS_BACKUP_DIR"]).expanduser() if os.environ.get("TS_BACKUP_DIR", "").strip() else DATA_DIR / "backups"
KEEP_BACKUPS = 50
MAX_BODY = 5 * 1024 * 1024
MAX_FILE = 25 * 1024 * 1024          # account attachments (PDFs etc.), stored outside the JSON document
FILES = DATA_DIR / "files"               # FileStore attachments: <id> + <id>.json metadata
INLINE_TYPES = ("application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp")  # everything else downloads

PORT = int(os.environ.get("PORT") or os.environ.get("TS_PORT", "8787"))
HOST = os.environ.get("TS_HOST", "127.0.0.1" if LOCAL and not LAN else "0.0.0.0")
USER = os.environ.get("TS_USER", "").strip() or owner.NAME.lower()
PASSWORD = os.environ.get("TS_PASSWORD", "")
REDIRECT = os.environ.get("TS_REDIRECT_URL", "").rstrip("/")  # retired copy: send everyone to the new home

def now_iso():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_seed():
    if SEED.exists():
        with SEED.open(encoding="utf-8") as f:
            return json.load(f)
    with SEED_EMPTY.open(encoding="utf-8") as f:
        return products.localize_seed(json.load(f))


def load_napkin_seed():
    """Jeff's catalog seeds his copy; a peer's copy starts with none and gets prices from upstream (peers.py)."""
    if not NAPKIN_SEED.exists():
        return {"version": 1, "updatedAt": "", "napkins": [], "settings": {
            "titlePrefix": "ROM for", "subtitle": owner.NAME + "\u2019s 100% unapproved guesstimate",
            "catalog": [], "support": {"label": "CONUS support", "rate": 10}}}
    with NAPKIN_SEED.open(encoding="utf-8") as f:
        return owner.personalize_all(json.load(f))


def load_prompts_seed():
    with PROMPTS_SEED.open(encoding="utf-8") as f:
        return owner.personalize_all(json.load(f))


# ---------- storage ----------
# Both stores hold the whole document; put() applies the optimistic version check:
# it returns (200, {version, updatedAt}) or (409, {error, current}).
# Every save also appends a field-level change log (who changed what), kept CHANGE_DAYS days.
# Typing autosaves often, so a change to the same field by the same source within
# COALESCE_SECS updates the previous entry instead of adding one.
CHANGE_DAYS = 180
CHANGE_CAP = 2000  # entries returned when fields are skipped (the heat map reads 180 days of edits)
COALESCE_SECS = 600
CHANGES = DATA_DIR / "changes.json"
SPENT = {}  # FileStore's one-time OAuth ids (Postgres keeps them in ts_spent)


def _names(doc, key):
    return {x.get("id"): x.get("name") or x.get("label") or "" for x in (doc.get("settings") or {}).get(key) or []}


# Renewal & forecast values (= MOTIONS / FORECASTS / SENTIMENTS / PLAY_STATUS in app.js), as labels in the change log
CHOICE_LABELS = {
    "motion": {"prospect": "Prospect", "renewal": "Renewal", "out": "Qualified out"},
    "forecast": {"pipeline": "Pipeline", "best": "Upside", "commit": "Committed", "closed": "Closed", "lost": "Expected Lost", "invalid": "Invalid"},  # Broadcom's "Sales Stage"
    "sentiment": {"positive": "Broadly positive", "mixed": "Mixed / challenged", "churn": "Challenged / churn"},
}
REVIEW_TEXT_KEYS = ("name", "org", "targetClose", "type", "abv", "term", "product", "current", "pain", "why", "impact",
                    "criteria", "path", "competition", "risks")  # = review.js / mcp_server.REVIEW_TEXT
REVIEW_ROW_KEYS = {"stakeholders": ("group", "name", "title", "status"), "steps": ("date", "action", "cust", "bcm", "status")}
PLAY_STATUS_LABELS = {"opp": "Opportunity", "landed": "Landed", "white": "Whitespace", "lost": "Lost / at risk"}


def _field_text(doc, row, field):
    v = row.get(field)
    if field == "agency":  # the account's agency (parent), by name
        return next((a.get("name") or "" for a in doc.get("agencies") or [] if a.get("id") == row.get("agencyId")), row.get("agencyId") or "")
    if field in CHOICE_LABELS:
        return CHOICE_LABELS[field].get(v, v or "")
    if field == "renewal":  # VCF ELA renewal: month and size
        return " ".join(x for x in (row.get("renewalDate") or "", row.get("renewalSize") or "") if x)
    if field == "plays":  # status per solution play, as "Play: Status" lines
        names = _names(doc, "plays")
        amounts = row.get("playAbv") or {}
        return "\n".join(f"{names.get(k, k)}: " + " ".join(x for x in (PLAY_STATUS_LABELS.get((v or {}).get(k), (v or {}).get(k) or ""), amounts.get(k, "")) if x)
                         for k in list(dict.fromkeys([*(v or {}), *amounts])) if (v or {}).get(k) or amounts.get(k))
    if field == "offerings":
        return ", ".join(k for k in OFFERING_KEYS if (v or {}).get(k))
    if field == "checks":
        labels = _names(doc, "checklist")
        return ", ".join(labels.get(i, i) for i in v or [])
    if field == "section":
        return _names(doc, "sections").get(v, v or "")
    if field == "stage":
        return _names(doc, "stages").get(v, v or "")
    if field == "removal":
        return (v or {}).get("reason", "") if v else ""
    if field == "latest":
        return (v or {}).get("text", "")[:300] if v else ""
    if field == "links":  # Links & files, as "title <url or file name>" lines
        return "\n".join(f"{x.get('title', '')} <{x.get('url') or x.get('name', '')}>" for x in (row.get("links") or []))
    if field == "narrative":  # the Account Narrative headings, as "key: text" lines
        secs = (row.get("narrative") or {}).get("sections") or {}
        return "\n".join(f"{k}: {(x or {}).get('text', '').strip()}" for k, x in secs.items() if (x or {}).get("text", "").strip())
    if field == "review":  # Opportunity review (review.js), as "key: value" lines; rows as "a | b | c"
        r = v or {}
        out = []
        for k in REVIEW_TEXT_KEYS:
            if str(r.get(k) or "").strip():
                out.append(f"{k}: {str(r[k]).strip()}")
        for k in ("stakeholders", "steps"):
            for x in r.get(k) or []:
                out.append(f"{k}: " + " | ".join(str(x.get(c) or "") for c in REVIEW_ROW_KEYS[k]))
        rag = r.get("rag") or {}
        if any(rag.values()):
            out.append("rag: " + ", ".join(f"{k} {c}" for k, c in rag.items() if c))
        return "\n".join(out)
    if field == "diary":  # Sales Diary entries, newest first
        d = [e for _, e in sorted(enumerate((row.get("narrative") or {}).get("diary") or []), key=lambda x: (x[1].get("at", ""), x[0]), reverse=True)]
        return "\n".join(f"{e.get('at', '')} ({e.get('by', '')}): {e.get('text', '')}" for e in d)
    return "" if v is None else str(v)


# ---------- Back of the Napkin drives the pipeline ----------
# An account with a linked napkin (napkin.accountId = row id) takes its ABV and products from that napkin;
# with several, the one Jeff made the default (row.defaultNapkinId) wins, else the most recently edited one
# (same rule as drivingNapkin in napkin.js). Applied on every pipeline save (web, AI, script) and
# after every napkin save, so the two can't drift. Mirrors napkin.js: line total = price × (1 − discount%) ×
# max(qty, minQty) unless the line has a fixed total; plus the support rate on lines with support.
OFFERING_KEYS = products.KEYS  # this copy's product set (products.py; TS_PRODUCTS), = window.TS_PRODUCTS in the pages


def _num(v):
    try:
        n = float(str("" if v is None else v).replace(",", ""))
    except ValueError:
        return 0.0
    return n if n == n and n not in (float("inf"), float("-inf")) else 0.0


def napkin_rough(ndoc, n):
    """(total, offering keys, dollars by offering key) for one napkin, as the napkin page computes them.
    Each line's support charge counts toward its own product; lines with no product go under "other"."""
    settings = ndoc.get("settings") or {}
    catalog = {p.get("id"): p for p in settings.get("catalog") or []}
    rate = _num((settings.get("support") or {}).get("rate", 10))
    subtotal = supported = 0.0
    keys = set()
    lines = []
    for line in n.get("lines") or []:
        prod = catalog.get(line.get("productId")) or {}
        if line.get("total") is not None:
            t = _num(line.get("total"))
        else:
            disc = min(100.0, max(0.0, _num(line.get("discount"))))
            t = _num(line.get("price")) * (1 - disc / 100) * max(_num(line.get("qty")), _num(line.get("minQty")))
        subtotal += t
        sup = line.get("support")
        on = bool(sup) if sup is not None else prod.get("support") is not False
        if on:
            supported += t
        k = line.get("offering") if line.get("offering") is not None else prod.get("offering")
        if k:
            keys.add(k)
        lines.append((k or "other", t, on))
    with_support = n.get("includeSupport") is not False
    support = supported * rate / 100 if with_support else 0.0
    by = {}
    for k, t, on in lines:
        by[k] = by.get(k, 0.0) + t * (1 + rate / 100 if on and with_support else 1)
    by = {k: int(round(v)) for k, v in by.items() if round(v)}
    return subtotal + support, [k for k in OFFERING_KEYS if k in keys], by


def apply_napkins(doc, ndoc):
    """Set ABV/products on napkin-linked rows (row.napkinId = the driving napkin). True if anything changed."""
    edited = lambda n: n.get("editedAt") or n.get("updatedAt") or ""  # editedAt: ISO time of the last edit
    linked = {}
    for n in (ndoc or {}).get("napkins") or []:
        if n.get("accountId"):
            linked.setdefault(n["accountId"], []).append(n)
    changed = False
    for row in doc.get("rows") or []:
        mine = linked.get(row.get("id")) or []
        n = next((x for x in mine if x.get("id") == row.get("defaultNapkinId")), None)
        if n is None and row.pop("defaultNapkinId", None) is not None:  # that ROM was deleted or moved
            changed = True
        n = n or max(mine, key=edited, default=None)
        if not n:
            if row.pop("napkinId", None) is not None:
                changed = True
            if row.pop("abvByProduct", None) is not None:
                changed = True
            continue
        total, keys, by = napkin_rough(ndoc, n)
        if row.get("abvByProduct") != by:  # the ROM's exact split, for the pipeline-by-product view
            row["abvByProduct"] = by
            changed = True
        want = {"abv": "$" + format(int(round(total)), ","), "offerings": {k: k in keys for k in OFFERING_KEYS}, "napkinId": n.get("id")}
        have_offerings = {k: bool((row.get("offerings") or {}).get(k)) for k in OFFERING_KEYS}
        if row.get("abv") != want["abv"] or have_offerings != want["offerings"]:
            row["touchedAt"] = dt.date.today().isoformat()
        if row.get("abv") != want["abv"] or have_offerings != want["offerings"] or row.get("napkinId") != want["napkinId"]:
            row.update(want)
            changed = True
        row.pop("abvAuto", None)
    return changed


def save_pipeline(incoming, force, source):
    """Every pipeline write goes through here, so napkin-linked rows always match their napkin."""
    try:
        apply_napkins(incoming, STORE.napkin_get())
    except Exception as e:  # never block a save over the napkin doc
        sys.stderr.write("napkin sync skipped: %r\n" % e)
    _viewers[0] = 0.0  # Admin → Sharing may have changed
    return STORE.put(incoming, force, source)


def set_default_napkin(account_id, napkin_id):
    """Make one of an account's linked napkins the one that sets its ABV (POST /api/rom-default, from the ROM page)."""
    if not any(n.get("id") == napkin_id and n.get("accountId") == account_id for n in STORE.napkin_get().get("napkins") or []):
        return 400, {"error": "that ROM isn't linked to that account"}
    for _ in range(3):
        doc = STORE.get()
        row = next((r for r in doc.get("rows") or [] if r.get("id") == account_id), None)
        if row is None:
            return 404, {"error": "account not found"}
        row["defaultNapkinId"] = napkin_id
        status, payload = save_pipeline(doc, False, "Napkin")
        if status != 409:
            return status, payload
    return 409, {"error": "the pipeline kept changing; try again"}


def auto_save(fn):
    """Load the pipeline, apply fn, save it as the automatic commentary writer (change-log source "Auto"); retry on conflict."""
    for _ in range(4):
        doc = STORE.get()
        result = fn(doc)
        if not result:
            return 0
        if save_pipeline(doc, False, commentary.SOURCE)[0] == 200:
            return result
        time.sleep(0.5)
    return 0


def sync_from_napkins():
    """After a napkin save: push its totals/products into the pipeline (retries if a save lands meanwhile)."""
    for _ in range(3):
        doc = STORE.get()
        if not apply_napkins(doc, STORE.napkin_get()):
            return
        if STORE.put(doc, False, "Napkin")[0] == 200:
            return


TRACKED = ("account", "section", "stage", "useCase", "quarter", "abv", "opps", "offerings", "checks", "commentary",
           "removal", "latest", "narrative", "diary", "links", "motion", "forecast", "sentiment", "renewal", "isgEar", "isgArr", "plays",
           "review", "agency")
AGENCY_TRACKED = ("name", "short", "latest", "narrative", "diary", "links")  # an agency's own fields (doc.agencies)


def diff_docs(old, new):
    """Field-level differences between two documents: [{rowId, account, field, old, new}]."""
    out = []
    before = {r.get("id"): r for r in old.get("rows") or []}
    after = {r.get("id"): r for r in new.get("rows") or []}
    was_archived = {r.get("id") for r in old.get("archived") or []}
    now_archived = {r.get("id"): r for r in new.get("archived") or []}
    for rid, r in after.items():
        if rid not in before:
            restored = rid in was_archived
            out.append({"rowId": rid, "account": r.get("account", ""), "field": "restored" if restored else "added",
                        "old": "Archived" if restored else "", "new": _field_text(new, r, "section")})
            continue
        for f in TRACKED:
            a, b = _field_text(old, before[rid], f), _field_text(new, r, f)
            if a != b:
                out.append({"rowId": rid, "account": r.get("account") or before[rid].get("account", ""), "field": f,
                            "old": a[:2000], "new": b[:2000]})
    for rid, r in before.items():
        if rid not in after:
            if rid in now_archived:  # archived: kept in doc.archived, restorable
                reason = (now_archived[rid].get("archived") or {}).get("reason") or ""
                out.append({"rowId": rid, "account": r.get("account", ""), "field": "archived",
                            "old": _field_text(old, r, "section"), "new": ("Archived: " + reason if reason else "Archived")[:2000]})
            else:
                out.append({"rowId": rid, "account": r.get("account", ""), "field": "deleted",
                            "old": _field_text(old, r, "section"), "new": ""})
    # agencies (the parents accounts are grouped under): logged like accounts, rowId = the agency's id
    before = {a.get("id"): a for a in old.get("agencies") or []}
    after = {a.get("id"): a for a in new.get("agencies") or []}
    for aid, a in after.items():
        name = (a.get("name") or "") + " (agency)"
        if aid not in before:
            out.append({"rowId": aid, "account": name, "field": "added", "old": "", "new": "Agencies"})
            continue
        for f in AGENCY_TRACKED:
            x, y = _field_text(old, before[aid], f), _field_text(new, a, f)
            if x != y:
                out.append({"rowId": aid, "account": name, "field": "agency " + f if f in ("name", "short") else f,
                            "old": x[:2000], "new": y[:2000]})
    for aid, a in before.items():
        if aid not in after:
            out.append({"rowId": aid, "account": (a.get("name") or "") + " (agency)", "field": "deleted", "old": "Agencies", "new": ""})
    if json.dumps(old.get("settings"), sort_keys=True) != json.dumps(new.get("settings"), sort_keys=True):
        out.append({"rowId": "", "account": "", "field": "settings", "old": "", "new": ""})
    return out


def merges_into(prev, e, source, now):
    """Quick successive edits of one field by one source update the previous entry."""
    return (prev is not None and prev["source"] == source and e["field"] not in ("added", "deleted", "archived", "restored", "settings")
            and now - prev["ts"] < COALESCE_SECS)


def merge_changes(log, entries, source, now):
    """Append entries to log (a list, oldest first)."""
    for e in entries:
        prev = next((x for x in reversed(log) if x["rowId"] == e["rowId"] and x["field"] == e["field"]), None)
        if merges_into(prev, e, source, now):
            prev.update(new=e["new"], ts=now, at=now_iso(), account=e["account"])
        else:
            log.append(dict(e, source=source, ts=now, at=now_iso()))


class FileStore:
    """data.json next to this file, previous versions in backups/ (Mac Mini)."""

    def __init__(self):
        self._lock = threading.Lock()

    def describe(self):
        return "Data file:     %s" % DATA

    def _load(self):
        if not DATA.exists():
            DATA.write_text(json.dumps(load_seed(), indent=1, ensure_ascii=False), encoding="utf-8")
        with DATA.open(encoding="utf-8") as f:
            return json.load(f)

    def get(self):
        with self._lock:
            return self._load()

    def _log(self):
        try:
            with CHANGES.open(encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return []

    def put(self, incoming, force, source="web"):
        with self._lock:
            current = self._load()
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            BACKUPS.mkdir(parents=True, exist_ok=True)
            stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            shutil.copyfile(DATA, BACKUPS / f"data-{stamp}.json")
            for p in sorted(BACKUPS.glob("data-*.json"))[:-KEEP_BACKUPS]:
                p.unlink()
            tmp = DATA.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(incoming, f, ensure_ascii=False, indent=1)
            os.replace(tmp, DATA)
            entries = diff_docs(current, incoming)
            if entries:
                now = time.time()
                log = [x for x in self._log() if x["ts"] > now - CHANGE_DAYS * 86400]
                merge_changes(log, entries, source, now)
                tmp = CHANGES.with_suffix(".json.tmp")
                with tmp.open("w", encoding="utf-8") as f:
                    json.dump(log, f, ensure_ascii=False)
                os.replace(tmp, CHANGES)
            return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def file_put(self, row_id, name, mime, data):
        fid = secrets.token_urlsafe(12)
        FILES.mkdir(exist_ok=True)
        (FILES / fid).write_bytes(data)
        meta = {"id": fid, "rowId": row_id, "name": name, "mime": mime, "size": len(data), "at": now_iso()}
        (FILES / f"{fid}.json").write_text(json.dumps(meta), encoding="utf-8")
        return meta

    def file_get(self, fid):
        p, m = FILES / fid, FILES / f"{fid}.json"
        if not (fid.replace("-", "").replace("_", "").isalnum() and p.exists() and m.exists()):
            return None
        return json.loads(m.read_text(encoding="utf-8")), p.read_bytes()

    def file_delete(self, fid):
        if fid.replace("-", "").replace("_", "").isalnum():
            for p in (FILES / fid, FILES / f"{fid}.json"):
                if p.exists():
                    p.unlink()

    def campaigns_get(self):
        with self._lock:
            if not CAMPAIGNS.exists():
                CAMPAIGNS.write_text(json.dumps(CAMPAIGNS_SEED), encoding="utf-8")
            with CAMPAIGNS.open(encoding="utf-8") as f:
                return json.load(f)

    def campaigns_put(self, incoming, force):
        current = self.campaigns_get()
        with self._lock:
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            BACKUPS.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(CAMPAIGNS, BACKUPS / f"campaigns-{dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')}.json")
            for p in sorted(BACKUPS.glob("campaigns-*.json"))[:-KEEP_BACKUPS]:
                p.unlink()
            tmp = CAMPAIGNS.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(incoming, f, ensure_ascii=False, indent=1)
            os.replace(tmp, CAMPAIGNS)
            return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def prompts_get(self):
        with self._lock:
            if not PROMPTS.exists():
                PROMPTS.write_text(json.dumps(load_prompts_seed(), indent=1, ensure_ascii=False), encoding="utf-8")
            with PROMPTS.open(encoding="utf-8") as f:
                return json.load(f)

    def prompts_put(self, incoming, force):
        current = self.prompts_get()
        with self._lock:
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            BACKUPS.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(PROMPTS, BACKUPS / f"prompts-{dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')}.json")
            for p in sorted(BACKUPS.glob("prompts-*.json"))[:-KEEP_BACKUPS]:
                p.unlink()
            tmp = PROMPTS.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(incoming, f, ensure_ascii=False, indent=1)
            os.replace(tmp, PROMPTS)
            return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def inbox_get(self):
        with self._lock:
            if not INBOX.exists():
                return {"items": []}
            with INBOX.open(encoding="utf-8") as f:
                return json.load(f)

    def inbox_add(self, entry):
        doc = self.inbox_get()
        with self._lock:
            doc["items"] = (doc.get("items") or [])[-(INBOX_KEEP - 1):] + [entry]
            tmp = INBOX.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(doc, f, ensure_ascii=False, indent=1)
            os.replace(tmp, INBOX)

    def inbox_mark(self, item_id, done):
        doc = self.inbox_get()
        with self._lock:
            hit = [i for i in doc.get("items") or [] if i.get("id") == item_id]
            for i in hit:
                i["done"] = bool(done)
            tmp = INBOX.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(doc, f, ensure_ascii=False, indent=1)
            os.replace(tmp, INBOX)
        return bool(hit)

    def napkin_get(self):
        with self._lock:
            if not NAPKIN.exists():
                NAPKIN.write_text(json.dumps(load_napkin_seed(), indent=1, ensure_ascii=False), encoding="utf-8")
            with NAPKIN.open(encoding="utf-8") as f:
                return json.load(f)

    def napkin_put(self, incoming, force):
        current = self.napkin_get()
        with self._lock:
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            BACKUPS.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(NAPKIN, BACKUPS / f"napkin-{dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f')}.json")
            for p in sorted(BACKUPS.glob("napkin-*.json"))[:-KEEP_BACKUPS]:
                p.unlink()
            tmp = NAPKIN.with_suffix(".json.tmp")
            with tmp.open("w", encoding="utf-8") as f:
                json.dump(incoming, f, ensure_ascii=False, indent=1)
            os.replace(tmp, NAPKIN)
            return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def changes(self, days, row_id=None, skip=()):
        with self._lock:
            cutoff = time.time() - days * 86400
            log = [x for x in self._log() if x["ts"] > cutoff and (not row_id or x["rowId"] == row_id) and x["field"] not in skip]
        return list(reversed(log))[:CHANGE_CAP if skip else 500]

    def spend(self, jti, exp):
        with self._lock:
            now = time.time()
            for k in [k for k, e in SPENT.items() if e < now]:
                del SPENT[k]
            if jti in SPENT:
                return False
            SPENT[jti] = exp
            return True


class PgStore:
    """One-row document table, the last KEEP_BACKUPS versions, the change log, and spent OAuth ids (Tanzu).

    The tables are tiny, so default autovacuum (waits for ~50 dead rows) leaves them half dead after
    every save and trips Tanzu Hub's dead-tuple ratio alert. They are set to autovacuum on any dead
    row, and the app also VACUUMs them VACUUM_DELAY seconds after a write.
    """

    TABLES = ("ts_doc", "ts_backup", "ts_change", "ts_spent", "ts_napkin_backup", "ts_file", "ts_campaign_backup", "ts_prompt_backup")
    VACUUM_DELAY = 30

    def __init__(self, url):
        import psycopg
        from psycopg.types.json import Jsonb
        self._psycopg, self._Jsonb, self._url = psycopg, Jsonb, url
        self._vac_lock, self._vac_timer = threading.Lock(), None
        with self._connect() as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS ts_doc (id int PRIMARY KEY, data jsonb NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS ts_backup (id bigserial PRIMARY KEY,"
                         " saved_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL)")
            conn.execute("CREATE TABLE IF NOT EXISTS ts_change (id bigserial PRIMARY KEY, ts double precision NOT NULL,"
                         " entry jsonb NOT NULL)")
            conn.execute("CREATE INDEX IF NOT EXISTS ts_change_ts ON ts_change (ts)")
            conn.execute("CREATE TABLE IF NOT EXISTS ts_spent (jti text PRIMARY KEY, exp double precision NOT NULL)")
            conn.execute("INSERT INTO ts_doc (id, data) VALUES (1, %s) ON CONFLICT (id) DO NOTHING",
                         (self._Jsonb(load_seed()),))
            # Back of the Napkin lives in row 2, with its own backups
            conn.execute("CREATE TABLE IF NOT EXISTS ts_napkin_backup (id bigserial PRIMARY KEY,"
                         " saved_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL)")
            conn.execute("INSERT INTO ts_doc (id, data) VALUES (2, %s) ON CONFLICT (id) DO NOTHING",
                         (self._Jsonb(load_napkin_seed()),))
            # Campaigns live in row 3, with their own backups
            conn.execute("CREATE TABLE IF NOT EXISTS ts_campaign_backup (id bigserial PRIMARY KEY,"
                         " saved_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL)")
            conn.execute("INSERT INTO ts_doc (id, data) VALUES (3, %s) ON CONFLICT (id) DO NOTHING", (self._Jsonb(CAMPAIGNS_SEED),))
            # the research prompt library lives in row 4, with its own backups
            conn.execute("CREATE TABLE IF NOT EXISTS ts_prompt_backup (id bigserial PRIMARY KEY,"
                         " saved_at timestamptz NOT NULL DEFAULT now(), data jsonb NOT NULL)")
            conn.execute("INSERT INTO ts_doc (id, data) VALUES (4, %s) ON CONFLICT (id) DO NOTHING", (self._Jsonb(load_prompts_seed()),))
            # feedback from peers' copies lives in row 5 (peers.py)
            conn.execute("INSERT INTO ts_doc (id, data) VALUES (5, %s) ON CONFLICT (id) DO NOTHING", (self._Jsonb({"items": []}),))
            # account attachments
            conn.execute("CREATE TABLE IF NOT EXISTS ts_file (id text PRIMARY KEY, row_id text NOT NULL, name text NOT NULL,"
                         " mime text NOT NULL, size int NOT NULL, created timestamptz NOT NULL DEFAULT now(), data bytea NOT NULL)")
        for table in self.TABLES:
            try:
                with self._connect() as conn:
                    conn.execute("ALTER TABLE %s SET (autovacuum_vacuum_threshold = 0, autovacuum_vacuum_scale_factor = 0,"
                                 " toast.autovacuum_vacuum_threshold = 0, toast.autovacuum_vacuum_scale_factor = 0)" % table)
            except Exception as e:  # not the owner, etc.; the app-side VACUUM still runs
                print("autovacuum settings for %s not applied: %s" % (table, e), flush=True)
        self._vacuum()

    def _connect(self, **kw):
        return self._psycopg.connect(self._url, connect_timeout=10, **kw)

    def _vacuum_soon(self):
        with self._vac_lock:
            if self._vac_timer is None:
                self._vac_timer = threading.Timer(self.VACUUM_DELAY, self._vacuum)
                self._vac_timer.daemon = True
                self._vac_timer.start()

    def _vacuum(self):
        with self._vac_lock:
            self._vac_timer = None
        try:
            with self._connect(autocommit=True) as conn:  # VACUUM can't run inside a transaction
                conn.execute("VACUUM " + ", ".join(self.TABLES))
        except Exception as e:
            print("vacuum failed: %s" % e, flush=True)

    def describe(self):
        u = urllib.parse.urlsplit(self._url)
        return "Data:          Postgres %s%s" % (u.hostname, u.path)

    def get(self):
        with self._connect() as conn:
            return conn.execute("SELECT data FROM ts_doc WHERE id = 1").fetchone()[0]

    def put(self, incoming, force, source="web"):
        result = self._put(incoming, force, source)
        if result[0] == 200:
            self._vacuum_soon()
        return result

    def _put(self, incoming, force, source):
        with self._connect() as conn:  # one transaction; row lock serializes concurrent saves
            current = conn.execute("SELECT data FROM ts_doc WHERE id = 1 FOR UPDATE").fetchone()[0]
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            conn.execute("INSERT INTO ts_backup (data) VALUES (%s)", (self._Jsonb(current),))
            conn.execute("DELETE FROM ts_backup WHERE id NOT IN"
                         " (SELECT id FROM ts_backup ORDER BY id DESC LIMIT %s)", (KEEP_BACKUPS,))
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 1", (self._Jsonb(incoming),))
            entries = diff_docs(current, incoming)
            if entries:
                now = time.time()
                for e in entries:
                    hit = conn.execute("SELECT id, entry FROM ts_change WHERE ts > %s AND entry->>'rowId' = %s"
                                       " AND entry->>'field' = %s ORDER BY id DESC LIMIT 1",
                                       (now - COALESCE_SECS, e["rowId"], e["field"])).fetchone()
                    if hit and merges_into(hit[1], e, source, now):
                        merged = dict(hit[1], new=e["new"], ts=now, at=now_iso(), account=e["account"])
                        conn.execute("UPDATE ts_change SET ts = %s, entry = %s WHERE id = %s", (now, self._Jsonb(merged), hit[0]))
                    else:
                        conn.execute("INSERT INTO ts_change (ts, entry) VALUES (%s, %s)",
                                     (now, self._Jsonb(dict(e, source=source, ts=now, at=now_iso()))))
                conn.execute("DELETE FROM ts_change WHERE ts < %s", (now - CHANGE_DAYS * 86400,))
            return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def campaigns_get(self):
        with self._connect() as conn:
            return conn.execute("SELECT data FROM ts_doc WHERE id = 3").fetchone()[0]

    def campaigns_put(self, incoming, force):
        with self._connect() as conn:
            current = conn.execute("SELECT data FROM ts_doc WHERE id = 3 FOR UPDATE").fetchone()[0]
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            conn.execute("INSERT INTO ts_campaign_backup (data) VALUES (%s)", (self._Jsonb(current),))
            conn.execute("DELETE FROM ts_campaign_backup WHERE id NOT IN"
                         " (SELECT id FROM ts_campaign_backup ORDER BY id DESC LIMIT %s)", (KEEP_BACKUPS,))
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 3", (self._Jsonb(incoming),))
        self._vacuum_soon()
        return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def prompts_get(self):
        with self._connect() as conn:
            return conn.execute("SELECT data FROM ts_doc WHERE id = 4").fetchone()[0]

    def inbox_get(self):
        with self._connect() as conn:
            return conn.execute("SELECT data FROM ts_doc WHERE id = 5").fetchone()[0]

    def inbox_add(self, entry):
        with self._connect() as conn:
            doc = conn.execute("SELECT data FROM ts_doc WHERE id = 5 FOR UPDATE").fetchone()[0]
            doc["items"] = (doc.get("items") or [])[-(INBOX_KEEP - 1):] + [entry]
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 5", (self._Jsonb(doc),))
        self._vacuum_soon()

    def inbox_mark(self, item_id, done):
        with self._connect() as conn:
            doc = conn.execute("SELECT data FROM ts_doc WHERE id = 5 FOR UPDATE").fetchone()[0]
            hit = [i for i in doc.get("items") or [] if i.get("id") == item_id]
            for i in hit:
                i["done"] = bool(done)
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 5", (self._Jsonb(doc),))
        return bool(hit)

    def prompts_put(self, incoming, force):
        with self._connect() as conn:
            current = conn.execute("SELECT data FROM ts_doc WHERE id = 4 FOR UPDATE").fetchone()[0]
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            conn.execute("INSERT INTO ts_prompt_backup (data) VALUES (%s)", (self._Jsonb(current),))
            conn.execute("DELETE FROM ts_prompt_backup WHERE id NOT IN"
                         " (SELECT id FROM ts_prompt_backup ORDER BY id DESC LIMIT %s)", (KEEP_BACKUPS,))
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 4", (self._Jsonb(incoming),))
        self._vacuum_soon()
        return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def file_put(self, row_id, name, mime, data):
        fid = secrets.token_urlsafe(12)
        with self._connect() as conn:
            conn.execute("INSERT INTO ts_file (id, row_id, name, mime, size, data) VALUES (%s, %s, %s, %s, %s, %s)",
                         (fid, row_id, name, mime, len(data), data))
        return {"id": fid, "rowId": row_id, "name": name, "mime": mime, "size": len(data), "at": now_iso()}

    def file_get(self, fid):
        with self._connect() as conn:
            r = conn.execute("SELECT row_id, name, mime, size, data FROM ts_file WHERE id = %s", (fid,)).fetchone()
        if not r:
            return None
        return {"id": fid, "rowId": r[0], "name": r[1], "mime": r[2], "size": r[3]}, bytes(r[4])

    def file_delete(self, fid):
        with self._connect() as conn:
            conn.execute("DELETE FROM ts_file WHERE id = %s", (fid,))
        self._vacuum_soon()

    def napkin_get(self):
        with self._connect() as conn:
            return conn.execute("SELECT data FROM ts_doc WHERE id = 2").fetchone()[0]

    def napkin_put(self, incoming, force):
        with self._connect() as conn:
            current = conn.execute("SELECT data FROM ts_doc WHERE id = 2 FOR UPDATE").fetchone()[0]
            if not force and incoming.get("version") != current.get("version"):
                return 409, {"error": "conflict", "current": current}
            incoming["version"] = int(current.get("version", 0)) + 1
            incoming["updatedAt"] = now_iso()
            conn.execute("INSERT INTO ts_napkin_backup (data) VALUES (%s)", (self._Jsonb(current),))
            conn.execute("DELETE FROM ts_napkin_backup WHERE id NOT IN"
                         " (SELECT id FROM ts_napkin_backup ORDER BY id DESC LIMIT %s)", (KEEP_BACKUPS,))
            conn.execute("UPDATE ts_doc SET data = %s WHERE id = 2", (self._Jsonb(incoming),))
        self._vacuum_soon()
        return 200, {"version": incoming["version"], "updatedAt": incoming["updatedAt"]}

    def changes(self, days, row_id=None, skip=()):
        with self._connect() as conn:
            rows = conn.execute("SELECT entry FROM ts_change WHERE ts > %s AND NOT (coalesce(entry->>'field', '') = ANY(%s::text[]))"
                                " ORDER BY id DESC LIMIT 2000", (time.time() - days * 86400, list(skip))).fetchall()
        return [e for (e,) in rows if not row_id or e["rowId"] == row_id][:CHANGE_CAP if skip else 500]

    def spend(self, jti, exp):
        self._vacuum_soon()
        with self._connect() as conn:
            conn.execute("DELETE FROM ts_spent WHERE exp < %s", (time.time(),))
            return conn.execute("INSERT INTO ts_spent (jti, exp) VALUES (%s, %s) ON CONFLICT DO NOTHING RETURNING jti",
                                (jti, exp)).fetchone() is not None


def html_escape(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;").replace('"', "&quot;")


def postgres_url():
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    for services in json.loads(os.environ.get("VCAP_SERVICES") or "{}").values():
        for svc in services:
            if svc.get("label") == "postgres" or "postgres" in (svc.get("tags") or []):
                c = svc.get("credentials") or {}
                if c.get("uri"):
                    return c["uri"]
                q = urllib.parse.quote
                return "postgresql://%s:%s@%s:%s/%s" % (q(c["user"], safe=""), q(c["password"], safe=""),
                                                        c.get("primary_host") or c["hosts"][0], c.get("port", 5432), c["db"])
    return None


STORE = None


# App icons served without sign-in (just the logo); iOS also probes the root apple-touch-icon names.
PUBLIC_ICONS = {p: p for p in ("/favicon.ico", "/brand/logo.svg", "/brand/logo-32.png", "/brand/logo-192.png", "/brand/logo-512.png",
                               "/brand/apple-touch-icon.png", "/manifest.webmanifest")}  # + the home-screen manifest
PUBLIC_ICONS.update({"/apple-touch-icon.png": "/brand/apple-touch-icon.png",
                     "/apple-touch-icon-precomposed.png": "/brand/apple-touch-icon.png"})

# ---------- single sign-on (OIDC) ----------
SESSION_COOKIE, FLOW_COOKIE = "ts_session", "ts_login"
SESSION_DAYS = 30
ALLOWED = {e.strip().lower() for e in os.environ.get("TS_ALLOWED_EMAILS", "").split(",") if e.strip()}
UA = {"User-Agent": "SalesTargets/1.0"}  # Cloudflare in front of the platform can reject Python-urllib's default
VIEWER_ENV = {e.strip().lower() for e in os.environ.get("TS_VIEWER_EMAILS", "").split(",") if e.strip()}
_viewers = [0.0, frozenset(VIEWER_ENV)]  # [loaded at, emails]


def viewers():
    """View-only emails: TS_VIEWER_EMAILS plus Admin → Sharing. Cached 30 s; a pipeline save refreshes it."""
    if time.time() - _viewers[0] > 30:
        try:
            listed = (STORE.get().get("settings", {}).get("sharing") or {}).get("viewers") or []
            _viewers[:] = [time.time(), frozenset(VIEWER_ENV | {str(e).strip().lower() for e in listed if str(e).strip()})]
        except Exception as e:  # keep the last list rather than lock anyone out over a storage blip
            sys.stderr.write("viewer list load failed: %r\n" % e)
    return _viewers[1]


def hide_diary(doc):
    return (doc.get("settings", {}).get("sharing") or {}).get("hideDiary", True) is not False


def viewer_copy(doc):
    """The pipeline as a viewer gets it: no viewer list, and (when hidden) diary entries without their text.
    Dates stay so the heat map's engagement matches Jeff's; scheduled web research keeps that marker."""
    doc = json.loads(json.dumps(doc))
    sharing = doc.get("settings", {}).get("sharing")
    if isinstance(sharing, dict):
        sharing.pop("viewers", None)
    doc.pop("archived", None)  # accounts Jeff no longer covers aren't shared
    if hide_diary(doc):
        for r in (doc.get("rows") or []) + (doc.get("agencies") or []):
            n = r.get("narrative") or {}
            if n.get("diary"):
                n["diary"] = [{"id": d.get("id"), "at": d.get("at"), "by": d.get("by"),
                               "text": "web research" if re.search(r"web research", d.get("text") or "", re.I) else ""}
                              for d in n["diary"]]
    return doc


def public_url():
    if os.environ.get("TS_PUBLIC_URL"):
        return os.environ["TS_PUBLIC_URL"].rstrip("/")
    uris = json.loads(os.environ.get("VCAP_APPLICATION") or "{}").get("application_uris") or []
    return ("https://" + uris[0]) if uris else "http://localhost:%d" % PORT


def sso_config():
    """{auth_domain, client_id, client_secret, endpoints...} from a bound p-identity service, or None."""
    c = None
    if os.environ.get("TS_SSO_AUTH_DOMAIN"):
        c = {"auth_domain": os.environ["TS_SSO_AUTH_DOMAIN"], "client_id": os.environ["TS_SSO_CLIENT_ID"],
             "client_secret": os.environ["TS_SSO_CLIENT_SECRET"]}
    else:
        for svc in json.loads(os.environ.get("VCAP_SERVICES") or "{}").get("p-identity", []):
            c = dict(svc["credentials"])
            break
    if not c:
        return None
    base = c["auth_domain"].rstrip("/")
    try:
        req = urllib.request.Request(base + "/.well-known/openid-configuration", headers=UA)
        with urllib.request.urlopen(req, timeout=10) as r:
            meta = json.load(r)
    except Exception as e:
        sys.stderr.write("SSO discovery failed (%r); using default UAA paths\n" % e)
        meta = {}
    c["authorize"] = meta.get("authorization_endpoint", base + "/oauth/authorize")
    c["token"] = meta.get("token_endpoint", base + "/oauth/token")
    c["userinfo"] = meta.get("userinfo_endpoint", base + "/userinfo")
    c["logout"] = meta.get("end_session_endpoint", base + "/logout.do")
    c["key"] = hashlib.sha256(("ts-session:" + c["client_secret"]).encode()).digest()
    return c


SSO = None


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64u_dec(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def sign(obj):
    """Tamper-proof cookie value: base64(json).hmac — readable, but only this server can make one."""
    body = b64u(json.dumps(obj, separators=(",", ":")).encode())
    return body + "." + b64u(hmac.new(SSO["key"], body.encode(), hashlib.sha256).digest())


def unsign(value):
    try:
        body, mac = value.split(".", 1)
        if not hmac.compare_digest(mac, b64u(hmac.new(SSO["key"], body.encode(), hashlib.sha256).digest())):
            return None
        obj = json.loads(b64u_dec(body))
        return obj if obj.get("exp", 0) > time.time() else None
    except Exception:
        return None


def exchange_code(code, verifier):
    """Authorization code -> email of the signed-in user (token comes straight from the IdP over TLS)."""
    form = urllib.parse.urlencode({"grant_type": "authorization_code", "code": code, "code_verifier": verifier,
                                   "redirect_uri": public_url() + "/auth/callback"}).encode()
    basic = base64.b64encode(("%s:%s" % (urllib.parse.quote(SSO["client_id"], safe=""),
                                         urllib.parse.quote(SSO["client_secret"], safe=""))).encode()).decode()
    req = urllib.request.Request(SSO["token"], data=form, headers=dict(UA, **{
        "Authorization": "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}))
    with urllib.request.urlopen(req, timeout=15) as r:
        tok = json.load(r)
    claims = json.loads(b64u_dec(tok["id_token"].split(".")[1])) if tok.get("id_token") else {}
    email = claims.get("email")
    if not email and tok.get("access_token"):
        req = urllib.request.Request(SSO["userinfo"], headers=dict(UA, Authorization="Bearer " + tok["access_token"]))
        with urllib.request.urlopen(req, timeout=15) as r:
            email = json.load(r).get("email")
    return (email or "").strip().lower()


# ---------- OAuth for the hosted MCP connector (/mcp) ----------
# The app is its own small OAuth 2.1 authorization server for Claude's connector: Claude registers
# itself (DCR), Jeff approves once in the browser (signing in through SSO above), and Claude gets
# bearer tokens. Everything is stateless and HMAC-signed with the SSO key; a "t" field keeps the
# kinds apart (client, code, at = access token, rt = refresh token). Used codes and refresh tokens
# are recorded in the store (ts_spent), so they can't be replayed after a restart or on another instance.
ACCESS_TTL, REFRESH_TTL, CODE_TTL = 3600, 30 * 86400, 300
CLAUDE_CALLBACKS = ("https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback")


def spend(jti, exp):
    """True the first time a one-time code / refresh token id is seen (kept in the store, so restarts
    and multiple instances agree)."""
    return STORE.spend(jti, exp)


# Gemini's custom connectors (app and desktop) register Google's OAuth relay, e.g.
# https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>-<host> (also /a/, -sandbox, -test).
GOOGLE_CALLBACK_HOSTS = ("oauth-redirect.googleusercontent.com", "oauth-redirect-sandbox.googleusercontent.com",
                         "oauth-redirect-test.googleusercontent.com")


# Sales Coach used to sign Jeff in to /mcp/coach through this same OAuth flow (now a static token, COACH_TOKEN); its
# callback went in TS_COACH_CALLBACKS (comma-separated https URLs; one ending in "/" allows any path under it on that host, since the
# buildpack only documents the /api/mcp/oauth/ prefix).
COACH_CALLBACKS = tuple(u.strip() for u in os.environ.get("TS_COACH_CALLBACKS", "").split(",") if u.strip().startswith("https://"))


# /mcp/coach takes only "Authorization: Bearer <TS_COACH_TOKEN>" (the agent's user-provided binding, api_key): no
# OAuth, so the agent connects once at startup instead of a per-session Connect. Unset = the route is 404.
COACH_TOKEN = os.environ.get("TS_COACH_TOKEN", "").strip()
# The agent buildpack falls back to the host's root /.well-known/oauth-protected-resource (the claude.ai connector's
# OAuth) and then treats the binding as OAuth even with an api_key, so the coach binds a host of its own
# (TS_COACH_HOST, a second route on this app) that serves /mcp/coach and nothing else: no OAuth metadata at all.
COACH_HOST = os.environ.get("TS_COACH_HOST", "").strip().lower()


def coach_callback(uri):
    u = urllib.parse.urlsplit(uri)
    if u.scheme != "https" or u.fragment or ".." in u.path:
        return False
    return any(uri == c or (c.endswith("/") and uri.split("?")[0].startswith(c)) for c in COACH_CALLBACKS)


def redirect_ok(uri):
    """Claude's hosted callback, Gemini's (Google's OAuth relay), Sales Coach's, or a loopback callback on any port (Claude Code)."""
    if uri in CLAUDE_CALLBACKS or coach_callback(uri):
        return True
    u = urllib.parse.urlsplit(uri)
    if u.scheme == "https" and u.hostname in GOOGLE_CALLBACK_HOSTS and u.port is None and not u.query and not u.fragment:
        return u.path.startswith(("/r/", "/a/"))
    return u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1") and not u.query


def redirect_matches(uri, registered):
    def norm(x):  # loopback ports vary per session (RFC 8252 7.3)
        u = urllib.parse.urlsplit(x)
        return (u.scheme, u.hostname, u.path) if u.hostname in ("localhost", "127.0.0.1") else x
    return redirect_ok(uri) and norm(uri) in {norm(r) for r in registered}


def client_of(client_id):
    c = unsign(client_id or "")
    return c if c and c.get("t") == "client" else None


def short_hash(s):
    return b64u(hashlib.sha256(s.encode()).digest()[:12])


def issue_tokens(email, client_id):
    now = time.time()
    return {"access_token": sign({"t": "at", "e": email, "exp": now + ACCESS_TTL}),
            "refresh_token": sign({"t": "rt", "e": email, "c": short_hash(client_id), "j": secrets.token_urlsafe(9),
                                   "exp": now + REFRESH_TTL}),
            "token_type": "Bearer", "expires_in": ACCESS_TTL, "scope": "mcp"}


def mcp_backend():
    """Run the MCP tools (mcp_server.py) straight against STORE, with the same retry on conflict."""
    import mcp_server

    def load():
        return STORE.get()

    def mutate(fn):
        for _ in range(4):
            data = STORE.get()
            result = fn(data)
            status, _ = save_pipeline(data, False, "AI")
            if status == 200:
                return result
            time.sleep(0.2)
        raise mcp_server.ToolError("Saving kept conflicting with edits from another device; try again.")
    def campaigns_load():
        doc = STORE.campaigns_get()
        for k in ("aiAvailable", "agencyList", "accountAgency"):
            doc.pop(k, None)
        return doc

    def campaigns_mutate(fn):
        for _ in range(4):
            doc = campaigns_load()
            result = fn(doc)
            if STORE.campaigns_put(doc, False)[0] == 200:
                return result
            time.sleep(0.2)
        raise mcp_server.ToolError("Saving kept conflicting with edits on the Campaigns page; try again.")

    def prompts_mutate(fn):
        for _ in range(4):
            doc = STORE.prompts_get()
            result = fn(doc)
            if STORE.prompts_put(doc, False)[0] == 200:
                return result
            time.sleep(0.2)
        raise mcp_server.ToolError("Saving kept conflicting with edits on the Prompts page; try again.")
    mcp_server.inbox_load = STORE.inbox_get
    mcp_server.set_backend(load, mutate, lambda days, row_id=None: STORE.changes(days, row_id), campaigns_load, campaigns_mutate,
                           STORE.prompts_get, prompts_mutate)
    return mcp_server


MCP = None


def valid_campaigns(doc):
    return isinstance(doc, dict) and isinstance(doc.get("campaigns"), list) and isinstance(doc.get("settings"), dict)


def valid_prompts(doc):
    return isinstance(doc, dict) and isinstance(doc.get("prompts"), list)


def valid_napkin(doc):
    return (isinstance(doc, dict) and isinstance(doc.get("napkins"), list)
            and isinstance(doc.get("settings"), dict) and isinstance(doc["settings"].get("catalog"), list))


def valid(data):
    return (isinstance(data, dict)
            and isinstance(data.get("rows"), list)
            and isinstance(data.get("settings"), dict)
            and isinstance(data["settings"].get("sections"), list))


class Handler(SimpleHTTPRequestHandler):
    server_version = "SalesTargets/1.0"
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json"}

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def _loopback(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def parse_request(self):
        """Local edition: requests from this Mac must name this Mac (so a web page can't reach the app by DNS
        rebinding); other machines get in only with TS_LAN, and then only with the password (_role)."""
        if not super().parse_request():
            return False
        if not LOCAL:
            return True
        if self._loopback():
            if (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower() in SELF_HOSTS:
                return True
        elif LAN:
            return True
        self.send_error(403, "This Workbench only answers this computer")
        return False

    # --- auth -------------------------------------------------------------
    def _cookie(self, name):
        c = SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except Exception:
            return None
        return c[name].value if name in c else None

    def _session_email(self):
        if not SSO:
            return None
        sess = unsign(self._cookie(SESSION_COOKIE) or "")
        return sess.get("email") if sess else None

    def _password_ok(self):
        header = self.headers.get("Authorization", "")
        if not PASSWORD or not header.startswith("Basic "):
            return False
        try:
            user, _, pw = base64.b64decode(header[6:]).decode("utf-8").partition(":")
        except Exception:
            return False
        return hmac.compare_digest(user, USER) and hmac.compare_digest(pw, PASSWORD)

    def _role(self):
        """'editor' (Jeff, the password, or no auth configured), 'viewer' (view-only list), or None."""
        if (not SSO and not PASSWORD) or self._password_ok() or (LOCAL and self._loopback()):
            return "editor"
        email = self._session_email()
        if email and email in ALLOWED:
            return "editor"
        if email and email in viewers():
            return "viewer"
        return None

    def _authorized(self):
        return self._role() is not None

    def _view_only(self):
        """True (after answering 403) when a viewer tries to write."""
        if self._role() != "viewer":
            return False
        self._json(403, {"error": "view only"})
        return True

    def _deny(self):
        path = self.path.split("?")[0]
        if SSO and not path.startswith("/api/"):  # browsers go to the SSO sign-in
            return self._redirect("/auth/login?next=" + urllib.parse.quote(self.path, safe=""))
        if SSO:
            return self._json(401, {"error": "sign in required", "login": "/auth/login"})
        self.send_response(HTTPStatus.UNAUTHORIZED)
        self.send_header("WWW-Authenticate", 'Basic realm="Sales Workbench"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _redirect(self, location, cookies=()):
        self.send_response(HTTPStatus.FOUND)
        self.send_header("Location", location)
        for c in cookies:
            self.send_header("Set-Cookie", c)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _page(self, status, title, message):
        body = ("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
                "<title>%s</title><body style='font:16px Arial;margin:40px;max-width:560px;color:#1A1A1A'>"
                "<h1 style='color:#00669A;font-size:22px'>%s</h1><p>%s</p></body>" % (title, title, message)).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    @staticmethod
    def _set_cookie(name, value, path, max_age):
        secure = "; Secure" if public_url().startswith("https://") else ""
        return "%s=%s; Path=%s; Max-Age=%d; HttpOnly; SameSite=Lax%s" % (name, value, path, max_age, secure)

    def _auth_route(self, path):
        """/auth/login, /auth/callback, /auth/logout, /auth/me. Returns True if handled."""
        q = dict(urllib.parse.parse_qsl(self.path.partition("?")[2]))
        if path == "/auth/login":
            nxt = q.get("next", "/")
            nxt = nxt if nxt.startswith("/") and not nxt.startswith("//") else "/"
            verifier, state = secrets.token_urlsafe(48), secrets.token_urlsafe(16)
            flow = sign({"state": state, "verifier": verifier, "next": nxt, "exp": time.time() + 600})
            params = {"response_type": "code", "client_id": SSO["client_id"], "redirect_uri": public_url() + "/auth/callback",
                      "scope": "openid email profile", "state": state, "code_challenge_method": "S256",
                      "code_challenge": b64u(hashlib.sha256(verifier.encode()).digest())}
            self._redirect(SSO["authorize"] + "?" + urllib.parse.urlencode(params),
                           [self._set_cookie(FLOW_COOKIE, flow, "/auth", 600)])
            return True
        if path == "/auth/callback":
            flow = unsign(self._cookie(FLOW_COOKIE) or "")
            if q.get("error"):
                self._page(400, "Sign-in failed", "The sign-in service said: %s" % html_escape(q.get("error_description") or q["error"]))
            elif not flow or not q.get("code") or not hmac.compare_digest(q.get("state", ""), flow["state"]):
                self._page(400, "Sign-in expired", "Please <a href='/auth/login'>sign in again</a>.")
            else:
                try:
                    email = exchange_code(q["code"], flow["verifier"])
                except Exception as e:
                    sys.stderr.write("token exchange failed: %r\n" % e)
                    self._page(502, "Sign-in failed", "Couldn't complete sign-in. <a href='/auth/login'>Try again</a>.")
                    return True
                if not email or (email not in ALLOWED and email not in viewers()):
                    sys.stderr.write("sign-in refused for %r\n" % email)
                    self._page(403, "Not authorized", "You signed in as <b>%s</b>, which isn't allowed to use Sales Workbench. "
                               "<a href='/auth/logout'>Sign out</a>." % html_escape(email or "an account with no email"))
                else:
                    sess = sign({"email": email, "exp": time.time() + SESSION_DAYS * 86400})
                    self._redirect(flow["next"], [self._set_cookie(SESSION_COOKIE, sess, "/", SESSION_DAYS * 86400),
                                                  self._set_cookie(FLOW_COOKIE, "", "/auth", 0)])
            return True
        if path == "/auth/logout":
            # land on a signed-out page, not "/": "/" would bounce straight back through SSO and sign in again
            back = urllib.parse.urlencode({"redirect": public_url() + "/auth/signed-out", "client_id": SSO["client_id"]})
            self._redirect(SSO["logout"] + "?" + back, [self._set_cookie(SESSION_COOKIE, "", "/", 0)])
            return True
        if path == "/auth/signed-out":
            self._page(200, "Signed out", "You’re signed out of Sales Workbench. <a href='/auth/login'>Sign in again</a>.")
            return True
        if path == "/auth/me":
            role = self._role()
            me = {"email": self._session_email(), "role": role}
            if role == "viewer":
                try:
                    me["hideDiary"] = hide_diary(STORE.get())
                except Exception:
                    me["hideDiary"] = True
            self._json(200, me)
            return True
        return False

    # --- OAuth server + MCP endpoint -------------------------------------
    def _metadata(self, path):
        base = public_url()
        if path.startswith("/.well-known/oauth-protected-resource"):
            return {"resource": base + "/mcp", "authorization_servers": [base], "scopes_supported": ["mcp"],
                    "bearer_methods_supported": ["header"], "resource_name": "Sales Targets"}
        return {"issuer": base, "authorization_endpoint": base + "/oauth/authorize", "token_endpoint": base + "/oauth/token",
                "registration_endpoint": base + "/oauth/register", "scopes_supported": ["mcp"],
                "response_types_supported": ["code"], "grant_types_supported": ["authorization_code", "refresh_token"],
                "code_challenge_methods_supported": ["S256"], "token_endpoint_auth_methods_supported": ["none"]}

    def _form(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length < 0 or length > 64 * 1024:
            return None
        raw = self.rfile.read(length).decode("utf-8", "replace")
        if "json" in self.headers.get("Content-Type", ""):
            try:
                return json.loads(raw or "{}")
            except ValueError:
                return None
        return dict(urllib.parse.parse_qsl(raw))

    def _oauth_error(self, status, error, desc=""):
        return self._json(status, {"error": error, "error_description": desc})

    def _register(self):
        body = self._form()
        uris = (body or {}).get("redirect_uris")
        if not isinstance(uris, list) or not uris or not all(isinstance(u, str) and redirect_ok(u) for u in uris):
            print("oauth register refused: client_name=%r redirect_uris=%r" % (body.get("client_name"), uris), flush=True)
            return self._oauth_error(400, "invalid_redirect_uri", "Only Claude's and Gemini's callback URLs are accepted.")
        name = str(body.get("client_name") or "MCP client")[:60]
        client_id = sign({"t": "client", "r": uris, "n": name, "exp": time.time() + 10 * 365 * 86400})
        return self._json(201, {"client_id": client_id, "client_id_issued_at": int(time.time()), "client_name": name,
                                "redirect_uris": uris, "grant_types": ["authorization_code", "refresh_token"],
                                "response_types": ["code"], "token_endpoint_auth_method": "none"})

    def _authorize_get(self):
        q = dict(urllib.parse.parse_qsl(self.path.partition("?")[2]))
        client = client_of(q.get("client_id"))
        if not client or not redirect_matches(q.get("redirect_uri", ""), client["r"]):
            return self._page(400, "Can't connect", "This connection request isn't valid (unknown app or callback address).")
        if q.get("response_type") != "code" or q.get("code_challenge_method") != "S256" or not q.get("code_challenge"):
            return self._page(400, "Can't connect", "This connection request is missing PKCE (S256).")
        email = self._session_email()
        if not email:
            return self._redirect("/auth/login?next=" + urllib.parse.quote(self.path, safe=""))
        req = sign({"t": "req", "e": email, "c": q["client_id"], "r": q["redirect_uri"], "ch": q["code_challenge"],
                    "s": q.get("state", ""), "exp": time.time() + 600})
        host = urllib.parse.urlsplit(q["redirect_uri"]).netloc
        btn = "font:15px Arial;padding:9px 18px;margin-right:10px;border-radius:6px;cursor:pointer;"
        self._page(200, "Connect to Sales Workbench",
                   "<b>%s</b> wants to read and edit your target accounts as <b>%s</b>.</p>"
                   "<p>After approving, you’ll go back to <b>%s</b>.</p>"
                   "<form method=post action='/oauth/authorize'><input type=hidden name=req value='%s'>"
                   "<button name=decision value=allow style='%sbackground:#00669A;color:#fff;border:0'>Allow</button>"
                   "<button name=decision value=deny style='%sbackground:#fff;border:1px solid #999'>Cancel</button></form><p>"
                   % (html_escape(client["n"]), html_escape(email), html_escape(host), html_escape(req), btn, btn))

    def _authorize_post(self):
        f = self._form() or {}
        req = unsign(f.get("req", ""))
        email = self._session_email()
        if not req or req.get("t") != "req" or not email or req["e"] != email or email not in ALLOWED:
            return self._page(400, "Can't connect", "This approval expired. Start connecting again from Claude.")
        params = {"state": req["s"]} if req["s"] else {}
        if f.get("decision") == "allow":
            params["code"] = sign({"t": "code", "e": email, "c": short_hash(req["c"]), "r": req["r"], "ch": req["ch"],
                                   "j": secrets.token_urlsafe(9), "exp": time.time() + CODE_TTL})
            sys.stderr.write("MCP access approved for %s\n" % email)
        else:
            params["error"] = "access_denied"
        params["iss"] = public_url()
        sep = "&" if "?" in req["r"] else "?"
        return self._redirect(req["r"] + sep + urllib.parse.urlencode(params))

    def _token(self):
        f = self._form() or {}
        client_id = f.get("client_id", "")
        if not client_of(client_id):
            return self._oauth_error(401, "invalid_client", "Unknown client; register again.")
        grant = f.get("grant_type")
        if grant == "authorization_code":
            code = unsign(f.get("code", ""))
            if (not code or code.get("t") != "code" or code["c"] != short_hash(client_id)
                    or f.get("redirect_uri") != code["r"]
                    or b64u(hashlib.sha256(f.get("code_verifier", "").encode()).digest()) != code["ch"]
                    or not spend(code["j"], code["exp"])):
                return self._oauth_error(400, "invalid_grant", "Bad or used authorization code.")
            email = code["e"]
        elif grant == "refresh_token":
            rt = unsign(f.get("refresh_token", ""))
            if not rt or rt.get("t") != "rt" or rt["c"] != short_hash(client_id) or not spend(rt["j"], rt["exp"]):
                return self._oauth_error(400, "invalid_grant", "Refresh token is invalid or already used.")
            email = rt["e"]
        else:
            return self._oauth_error(400, "unsupported_grant_type")
        if email not in ALLOWED:
            return self._oauth_error(400, "invalid_grant", "This account is no longer allowed.")
        return self._json(200, issue_tokens(email, client_id))

    def _bearer_email(self):
        h = self.headers.get("Authorization", "")
        tok = unsign(h[7:]) if SSO and h.startswith("Bearer ") else None
        return tok["e"] if tok and tok.get("t") == "at" and tok["e"] in ALLOWED else None

    def _coach_token_ok(self):
        h = self.headers.get("Authorization", "")
        return bool(COACH_TOKEN) and h.startswith("Bearer ") and hmac.compare_digest(h[7:].strip(), COACH_TOKEN)

    def _coach_host_only(self):
        """On TS_COACH_HOST: /mcp/coach or 404, for every method. True if handled."""
        if not COACH_HOST or (self.headers.get("Host") or "").split(":")[0].lower() != COACH_HOST:
            return False
        if self.path.split("?")[0] == "/mcp/coach":
            self._mcp(coach=True)
        else:
            self._json(404, {"error": "not found"})
        return True

    def _mcp(self, coach=False):
        """/mcp: every tool, Jeff's sign-in only (an OAuth token for an allowed email, or TS_PASSWORD). /mcp/coach
        (Sales Coach): the read-only COACH_TOOLS only, each call logged, Bearer TS_COACH_TOKEN only (no OAuth)."""
        if coach and not COACH_TOKEN:
            return self._json(404, {"error": "not found"})
        origin = self.headers.get("Origin")
        if origin and origin.rstrip("/") != public_url():  # DNS-rebinding guard required by the MCP spec
            return self._json(403, {"error": "origin not allowed"})
        if coach and not self._coach_token_ok():  # no WWW-Authenticate: nothing may point the agent at OAuth
            return self._json(401, {"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": "Unauthorized"}})
        if not coach and not (self._bearer_email() or (not SSO and self._authorized()) or self._password_ok()):
            body = b'{"error":"invalid_token"}'
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Bearer resource_metadata="%s/.well-known/oauth-protected-resource/mcp"'
                             % public_url())
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if self.command != "POST":
            self.send_response(405)
            self.send_header("Allow", "POST")
            self.send_header("Content-Length", "0")
            return self.end_headers()
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._json(413, {"error": "bad size"})
        try:
            msg = json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            return self._json(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
        msgs = msg if isinstance(msg, list) else [msg]
        if coach:  # audit trail in cf logs: who called which tool (reads aren't in the change log)
            who = "coach token"
            for m in msgs:
                if isinstance(m, dict) and m.get("method") == "tools/call":
                    sys.stderr.write("coach call by %s: %s %s\n" % (who, (m.get("params") or {}).get("name"),
                                                                 json.dumps((m.get("params") or {}).get("arguments") or {})[:200]))
        out = [r for r in (MCP.respond(m, MCP.COACH_TOOLS if coach else None) for m in msgs if isinstance(m, dict)) if r is not None]
        if not out:  # only notifications/responses
            self.send_response(202)
            self.send_header("Content-Length", "0")
            return self.end_headers()
        return self._json(200, out if isinstance(msg, list) else out[0])

    def _oauth_route(self, path):
        """Well-known metadata, /oauth/*, /mcp. Returns True if handled."""
        if path.startswith(("/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server",
                            "/.well-known/openid-configuration")):
            if path.rstrip("/").endswith("/mcp/coach"):  # the coach route isn't an OAuth resource
                self._json(404, {"error": "not found"})
                return True
            if not SSO:
                return False
            self._json(200, self._metadata(path))
        elif path in ("/mcp", "/mcp/coach"):
            self._mcp(coach=path == "/mcp/coach")
        elif SSO and path == "/oauth/register" and self.command == "POST":
            self._register()
        elif SSO and path == "/oauth/authorize":
            self._authorize_get() if self.command == "GET" else self._authorize_post()
        elif SSO and path == "/oauth/token" and self.command == "POST":
            self._token()
        else:
            return False
        return True

    # --- helpers ----------------------------------------------------------
    def _json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-App-Build", BUILD_ID)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or "") or self.command != "GET":
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def _source(self):
        """Who is saving, for the change log."""
        email = self._session_email()
        if email:
            return email
        if self._password_ok() or not (SSO or PASSWORD):  # trusted callers may say they're the MCP server
            return "AI" if self.headers.get("X-TS-Source") == "AI" else ("script" if PASSWORD else "web")
        return "web"

    def _moved(self):
        if self.command in ("GET", "HEAD"):
            return self._redirect(REDIRECT + self.path)
        return self._json(410, {"error": "moved", "url": REDIRECT})

    # --- routes -----------------------------------------------------------
    def do_GET(self):
        if self._coach_host_only():
            return
        if REDIRECT:
            return self._moved()
        path = self.path.split("?")[0]
        if SSO and path.startswith("/auth/") and self._auth_route(path):
            return
        if self._oauth_route(path):
            return
        if path == "/peer/catalog":  # a peer's copy fetching prices (peers.py): its key, not a sign-in
            name = peers.peer_of(self.headers.get("Authorization"))
            if not name:
                return self._json(404 if not peers.PEER_KEYS else 401, {"error": "not found" if not peers.PEER_KEYS else "bad key"})
            return self._json(200, peers.catalog_payload(STORE.napkin_get()))
        if path in PUBLIC_ICONS:  # browsers and iOS fetch icons without the session cookie
            self.path = PUBLIC_ICONS[path]
            return super().do_GET()
        if not self._authorized():
            return self._deny()
        if path == "/api/products.js":  # this copy's product set, loaded before the page scripts
            body = products.script().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return self.wfile.write(body)
        if path == "/api/config":  # page settings that come from the environment
            return self._json(200, {"coachUrl": os.environ.get("TS_COACH_URL", "").strip(), "owner": owner.NAME,
                                    "ownerFullName": owner.FULL_NAME, "territory": owner.TERRITORY, "productSet": products.NAME, "feedback": peers.UPSTREAM, "upstreamName": peers.UPSTREAM_NAME if peers.UPSTREAM else "",
                                    "hubUrl": os.environ.get("TS_HUB_URL", "").strip(),
                                    "appsManagerUrl": os.environ.get("TS_APPS_MANAGER_URL", "").strip(),
                                    "coachAppsManagerUrl": os.environ.get("TS_COACH_APPS_MANAGER_URL", "").strip(),
                                    "autoCommentary": commentary.available(), "qbr": commentary.QBR.get("status"),
                                    "peerInbox": bool(peers.PEER_KEYS) and self._role() == "editor"})
        if path == "/api/changes":
            q = dict(urllib.parse.parse_qsl(self.path.partition("?")[2]))
            try:
                days = max(1, min(CHANGE_DAYS, int(q.get("days") or 7)))
                skip = tuple(f for f in (q.get("skip") or "").split(",") if f)  # e.g. skip=latest for the heat map
                if self._role() == "viewer" and hide_diary(STORE.get()):
                    skip = tuple(set(skip) | {"diary"})
                return self._json(200, {"changes": STORE.changes(days, q.get("row") or None, skip)})
            except ValueError:
                return self._json(400, {"error": "days must be a number"})
            except Exception as e:
                sys.stderr.write("changes failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        if path.startswith("/api/files/"):
            return self._send_file(path[len("/api/files/"):])
        if path == "/api/campaigns":
            try:
                doc = STORE.campaigns_get()
                doc["aiAvailable"] = campaigns.available()  # not stored; tells the page whether Generate can work
                pipe = STORE.get()  # not stored either: agencies for the scope picker, each account's agency for grouping
                doc["agencyList"] = [{"id": a.get("id"), "name": a.get("name", ""), "short": a.get("short", "")} for a in pipe.get("agencies") or []]
                doc["accountAgency"] = {r.get("id"): r.get("agencyId") for r in pipe.get("rows") or [] if r.get("agencyId")}
                return self._json(200, doc)
            except Exception as e:
                sys.stderr.write("campaigns load failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        if path == "/api/inbox":  # feedback from peers' copies (peers.py); the owner only
            if self._role() != "editor":
                return self._json(403, {"error": "owner only"})
            try:
                return self._json(200, STORE.inbox_get())
            except Exception as e:
                sys.stderr.write("inbox load failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        if path == "/api/prompts":
            try:
                return self._json(200, STORE.prompts_get())
            except Exception as e:
                sys.stderr.write("prompts load failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        if path == "/api/napkin":
            try:
                return self._json(200, STORE.napkin_get())
            except Exception as e:
                sys.stderr.write("napkin load failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        if self.path.split("?")[0] == "/api/data":
            try:
                doc = STORE.get()
                return self._json(200, viewer_copy(doc) if self._role() == "viewer" else doc)
            except Exception as e:
                sys.stderr.write("load failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
        return super().do_GET()

    def do_HEAD(self):
        if self._coach_host_only():
            return
        if REDIRECT:
            return self._moved()
        if not self._authorized():
            return self._deny()
        return super().do_HEAD()

    def do_POST(self):
        if self._coach_host_only():
            return
        if REDIRECT:
            return self._moved()
        if self.path.split("?")[0] == "/peer/feedback":  # write-only, from a peer's copy (peers.py)
            return self._peer_feedback()
        if self.path.split("?")[0] in ("/api/feedback", "/api/catalog/sync"):  # a peer's copy talking to upstream
            if not self._authorized():
                return self._deny()
            if self._view_only():
                return
            return self._to_upstream(self.path.split("?")[0])
        if self.path.split("?")[0] == "/api/files":
            return self._upload_file()
        m = self.path.split("?")[0].split("/")
        if len(m) == 5 and m[1:3] == ["api", "campaigns"] and m[4] == "generate":  # POST /api/campaigns/<id>/generate
            if not self._authorized():
                return self._deny()
            if self._view_only():
                return
            status, payload = campaigns.start(STORE, m[3])
            return self._json(status, payload)
        if self.path.split("?")[0] == "/api/inbox/done":  # {id, done}: tick off a peer's feedback
            if not self._authorized():
                return self._deny()
            if self._view_only():
                return
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 4096)).decode("utf-8"))
                found = STORE.inbox_mark(str(body["id"]), body.get("done", True))
            except (ValueError, KeyError, TypeError, AttributeError):
                return self._json(400, {"error": "need {id, done}"})
            except Exception as e:
                sys.stderr.write("inbox mark failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
            return self._json(200 if found else 404, {"ok": found})
        if self.path.split("?")[0] == "/api/commentary/qbr":  # QBR prep: draft slide-ready commentary for review
            if not self._authorized():
                return self._deny()
            if self._view_only():
                return
            status, payload = commentary.qbr_start(STORE, auto_save)
            return self._json(status, payload)
        if self.path.split("?")[0] == "/api/rom-default":  # {accountId, napkinId}
            if not self._authorized():
                return self._deny()
            if self._view_only():
                return
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 4096)).decode("utf-8"))
                status, payload = set_default_napkin(str(body["accountId"]), str(body["napkinId"]))
            except (ValueError, KeyError, TypeError, AttributeError):
                return self._json(400, {"error": "need accountId and napkinId"})
            except Exception as e:
                sys.stderr.write("rom default failed: %r\n" % e)
                return self._json(503, {"error": "storage unavailable"})
            return self._json(status, payload)
        if not self._oauth_route(self.path.split("?")[0]):
            self._json(404, {"error": "not found"})

    def _peer_feedback(self):
        name = peers.peer_of(self.headers.get("Authorization"))
        if not name:
            return self._json(404 if not peers.PEER_KEYS else 401, {"error": "not found" if not peers.PEER_KEYS else "bad key"})
        if not peers.rate_ok(name):
            return self._json(429, {"error": "too many messages; try again later"})
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 16384)).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return self._json(400, {"error": "need JSON {text, page}"})
        entry = peers.feedback_entry(name, body if isinstance(body, dict) else {})
        if not entry:
            return self._json(400, {"error": "empty message"})
        try:
            STORE.inbox_add(entry)
        except Exception as e:
            sys.stderr.write("inbox failed: %r\n" % e)
            return self._json(503, {"error": "storage unavailable"})
        return self._json(200, {"ok": True})

    def _to_upstream(self, path):
        if not peers.UPSTREAM:
            return self._json(404, {"error": "this copy isn't linked to an upstream Workbench"})
        if path == "/api/catalog/sync":
            status, payload = peers.sync_catalog(STORE)
            return self._json(status, payload)
        try:
            body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 16384)).decode("utf-8"))
            text = str(body.get("text") or "").strip()
        except (ValueError, UnicodeDecodeError, AttributeError):
            return self._json(400, {"error": "need JSON {text, page}"})
        if not text:
            return self._json(400, {"error": "empty message"})
        try:
            peers.send_feedback(text, str(body.get("page") or ""))
        except Exception as e:
            sys.stderr.write("feedback forward failed: %r\n" % e)
            return self._json(502, {"error": "couldn't reach the upstream Workbench"})
        return self._json(200, {"ok": True})

    def do_DELETE(self):
        if self._coach_host_only():
            return
        if REDIRECT:
            return self._moved()
        if not self._authorized():
            return self._deny()
        if self._view_only():
            return
        path = self.path.split("?")[0]
        if not path.startswith("/api/files/"):
            return self._json(404, {"error": "not found"})
        try:
            STORE.file_delete(path[len("/api/files/"):])
        except Exception as e:
            sys.stderr.write("file delete failed: %r\n" % e)
            return self._json(503, {"error": "storage unavailable"})
        return self._json(200, {"deleted": True})

    # --- account attachments ------------------------------------------------
    def _upload_file(self):
        """POST /api/files?row=<row id>&name=<file name>, raw bytes in the body -> {id, name, mime, size}."""
        if not self._authorized():
            return self._deny()
        if self._view_only():
            return
        q = dict(urllib.parse.parse_qsl(self.path.partition("?")[2]))
        row_id, name = (q.get("row") or "").strip(), os.path.basename((q.get("name") or "").strip())[:200]
        length = int(self.headers.get("Content-Length") or 0)
        if not row_id or not name:
            return self._json(400, {"error": "row and name are required"})
        if length <= 0 or length > MAX_FILE:
            return self._json(413, {"error": "files can be up to %d MB" % (MAX_FILE // 1024 // 1024)})
        mime = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0].strip().lower()
        data = self.rfile.read(length)
        try:
            return self._json(200, STORE.file_put(row_id, name, mime, data))
        except Exception as e:
            sys.stderr.write("file upload failed: %r\n" % e)
            return self._json(503, {"error": "storage unavailable"})

    def _send_file(self, fid):
        try:
            found = STORE.file_get(fid)
        except Exception as e:
            sys.stderr.write("file load failed: %r\n" % e)
            return self._json(503, {"error": "storage unavailable"})
        if not found:
            return self._json(404, {"error": "file not found"})
        meta, data = found
        inline = meta["mime"] in INLINE_TYPES
        quoted = urllib.parse.quote(meta["name"])
        self.send_response(200)
        self.send_header("Content-Type", meta["mime"] if inline else "application/octet-stream")
        self.send_header("Content-Disposition", "%s; filename*=UTF-8''%s" % ("inline" if inline else "attachment", quoted))
        if meta["mime"] != "application/pdf":  # Chrome won't render a PDF under a sandbox CSP; PDFs can't script the page anyway
            self.send_header("Content-Security-Policy", "sandbox")  # nothing uploaded can script this origin
        self.send_header("Cache-Control", "private, max-age=3600")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_PUT(self):
        if self._coach_host_only():
            return
        if REDIRECT:
            return self._moved()
        if not self._authorized():
            return self._deny()
        if self._view_only():
            return
        route = self.path.split("?")[0]
        if route not in ("/api/data", "/api/napkin", "/api/campaigns", "/api/prompts"):
            return self._json(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._json(413, {"error": "bad size"})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(400, {"error": "invalid JSON"})
        force = bool(body.get("force"))
        incoming = body.get("data")
        if isinstance(incoming, dict):
            for k in ("aiAvailable", "agencyList", "accountAgency"):  # campaigns GET extras, never stored
                incoming.pop(k, None)
        if not {"/api/napkin": valid_napkin, "/api/campaigns": valid_campaigns, "/api/prompts": valid_prompts}.get(route, valid)(incoming):
            return self._json(400, {"error": "invalid data shape"})
        try:
            if route == "/api/campaigns":
                status, payload = STORE.campaigns_put(incoming, force)
            elif route == "/api/prompts":
                status, payload = STORE.prompts_put(incoming, force)
            elif route == "/api/napkin":
                status, payload = STORE.napkin_put(incoming, force)
                if status == 200:
                    sync_from_napkins()
            else:
                status, payload = save_pipeline(incoming, force, self._source())
        except Exception as e:
            sys.stderr.write("save failed: %r\n" % e)
            return self._json(503, {"error": "storage unavailable"})
        return self._json(status, payload)


def lan_addresses():
    addrs = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        addrs.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            addrs.add(info[4][0])
    except Exception:
        pass
    return sorted(a for a in addrs if not a.startswith("127."))


def main():
    global STORE, SSO, MCP
    SSO = sso_config()
    url = postgres_url()
    STORE = PgStore(url) if url else FileStore()
    STORE.get()  # creates the data from the seed on first run
    sync_from_napkins()  # rows linked to a napkin before this rule existed
    MCP = mcp_backend()
    commentary.start(STORE, auto_save)  # commentary written from the diary, when a model is bound
    peers.start(STORE)  # a peer's copy: catalog prices from upstream, now and daily
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    print("Sales Workbench is running.")
    print("  This Mac:      http://localhost:%d" % PORT)
    if LOCAL:
        print("  Local edition: %s; data in %s, backups in %s" % (
            "this computer, and the home network with the password (user '%s')" % USER if LAN and PASSWORD
            else "this computer only", DATA_DIR, BACKUPS))
    else:
        host = socket.gethostname()
        if host and not host.endswith(".local"):
            host += ".local"
        print("  Bonjour name:  http://%s:%d" % (host, PORT))
        for a in lan_addresses():
            print("  LAN address:   http://%s:%d" % (a, PORT))
        print("  Password:      %s" % ("required (user '%s')" % USER if PASSWORD else "OFF — set TS_PASSWORD to require one"))
    if SSO:
        print("  Sign-in:       SSO via %s; allowed: %s" % (SSO["auth_domain"], ", ".join(sorted(ALLOWED)) or "NOBODY (set TS_ALLOWED_EMAILS)"))
        print("  View-only:     %s" % (", ".join(sorted(viewers())) or "none (TS_VIEWER_EMAILS or Admin → Sharing)"))
    if SSO:
        print("  MCP connector: %s/mcp (OAuth)" % public_url())
    if REDIRECT:
        print("  RETIRED:       redirecting everyone to %s" % REDIRECT)
    print("  Commentary:    %s" % ("written from the diary by %s" % commentary.MODEL if commentary.available() else "by hand (no model bound)"))
    print("  Products:      %s set" % products.NAME)
    if peers.PEER_KEYS:
        print("  Peers:         catalog and feedback open to %s" % ", ".join(sorted(set(peers.PEER_KEYS.values()))))
    if peers.UPSTREAM:
        print("  Upstream:      %s (catalog sync, feedback)" % peers.UPSTREAM_URL)
    print("  " + STORE.describe())
    sys.stdout.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
