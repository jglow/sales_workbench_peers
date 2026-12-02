# Sales Workbench for Mac: User Guide

## What it is

Sales Workbench is your target-account pipeline, always ready to present, running as an app on your own Mac. Claude Desktop is connected to it, so Claude can research your accounts and keep them up to date for you.

- **Pipeline:** your accounts in Priority, Pipeline and Nurture, grouped by agency, with milestone, ABV, quarter, products and commentary.
- **Profile and Sales Diary per account:** the current picture (people, organization, strategy, competition, your plan) and a dated log of what happened.
- **Ready for reviews:** present the pipeline as slides, or export it to PowerPoint, at any time.
- **Claude as your assistant:** "log today's call with IRS", "what changed this week?", "research NOAA".

**It's private by design.** The app runs on your Mac only. No server, no account to sign up for, and nobody else can open it. Your accounts leave your Mac only in the conversations you have with Claude.

## Before you start

- **A Mac** running macOS 12 or later, Apple silicon or Intel.
- **Claude Desktop**, installed and signed in. The app works without it, but Claude is half the value.
- **FileVault turned on:** System Settings → Privacy & Security → FileVault. Your accounts live on this Mac, so the disk should be encrypted.
- **iCloud Drive turned on (recommended):** the app can keep daily backups there, so a lost or broken laptop doesn't take your pipeline with it.
- **About 10 minutes.**

Customer data on a personal laptop is your call under Broadcom's data policy. The app keeps it on this Mac and in your iCloud backups, nowhere else.

## Install

1. **Download** `Sales-Workbench-mac-<version>.zip` from the [latest release](../../releases/latest) (under **Assets**).
2. **Unzip it** by double-clicking it in Downloads.
3. **Drag Sales Workbench into Applications.**
4. **Remove the "downloaded from the internet" mark.** The app isn't from the App Store or signed by Apple, so if you
   open it straight away, macOS says it "is damaged and can't be opened". It isn't damaged. Before opening it:
   1. Open **Terminal** (press ⌘Space, type Terminal, press Return).
   2. Paste this line and press Return. It prints nothing when it works.

      ```
      xattr -dr com.apple.quarantine "/Applications/Sales Workbench.app"
      ```

   3. Close Terminal.
5. **Open Sales Workbench** from Applications.

If you already saw the "damaged" message, click **Cancel** (not Move to Trash), then do step 4.

You do this once per install. After that it opens like any other app.

## First time: set up and connect Claude

The first time it opens, the app asks four things. You can change any of them later.

1. **Your full name**, filled in from your Mac account. It goes on emails Claude drafts for you.
2. **Who you sell to**, e.g. "US federal agencies" or "US civilian agencies".
3. **Which products you sell:** Tanzu and TrueSource, or VMware Cloud Foundation (VCF) and add-ons. This sets the product tags, solution plays and what Claude knows about your portfolio.
4. **Backups in iCloud Drive:** say Yes.

Then it offers to **connect Claude Desktop**. Click Yes. Claude Desktop opens and asks you to install the Sales Workbench extension: click **Install**. To check it worked, start a new chat in Claude Desktop and ask "What's in my Sales Workbench?". Claude should say it's empty and offer to add accounts.

Finally, the Workbench opens in your browser. Bookmark it: **http://127.0.0.1:8787**. From now on it starts by itself when you log in.

## Bring in your accounts

The fastest way is to hand Claude your spreadsheet. Attach it (Excel, CSV or a screenshot) in a Claude Desktop chat and paste:

> Add these accounts to my Sales Workbench. Group each under its agency (department), creating agencies as needed. Put my top deals in Priority, active opportunities in Pipeline and the rest in Nurture. Bring over milestone, ABV, close quarter, products and use case where the sheet has them, and log any notes as a diary entry on that account. Check for duplicates first, show me the plan, and wait for my OK before adding anything.

Claude shows the plan, you say "go ahead", and the accounts appear in your Workbench. You can also add an account yourself with **+ Add account** under each section.

Each account Claude adds or changes is marked **Updated by AI** until you look at it, so nothing slips in unreviewed.

## Everyday use

Everything saves as you type. The pages:

| To do this | Go to |
| --- | --- |
| Edit an account's milestone, ABV, quarter or commentary | The pipeline grid: click the cell |
| Log a call or meeting | **+ Diary** under the account name |
| See or update the full picture (people, plan, deal, products, links) | **Profile** under the account name |
| Show your pipeline in a review | **Present** (full screen) or **Export PowerPoint** |
| Price a deal | **ROM** (rough order of magnitude): add your products and prices once, then build quotes |
| Find accounts for an event or webinar, with draft emails | **Campaigns** (ask Claude to fill it) |
| Save research questions you run every week | **Prompts** |
| See where your time goes versus your biggest deals | **Heat map** |
| Find anything: accounts, diary entries, links, ROMs | **Search all** (⌘K) |
| See what changed and who changed it | **Admin → Changes** |
| Rename milestones, edit the checklist, slide titles | **Admin → Settings** |

**Things to ask Claude** in Claude Desktop:

- "Log my call with IRS today: they want a VCF renewal quote by 1/15."
- "What changed in my pipeline this week?"
- "Which deals have no next step?"
- "Research NOAA: recent news, awards and open opportunities."
- "Draft commentary for my Priority accounts from their diaries."
- "Find targets for the Explore on Tour event in DC and draft the emails."

## Weekly research and briefing

Once a week, have Claude research your accounts and write you a pipeline briefing. When the briefing is a week old, the **Briefing** button gets an orange dot.

1. Click **Briefing**, then **Copy research request**. Paste it into a new Claude Desktop chat and send it. Claude searches news, federal awards (USAspending) and open opportunities (SAM.gov) for your Priority and Pipeline accounts, and saves what it finds under **Latest research** on each account. This takes a while with many accounts.
2. When it's done, click **Copy briefing request** and paste that into the chat. Claude writes the briefing: what to do this week, what moved, deals at risk, new openings and what's coming up. Read it under **Briefing**.

Monday morning is a good time. The research uses your own Claude plan's usage.

## Use it from another computer at home

You can open your Workbench from another computer on your home network, such as a work laptop.

1. On the Mac with the app, hold **Option** while you open Sales Workbench and choose **Share on my home network**.
2. If macOS asks whether python3 may accept incoming connections, click **Allow**.
3. The app shows an address like `http://your-mac.local:8787`, a user name and a password. Open that address in the other computer's browser and sign in. The browser can remember it.

Good to know:

- **Home only.** Turn it off before using the Mac on hotel or coffee-shop Wi-Fi: hold Option, open the app, choose **Stop sharing on my home network**.
- **The Mac must be awake.** While sharing, it stays awake whenever it's plugged in.
- **A work VPN may block it.** If the other laptop can't reach the address, try with its VPN disconnected.
- **Claude stays on this Mac.** The other computer gets the Workbench in the browser, without the Claude Desktop extension.
- **Lost the password?** Hold Option, open the app, choose **Home network: show the address and password**.

## Backups, updates and settings

**Backups.** Every change also writes a backup copy to iCloud Drive, in the folder "Sales Workbench backups". The 50 most recent are kept. Attached files and diary images aren't in those backups. For a full copy you can keep anywhere, use **Admin → Backup** now and then. **Admin → Restore** brings one back.

**Updates.** When a new version is out, the app asks you once a day whether to download it. To install it, unzip the download, drag the new Sales Workbench over the old one in Applications, and run the Terminal line from Install step 4 again before opening it. Your data and settings stay.

**Settings and other options.** Hold **Option** while you open the app for a menu:

- Change my name, products or backups
- Share on my home network (or, when on: show the address and password, stop sharing)
- Connect Claude Desktop again
- Show my data folder
- Show the log
- Stop Sales Workbench (it starts again at login)
- Remove Sales Workbench from login items

**Removing it.** Choose "Remove from login items" in that menu, drag the app to the Trash and remove the extension in Claude Desktop (Settings → Extensions). Your data stays in `~/Library/Application Support/Sales Workbench` until you delete that folder.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Sales Workbench is damaged and can't be opened" | Click Cancel, not Move to Trash. Run the Terminal line in Install step 4, then open the app again. |
| "Sales Workbench can't be opened" or "Not Opened" | Same fix: the Terminal line in Install step 4. |
| "Sales Workbench didn't start" and a log opens | Send that log to Jeff. Restarting the Mac often fixes it. |
| The browser says it can't connect to 127.0.0.1 | Open the Sales Workbench app; it restarts the Workbench and opens the page. |
| Claude says it can't reach Sales Workbench | Open the app first (it must be running), then start a new chat. If you moved the app, open it once so the extension finds it. |
| Claude doesn't have the Sales Workbench tools | Hold Option, open the app and choose "Connect Claude Desktop again". |
| Something looks wrong in the data | Admin → Changes shows every edit and who made it, you or the AI. |

Anything else: hold Option, open the app, choose **Show the log**, and send it to Jeff with a screenshot.

## Release notes: version 1.0 (first release, pilot)

**Goals**

- A pipeline that's always ready to present, without engineering skills or a cloud platform to run it on.
- Claude as a working assistant on your own accounts: logging, research, briefings, campaign targets.
- Your accounts private to you: one Mac, one person, nothing shared.

**What's included**

- Pipeline by section and agency, Profile and Sales Diary, slides and PowerPoint export, ROM pricing, campaigns, research prompts, heat map and search: the same Workbench Jeff uses.
- Tanzu/TrueSource or VCF product sets.
- The Claude Desktop extension, and copy-ready weekly research and briefing requests.
- Starts at login, backups to iCloud Drive, a daily check for new versions.

**Limitations**

| Limitation | Workaround |
| --- | --- |
| No phone access, and no Claude on mobile or claude.ai | Use Claude Desktop on the Mac |
| Research and briefing aren't scheduled | Run them from the Briefing dialog once a week |
| Commentary isn't written from the diary automatically | Ask Claude to draft commentary from the diaries |
| Campaigns' Generate button is off (no AI key in the app) | Ask Claude to find targets and draft the emails |
| SAM.gov searches use web search, not the SAM.gov API | Results may be less complete |
| No sharing with a manager or teammate | Present or export slides instead |
| iCloud backups leave out attachments and diary images | Use Admin → Backup now and then |
| One Mac only, and the Workbench is off while the Mac sleeps | Share it on your home network; keep the Mac plugged in |
| Not signed by Apple, so macOS calls it "damaged" until you remove the download mark | One Terminal line per install or update (Install step 4) |

**Privacy.** The app answers only this Mac, unless you turn on home-network sharing, which requires a password. There's no account to sign up for. Your data is on this Mac and in your iCloud backups. It reaches Anthropic only in the Claude conversations you have about it, under your Claude plan's terms.
