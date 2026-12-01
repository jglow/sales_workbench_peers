# Sales Workbench (your copy)

A target-account pipeline that is always ready to present: Priority, Pipeline and Nurture accounts grouped by
agency, a Profile and Sales Diary per account, ROM pricing, campaigns, a research prompt library and QBR slides,
with an AI connector so Claude can research and update it for you.

This is your own copy. It runs in your own space on Tanzu Platform with your own database and your own sign-in.
Nobody else can see your accounts, and your Claude connects only to your copy.

## Getting started

You need a Mac with the cf CLI (`brew install cloudfoundry/tap/cf-cli@8`) and a space on Tanzu Platform.
Open Terminal in this folder (or ask Claude Code to do it), then:

1. `cf login --sso`, and pick your org and space.
2. `./setup.sh` asks for your name, email and a few settings, then creates your database and sign-in and deploys
   the app. It ends by printing your app's address and its Claude connector URL.
3. Optional: `python3 import-accounts.py accounts.csv` brings in your accounts from a spreadsheet saved as CSV. It
   shows what it would add, and `--yes` adds them.

Later, `./update.sh` gets the latest version and deploys it. Your data and settings stay as they are. To change a
setting, run `./setup.sh` again.

## Nothing is shared

This copy doesn't talk to any other Workbench. Your ROM catalog starts empty: add your own products and prices
on the ROM page.

## Settings (environment variables)

setup.sh sets these from your answers (kept in vars.yml on your laptop).


| Variable | What it does |
|---|---|
| `TS_OWNER_NAME`, `TS_OWNER_FULL_NAME` | Your name, as the app, the AI tools and email signatures use it |
| `TS_TERRITORY` | Who you sell to, e.g. `US civilian agencies` |
| `TS_PRODUCTS` | `tanzu` (Tanzu and TrueSource) or `vcf` (VMware Cloud Foundation and add-ons) |
| `TS_ALLOWED_EMAILS` | Who can sign in: you |

## Rules for Claude working in this folder

See CLAUDE.md. In short: run the scripts, never edit the code, never add anyone else's email, and connect
only to this copy's `/mcp` URL.
