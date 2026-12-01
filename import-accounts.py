#!/usr/bin/env python3
"""Import your accounts from a spreadsheet into your Sales Workbench. Save the sheet as CSV first
(Excel or Google Sheets: File > Download / Save As > CSV), then:

    python3 import-accounts.py accounts.csv          shows what it would add, changes nothing
    python3 import-accounts.py accounts.csv --yes    adds them

Columns (the header row names them; case and spacing don't matter, other columns are ignored):
  Account      required: the account name as it should show on slides, e.g. "NOAA"
  Agency       required: the department it belongs to, e.g. "Commerce (DOC)"; new ones are created
  Section      Priority, Pipeline or Nurture (default Nurture)
  Milestone    e.g. 2-Discovery (also read from a "Stage" column)
  Use case, Quarter, ABV, Products (abbreviations separated by commas or semicolons), Opps
  Notes        becomes the account's first Sales Diary entry

Accounts already in the Workbench (same name) are skipped, so it's safe to run again after fixing the sheet.
It talks to your app's /mcp with the address in vars.yml and the password setup.sh put in your Keychain.
Every account it adds shows as "Updated by AI" until you review it, like any other AI edit.
"""
import base64
import csv
import json
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
COLUMNS = {  # header (lower case, no spaces) -> add_account argument
    "account": "account", "accountname": "account", "name": "account",
    "agency": "agency", "department": "agency",
    "section": "section",
    "milestone": "stage", "stage": "stage",
    "usecase": "useCase",
    "quarter": "quarter", "close": "quarter",
    "abv": "abv",
    "products": "products",
    "opps": "opps", "opportunities": "opps", "opportunity": "opps",
    "notes": "notes", "note": "notes", "commentary": "notes",
}


def setting(key):
    for line in (HERE / "vars.yml").read_text(encoding="utf-8").splitlines():
        k, _, v = line.partition(":")
        if k.strip() == key:
            v = v.strip()
            return json.loads(v) if v.startswith('"') else v  # setup.sh writes JSON-style quoted strings
    return ""


class Workbench:
    def __init__(self):
        if not (HERE / "vars.yml").exists():
            sys.exit("No vars.yml here. Run ./setup.sh first.")
        app = setting("app_name")
        self.url = "https://%s.%s/mcp" % (app, setting("apps_domain"))
        user = "".join(c for c in setting("owner_name").lower() if c.isalnum())
        pw = subprocess.run(["security", "find-generic-password", "-s", "sales-workbench-" + app, "-a", user, "-w"],
                            capture_output=True, text=True).stdout.strip()
        if not pw:
            sys.exit("No password in your Keychain for %s. Run ./setup.sh again." % app)
        self.auth = "Basic " + base64.b64encode(("%s:%s" % (user, pw)).encode()).decode()
        self.n = 0

    def call(self, tool, args):
        self.n += 1
        body = json.dumps({"jsonrpc": "2.0", "id": self.n, "method": "tools/call",
                           "params": {"name": tool, "arguments": args}}).encode()
        req = urllib.request.Request(self.url, data=body, method="POST", headers={
            "Authorization": self.auth, "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream", "User-Agent": "SalesWorkbench-import/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                res = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            sys.exit("The Workbench said HTTP %d for %s. Is the app running? (cf app %s)" % (e.code, tool, setting("app_name")))
        if "error" in res:
            raise RuntimeError(res["error"].get("message"))
        result = res["result"]
        text = (result.get("content") or [{}])[0].get("text", "")
        if result.get("isError"):
            raise RuntimeError(text)
        return json.loads(text) if text.startswith(("{", "[")) else text


def read_sheet(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        cols = {h: COLUMNS.get("".join((h or "").lower().split())) for h in reader.fieldnames or []}
        if "account" not in cols.values() or "agency" not in cols.values():
            sys.exit("The sheet needs Account and Agency columns. Its columns: %s" % ", ".join(reader.fieldnames or []))
        rows = []
        for i, line in enumerate(reader, 2):
            r = {}
            for h, key in cols.items():
                v = (line.get(h) or "").strip()
                if key and v and key not in r:
                    r[key] = v
            if r.get("account"):
                r["_line"] = i
                rows.append(r)
        return rows


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    apply = "--yes" in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    rows = read_sheet(args[0])
    wb = Workbench()
    have = {a["account"].strip().lower() for a in wb.call("list_accounts", {}).get("accounts", [])}
    agencies = {}
    for a in wb.call("list_agencies", {}).get("agencies", []):
        for k in (a.get("name"), a.get("short"), a.get("agency")):
            if k:
                agencies[k.strip().lower()] = a.get("id")

    todo, skipped = [], []
    for r in rows:
        (skipped if r["account"].lower() in have else todo).append(r)
        have.add(r["account"].lower())
    new_agencies = sorted({r["agency"] for r in todo if r["agency"].lower() not in agencies}, key=str.lower)
    print("%d account(s) to add, %d already there (skipped)." % (len(todo), len(skipped)))
    if new_agencies:
        print("New agencies: " + ", ".join(new_agencies))
    for r in todo:
        print("  + %s (%s, %s)" % (r["account"], r["agency"], r.get("section") or "Nurture"))
    if not apply:
        print("\nNothing changed. Run again with --yes to add them.")
        return

    for name in new_agencies:
        wb.call("save_agency", {"name": name, "change_note": "Imported from spreadsheet"})
    failed = 0
    for r in todo:
        a = {k: v for k, v in r.items() if not k.startswith("_") and k != "notes"}
        a.setdefault("section", "Nurture")
        if "products" in a:
            a["products"] = [p.strip() for p in a["products"].replace(";", ",").split(",") if p.strip()]
        a["change_note"] = "Imported from spreadsheet (line %d)" % r["_line"]
        try:
            try:
                added = wb.call("add_account", a)["added"]
            except RuntimeError as e:
                if "stage" not in a or "Unknown stage" not in str(e):
                    raise
                print("  note: %s's milestone %r isn't one of yours (Settings), so it's left blank" % (r["account"], a.pop("stage")))
                added = wb.call("add_account", a)["added"]
            if r.get("notes"):
                wb.call("add_diary_entry", {"id": added["id"], "text": r["notes"], "change_note": "Imported from spreadsheet"})
            print("  added %s" % r["account"])
        except RuntimeError as e:
            failed += 1
            print("  NOT added %s (line %d): %s" % (r["account"], r["_line"], e))
    print("\nDone: %d added, %d failed, %d skipped." % (len(todo) - failed, failed, len(skipped)))
    if failed:
        print("Fix those lines in the sheet and run it again; accounts already added are skipped.")


if __name__ == "__main__":
    main()
