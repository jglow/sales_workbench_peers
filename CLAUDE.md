# Your Sales Workbench: instructions for Claude

This folder deploys the owner's own copy of Sales Workbench to Tanzu Platform. It is installed as `CLAUDE.md` in the
peer repo, so Claude Code reads it when it starts here. Your job is to run the scripts for the owner and explain what
they print. You are not here to change the app.

## What you may do
- **First setup, or changing a setting:** run `./setup.sh`. It asks questions in the terminal, so tell the owner to run it themselves with `! ./setup.sh` and to
  answer the questions there. It's safe to run again: it keeps their data and password.
- **Getting the latest version:** run `./update.sh`.
- **Importing accounts from a spreadsheet:** have the owner save the sheet as CSV. Run
  `python3 import-accounts.py <file>.csv`, show them the list of what it would add, and run it again with `--yes` only
  after they say so. Its docstring lists the columns. If the headers differ, make a corrected copy of the CSV (never
  edit their original) and say what you changed.
- **When something fails:** read the output, check `cf target` and `cf app <app_name>`, then
  `cf logs <app_name> --recent`. Explain the problem in plain words, and rerun the script once it's fixed.
- **cf login:** only the owner can sign in. Tell them to run `! cf login --sso` and paste the passcode themselves.

## Never
- **Never edit the code** (`*.py`, `static/`, `manifest.yml`, the scripts). `./update.sh` refuses to run over edits,
  and the next update would replace them anyway. If something needs a code change, help the owner describe it and
  pass it on to whoever shared this repo with them.
- **Never add anyone else's email:** not in `TS_ALLOWED_EMAILS`, not in vars.yml, and not under Admin → Sharing. The
  copy is for its owner alone. If they want to share it, they decide that in the app themselves.
- **Never connect to any `/mcp` but the owner's own:** `https://<app_name>.<apps_domain>/mcp` from vars.yml. Don't
  connect to anyone else's copy.
- **Never print or paste secrets:** the Keychain password or `TS_PASSWORD`. Don't run `cf env`
  (it prints them), and don't write them into files or messages.
- **Never delete services** (`<app>-db` holds all the owner's data) or the app, unless the owner asks and understands
  that a deleted database can't be recovered. To start over, keep the database.

## Good to know
- The app's address is `https://<app_name>.<apps_domain>`. Its Claude connector is the same address plus `/mcp`
  (in Claude: Settings → Connectors → Add custom connector). Sign-in is the owner's company SSO.
- Data lives in the `<app>-db` Postgres service. Admin → Backup in the app downloads a copy.
- The ROM page's product catalog starts empty; the owner adds their own products and prices there.
