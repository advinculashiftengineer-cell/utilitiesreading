# Aurelia Utility Tracker — Netlify version

Stores readings and budgets **online** (Netlify Blobs), so every phone, tablet and
laptop that signs in sees the same data. The password is checked on the server.

```
public/index.html                  the dashboard
netlify/functions/data.mjs         the storage + login API  (/api/data)
netlify/functions/report-run.mjs   builds the report + AI analysis, then emails it or makes the PDF
                                   (background function, /api/report-run)
netlify/functions/send-report.mjs  lets the page check on the email job   (/api/report)
netlify/functions/report-pdf.mjs   hands the finished PDF to "Download PDF" (/api/report-pdf)
netlify/functions/daily-report.mjs hourly check of the saved schedule (daily/weekly/monthly); starts report-run
netlify/functions/ai-run.mjs       starts the AI analysis in the background (/api/ai-run)
netlify/functions/ai.mjs           lets the page fetch the AI answer (/api/ai)
netlify/lib/aiCore.mjs             Gemini / Groq calls shared by the AI functions
netlify/lib/aiReport.mjs           writes the AI analysis that goes into the report
netlify/lib/settings.mjs           report email addresses saved from the dashboard
netlify/lib/weather.mjs, weatherCore.mjs  7-day Taguig City (BGC, near the Manila American Cemetery) forecast (temperature, humidity, rain) for the report
netlify/lib/auth.mjs, report.mjs   shared login check + report/email builder
netlify/lib/pdf.mjs, fonts.mjs     the PDF report and its (embedded) fonts
netlify.toml                       tells Netlify where things are
package.json                       pulls in @netlify/blobs, nodemailer, pdf-lib
```

## Deploy (about 10 minutes)

### Option A — GitHub (recommended)
1. Create a **private** GitHub repository and upload everything in this folder
   (keep the folder structure as-is).
2. In Netlify: **Add new project → Import an existing project → GitHub**, pick the repo.
   Leave the build settings alone (`netlify.toml` already sets them).
3. **Before the first deploy finishes**, open **Project configuration → Environment variables**
   and add:
   - Key: `APP_PASSWORD`
   - Value: the password you want to use
4. Deploy (or **Deploys → Trigger deploy** if you added the variable afterwards).

### Option B — Netlify CLI
```
npm install -g netlify-cli
netlify login
netlify init                                  # create/link the site
netlify env:set APP_PASSWORD "your-password"
netlify deploy --prod
```

> Drag-and-drop (Netlify Drop) is fine for plain HTML, but this project has a serverless
> function with an npm dependency, so use Git or the CLI to be sure the function is built.

## AI analysis and recommendations (free Gemini / Groq)

The **Insights -> AI analysis** tab writes a plain-language **consumption trend** analysis (last 6 months, last 6 weeks,
last 7 days, budget, water by submeter) followed by **recommendations** tagged High / Medium / Low, and you can ask
questions such as "why was electricity high on the 9th?". It runs through your Netlify site, so the keys stay private.

1. Get a free key from **Google AI Studio** (https://aistudio.google.com/apikey) and/or **Groq** (https://console.groq.com/keys).
2. In Netlify -> **Environment variables** add `GEMINI_API_KEY` (main) and/or `GROQ_API_KEY` (used if Gemini fails or is out of free quota).
   Optional: `GEMINI_MODEL` (by default it tries `gemini-flash-latest`, then `gemini-flash-lite-latest` if the first is out of free quota) and `GROQ_MODEL` (by default it tries `llama-3.3-70b-versatile`, then `openai/gpt-oss-120b`, then `llama-3.1-8b-instant`, so a 404 "model_not_found" on one model moves on to the next). Model names change over time; if one is retired, set the new name here.
3. Redeploy, sign in, open **Insights -> AI analysis** and click **Analyze this month**.

Only a summary of figures is sent (totals, trends, budgets, meter names), never your password. The answers are AI-written
from those figures, so check key numbers before acting. The AI runs in a Netlify **background function** (no 10-second limit):
the page starts it, then checks for the answer every second or two, so a slow answer just takes a little longer.
It needs the files `netlify/functions/ai-run.mjs`, `netlify/functions/ai.mjs` and `netlify/lib/aiCore.mjs`; after deploying,
**Functions** should list `ai` and `ai-run` (shown as a background function).

## LPG in cubic metres
LPG is entered, shown and reported in **m³** (it was kg). Readings you already saved keep their numbers, so if any
were entered in kg, edit or re-enter them in m³. The "rough carbon view" on the Insights tab now covers electricity
only, because the kg-based LPG factor doesn't apply to m³.

## Occupancy (monthly %)
The **🏢 Occupancy** card (under *Add a reading*) takes one percentage per month: pick the month, type the average
occupancy of the building (above 0, up to 100), and press **Save occupancy**. Clear the box and save to remove a month.
It is stored online with your readings, so every device sees it. Recent months show as buttons you can click to edit.

What it is used for, once the current month **and** last month have a value:
- **Insights tab:** a banner with both months' occupancy, an *Occupancy* row and a *Use per occ. point* row on each
  utility (same days compared), a sentence on how much use is expected at this occupancy, and recommendations that say
  whether a change is explained by occupancy or is a real change in efficiency.
- **AI analysis (dashboard tab, PDF and email):** the AI gets the occupancy figures and the use per occupancy point, and
  is told to separate occupancy-driven changes from efficiency changes. It is told not to guess when a month is missing.
- **PDF cover:** an *Occupancy · use per occupancy point* strip with each utility's change.
- **Email:** an *Occupancy* block, plus an alert line when a utility's use per occupancy point moves by 10% or more.
- With no occupancy entered, the daily email adds a one-line reminder and nothing else changes.

## Water submeters
Choose **Water** in *Add a reading* and two extra boxes appear: **Submeter name** and **Location**.
Leave them empty for the main (billed) meter. Names you used before are suggested as you type, and the location
fills in by itself. Every water reading counts toward the water total, and the water card shows a
**Water by meter** breakdown (consumption, cost and share per meter) and the PDF's water page has a **Water by meter** table with each submeter's consumption and cost for today, this week and this month.
Old readings keep working as "Main meter".

## PDF report

A 6-page A4 PDF in the dashboard's brown and tan theme (fewer pages if the AI analysis or the forecast isn't available):
- **Page 1, overview:** month-to-date cost, consumption, budget used and projection for electricity, water and LPG;
  a today / this week / this month table with total cost; key points; and a 6-month cost trend.
- **One page each for Electricity, Water and LPG:** **daily** (last 7 days), **weekly** (last 6 weeks, Monday to Sunday,
  with change vs the previous week) and **monthly** (last 6 months, budget vs actual, over/under).
  Water also shows billed, residential (deducted) and common-area consumption. Cost is on the billed total.
- **AI analysis page (page 2):** the same Summary, Consumption trend and Recommendations
  (High / Medium / Low) as the dashboard's AI tab, written from the last 6 months, 6 weeks and 7 days,
  including water submeters. It needs `GEMINI_API_KEY` and/or `GROQ_API_KEY` (see the AI section).
  Without a key, or if the AI is busy or out of free quota, the report still goes out and that page says
  why the analysis wasn't available.
- **Weather outlook page (last page):** a 7-day forecast for Taguig City (Bonifacio Global City, near the Manila American Cemetery): daily high and low (°C), average and range of relative
  humidity (%), chance of rain and conditions, with a temperature chart and a humidity chart. The same forecast is in
  the email, and the AI uses it: the AI page gets an extra **Energy savings this week** section that links the hot,
  humid and rainy days to electricity (cooling) use, with a priority tag on each action. Data is free from [Open-Meteo](https://open-meteo.com) (no key needed).
  If the weather service can't be reached the report goes out without that page. Optional Netlify variables:
  `WEATHER_LAT`, `WEATHER_LON`, `WEATHER_PLACE` (use another location) and `WEATHER=off` (leave weather out).
- **Indoor conditions page (before the weather page):** read from your Condensation Monitor. It shows the building's average
  humidity (last 30 days and last 7 days), the share of readings above 70% RH, how many locations are at high risk or on watch
  for condensation (dew point margin), the humidiest locations, **AC units not operating** (tag, status, since when), and a
  daily humidity chart. See "Indoor conditions from the Condensation Monitor" below.
- Every number comes from the readings you entered: cost = consumption x rate.
- **Slower now:** **✉ Send report** and **⬇ Download PDF** wait for the AI to write first, so they can take
  a few minutes (the AI is given up to 3 minutes to think, plus up to 2 minutes on the backup service). They run as background functions, so Netlify's 10-second limit doesn't apply.

## Email reports with Gmail (button + automatic emails)

The **✉ Send report** button (next to Lock) emails a summary right away, with a **PDF report attached**.
The **⬇ Download PDF** button saves the same PDF to your device without sending anything (no Gmail needed). The same report is sent
automatically: by default every day at **6:00 PM Philippine time**, or weekly or monthly at a time you choose (see below). It covers electricity, water (with the
residential deduction) and LPG: today's readings, month to date, budget used, month-end
projection, change vs the same days last month, and alerts.

### Connect your Gmail (about 5 minutes)
1. Turn on **2-Step Verification** for the Gmail account: https://myaccount.google.com/security
2. Create an **App password**: https://myaccount.google.com/apppasswords
   (name it "Aurelia"). Google shows a 16-letter code, so copy it.
   If that page isn't offered, the account is probably a work/school account, uses only
   security keys for 2-Step Verification, or has Advanced Protection. Use a personal Gmail
   instead, or a different mail service.
3. In Netlify, open **Project configuration → Environment variables** and add:

   | Key | Value |
   |---|---|
   | `GMAIL_USER` | the Gmail address that sends the report |
   | `GMAIL_APP_PASSWORD` | the 16-letter app password (not your normal Gmail password) |
   | `REPORT_TO` | *(optional)* who receives it; comma-separated for several. Default: `GMAIL_USER` |
   | `SITE_URL` | *(optional)* your site address, so the email has an "Open the dashboard" link |
   | `REPORT_TZ` | *(optional)* time zone for "today". Default `Asia/Manila` |
   | `DAILY_REPORT` | *(optional)* set to `off` to stop all automatic emails (the button still works) |

4. **Redeploy** (Deploys → Trigger deploy). Variables only apply to new deploys.
5. Open the site, sign in and click **✉ Send report**. The message says where it went.

### No app password page? Connect Gmail with a Google sign-in key (OAuth)
This still sends from your own Gmail. It takes about 15 minutes, once.
1. Go to https://console.cloud.google.com, sign in with the Gmail account, and create a project named `Aurelia`.
2. **APIs & Services → Library**: search **Gmail API** and click **Enable**.
3. **OAuth consent screen** (or **Google Auth Platform → Branding / Audience**): choose **External**, app name `Aurelia`,
   your Gmail as the support and contact email. Under **Audience**, add your Gmail as a **test user**, then click
   **Publish app** (status "In production"). If it stays in "Testing", Google expires the key after 7 days.
   Google will show an "unverified app" warning later. That is normal for your own private app.
4. **Credentials → Create credentials → OAuth client ID → Web application**. Under **Authorized redirect URIs**
   add exactly `https://developers.google.com/oauthplayground`. Click **Create** and copy the **Client ID** and **Client secret**.
5. Open https://developers.google.com/oauthplayground. Click the gear icon, tick **Use your own OAuth credentials**,
   and paste the Client ID and secret.
6. In the left list, type this in the "Input your own scopes" box: `https://mail.google.com/` and click **Authorize APIs**.
   Sign in with your Gmail. On the warning, click **Advanced → Go to Aurelia (unsafe)** and allow.
7. Click **Exchange authorization code for tokens** and copy the **Refresh token** (starts with `1//`).
8. In Netlify → Environment variables add: `GMAIL_USER` (your Gmail address), `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`
   (secret) and `GMAIL_REFRESH_TOKEN` (secret). Optionally `REPORT_TO`.
9. Redeploy and click **✉ Send report**.
If it says the mail service rejected the login, the refresh token has expired or was copied wrongly. Repeat steps 5 to 7.
Don't paste the secret or refresh token in chat, GitHub or the code.

### No app password in your Google account? Use Brevo instead (free)
Some Gmail accounts don't get app passwords. Brevo sends the same report from your own Gmail address:
1. Sign up at https://www.brevo.com (free plan, about 300 emails a day).
2. **Senders, Domains & Dedicated IPs → Senders → Add a sender**: enter your Gmail address and click the
   link Brevo emails you to verify it.
3. **SMTP & API → SMTP → Generate a new SMTP key**. Copy the key. Note the **Login** shown on that page.
4. In Netlify → Environment variables, add:
   - `SMTP_HOST` = `smtp-relay.brevo.com`
   - `SMTP_PORT` = `587`
   - `SMTP_USER` = the Brevo **Login** from step 3
   - `SMTP_PASS` = the SMTP key (mark it secret)
   - `MAIL_FROM` = the Gmail address you verified in step 2
   - `REPORT_TO` = who receives the report (optional; default is `MAIL_FROM`)
5. Redeploy, then click **✉ Send report**. If both Gmail and SMTP settings exist, SMTP is used.
Any other SMTP service works the same way with its own host, login and key.

### Choose who receives the reports and how often (no redeploy needed)
Click **✉ Report emails** next to **Send report**. The panel has:
- **Recipients:** one row per person with a **Name** box (optional) and an **Email** box. Edit any box, use **✕** to
  remove a row and **+ Add recipient** to add one (up to 10). Names show in the email's To line.
- **How often:** **Daily**, **Weekly** (pick the weekday), **Monthly** (pick a day 1 to 28, or the last day) or **Off**,
  and the **time** (Philippine time). The default is Daily at 6:00 PM.

Click **Save**. Both settings are stored online, so every phone and laptop sees the same list. The names, the count and the
schedule are also shown in a line next to the buttons, so you can see them without opening the panel. The **✉ Send report**
button sends to the same list. If the list is empty, the address set in Netlify (`REPORT_TO`, or the sender address) is used.
The sending account itself (Gmail, OAuth or Brevo) still has to be set up in Netlify as described above.

Weekly and monthly emails use the same report (daily, weekly and monthly tables, AI analysis, weather page). The subject says
"Daily", "Weekly" or "Monthly".

### How the schedule runs
`netlify/functions/daily-report.mjs` wakes up **every hour, on the hour**, reads the schedule you saved and sends only when the
day and hour match. At most one automatic email goes out per day. The report is built by the background function
(`report-run`), so it can arrive a few minutes after the chosen time. If that function can't be reached, the email is still
sent, without the AI analysis. Scheduled functions only run on the **published production deploy**, not on deploy previews.
Set `DAILY_REPORT=off` in Netlify to stop all automatic emails, whatever the schedule says.

### Test it
- Click **✉ Send report** on the dashboard: it sends right away, to the saved recipients.
- To see the schedule working, save a time a few minutes ahead: for example, if it is 2:35 PM, choose 3:00 PM. The email
  arrives soon after 3:00 PM. **Functions → daily-report → Run now** only sends if the current hour matches the saved schedule.

### If it fails
- "Email isn't set up yet": `GMAIL_USER` or `GMAIL_APP_PASSWORD` is missing, or you haven't redeployed.
- "Gmail rejected the login": wrong address or app password. Create a new app password.
- "AI analysis skipped": the report was sent without the AI page. The note says why (no key, free limit reached, too slow).
- Anything else: **Netlify → Functions → report-run / daily-report → logs**.
- Never put the app password in the code or in GitHub. Keep it in Netlify's variables only.

## Check it works
1. Open your `*.netlify.app` address — you should see the lock screen.
2. Enter the password, add a reading.
3. Open the same address on your phone (or another browser), sign in, and the reading is there.

If the lock screen says it can't reach the storage service, the function didn't deploy:
check **Netlify → Functions** for `data`, then redeploy.
If it says the server isn't set up, `APP_PASSWORD` is missing.

## Good to know
- **Change the password:** edit `APP_PASSWORD` in Netlify, redeploy. Everyone is signed out.
- **Sync:** each device refreshes every 30 seconds and whenever you return to the tab.
- **Staying signed in:** the "Remember me" box keeps a device signed in for 30 days;
  otherwise it lasts until the tab closes (max 1 day).
- **Old data on a device:** the first time you sign in on a device that has readings saved from
  the earlier version, it offers to copy them online. Copying twice never creates duplicates.
- **Backups:** Netlify stores the data, but nothing exports it automatically.
- The page tells search engines not to index it.

## Updating a site that is already live
Reports need the `netlify/` folder, `package.json` and `public/index.html` from this version,
so upload those (keep the folders), then add the Gmail variables and redeploy.
Later versions usually change only `public/index.html`. In GitHub, open `public/index.html`,
click the pencil (Edit), paste the new file's contents (or use **Add file → Upload files**
and drop the new `index.html` into the `public` folder), then **Commit**. Netlify redeploys on its own.

## Keep the folder structure when uploading to GitHub
The repo must have `public/`, `netlify/functions/` and `netlify.toml` at the top level.
Unzip first, then drag the **folders** into GitHub's upload page (not the zip, and not
individual files), or the build fails with "Deploy directory 'public' does not exist".

## Indoor conditions from the Condensation Monitor

The reports and the AI use the temperature, humidity and AC status that your technicians log in the Condensation Monitor.
Nothing needs to be uploaded: each time a report or an AI analysis runs, the site reads the monitor's saved data file
from GitHub and summarises the last 30 days (and last 7 days).

- **Where it reads from (defaults):** repository `advinculashiftengineer-cell/condensation-monitor`, branch `data-from-main`,
  file `data/db.json`. Change them with the Netlify variables `AC_MONITOR_REPO` (`owner/repo`), `AC_MONITOR_BRANCH`
  and `AC_MONITOR_PATH`. `AC_MONITOR=off` leaves the indoor data out.
- **Where it shows:** the PDF's **Indoor conditions** page, the email, the report's AI analysis, and the dashboard's AI tab
  (the server adds the indoor and forecast context to the request, so questions like "why is humidity high this week?" can use it).
- **What the AI gets:** average, minimum and maximum temperature and RH, the share of readings above 60% and 70% RH, the
  dew point margin (the same maths and limits as the monitor: under 1 °C is high risk, under 3 °C is watch), the humidest
  locations, the tightest margins, AC units that are not operating, and a 14-day humidity trend. It is told to compare indoor RH
  with the forecast humidity, to cite locations and AC tags exactly as given, and not to invent readings.
- **Data clean-up:** an indoor reading above 38 °C or below 10 °C is left out, and a surface temperature under 10 °C is treated
  as a typing slip (the air temperature is used for that reading's margin). The PDF does not list these.
- **If the monitor can't be reached,** reports still go out; they just have no indoor page.
- **Private repository?** Your monitor's repository is currently **public**, so anyone can read `data/db.json`
  (technician names and readings). To make it private: GitHub > the repository > Settings > Danger Zone > Change visibility.
  The monitor keeps working (it uses its own `GITHUB_TOKEN`). Then give this site read access: create a fine-grained token
  with **Contents: Read** on that one repository and add it in Netlify as `AC_MONITOR_TOKEN`.

## What's in this version
- Residential water consumption entry per month, deducted from the billed total
- Dark brown / tan theme with serif headings
- AI trend analysis and recommendations (Gemini / Groq)
- PDF report (daily, weekly, monthly) with an AI analysis page, attached to the emails, plus a Download PDF button
- Monthly occupancy % entry, with electricity, water and LPG judged per occupancy point in Insights, the AI, the PDF and the email
- Indoor conditions (temperature, RH, dew point margin, AC status) from the Condensation Monitor in the PDF, email and AI
- ✉ Send report button + automatic Gmail report: daily, weekly or monthly, with recipients (names and emails) set on the dashboard
- Server-side password (`APP_PASSWORD`), online storage, sync across devices


## Water: common area only
Water is charged to the administration for the common area only: **common area = billed water - the units' water**. A switch in the Water budget card, **Deduct the submeters**, chooses what is taken off the bill. It is saved per month, so each month can use either way.

- **Off (default): residential entry.** Enter the units' consumption once a month in m3. All the water readings are the bill.
- **On: submeters.** The bill is the readings **without** a submeter name (the main meter). The readings **with** a submeter name are deducted from it.

Either way the deduction is taken off at the month's average rate, and cost, budget comparison, charts, Insights, AI analysis, email and PDF all use the common-area figure. A month with nothing to deduct shows the full billed water, and the app says so. The switch is stored as a small marker reading named `wbasis-YYYY-MM`; it never shows in the readings table.
