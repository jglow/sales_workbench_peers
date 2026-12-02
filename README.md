# Sales Workbench (your copy)

A target-account pipeline that is always ready to present: Priority, Pipeline and Nurture accounts grouped by
agency, a Profile and Sales Diary per account, ROM pricing, campaigns, a research prompt library and QBR slides,
with an AI connector so Claude can research and update it for you.

This is your own copy. It runs in your own space on Tanzu Platform with your own database and your own sign-in.
Nobody else can see your accounts, and your Claude connects only to your copy.

## Two ways to run it

- **On your Mac (easiest):** download `Sales-Workbench-mac-<version>.zip` from the
  [latest release](../../releases/latest). Unzip it, drag **Sales Workbench**
  to Applications and open it. No Terminal, no accounts to set up. Step by step: the [Mac user guide](MAC-GUIDE.md).
- **On Tanzu Platform:** if you have a space there and want your Workbench on your phone and on claude.ai. See
  "Getting started on Tanzu Platform".

## On your Mac

1. **Before opening it the first time,** remove the "downloaded from the internet" mark, or macOS says the app is
   damaged (it isn't; it's just not signed by Apple). In Terminal: `xattr -dr com.apple.quarantine "/Applications/Sales Workbench.app"`
2. **Answer three questions:** your name, who you sell to, and Tanzu or VCF products. Say yes to iCloud backups.
3. **Connect Claude Desktop** when it offers. Claude Desktop asks you to install the Sales Workbench extension.
   After that, ask Claude things like "add NOAA under Commerce to my Pipeline" or "log today's call with IRS". To bring in a
   spreadsheet, attach it in Claude Desktop and ask Claude to add the accounts.

It keeps running in the background and starts when you log in. Your data stays on this Mac, in
`~/Library/Application Support/Sales Workbench`, with daily backups in iCloud Drive if you said yes. Use FileVault
(System Settings → Privacy & Security) so the disk is encrypted. Open the app again any time to get back to the
Workbench. Hold **Option** while opening it to change your settings, reconnect Claude, stop it, or remove it.

**From another computer at home:** hold Option while opening the app and choose **Share on my home network**. It shows
an address like `http://your-mac.local:8787` and a password to use in the other computer's browser. Turn it on at home only.

**Updates:** the app tells you when a new version is out. Download it, drag it over the old one and run the same
Terminal line again; your data stays.

**What the Mac version doesn't have:** the Workbench on your phone or on claude.ai (Claude Desktop only), and commentary
written automatically from the diary. Ask Claude to draft commentary from your diary instead.

## Getting started on Tanzu Platform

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
