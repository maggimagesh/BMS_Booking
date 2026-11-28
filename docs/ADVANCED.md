# Technical details

The [README](../README.md) covers everyday setup. This page is for changing
how the checker works, or running it somewhere other than GitHub.

## How a theatre counts as "open"

For each theatre and each watched date, the checker loads that theatre's page
for that date and reads the movies listed there. A theatre counts as open only
when all of these are true:

- the page really is for the requested date. BookMyShow quietly shows today's
  list when a date isn't open yet, and TicketNew and District only offer the
  dates in their date strip;
- a movie on the page matches `MOVIE_NAME`, ignoring capital letters and
  punctuation (so `big movie` matches `The Big Movie: Part 2 (UA16+)`);
- that movie has at least one show time that can be booked. TicketNew and
  District sometimes list a show early with "No tickets are available for this
  show" under it, and those shows don't count.

Only the theatre's own listing is read. City-wide "now showing" rails, nearby
theatres and FAQ sections on the same page are ignored, because they name
movies the theatre may not be showing.

A page that can't be loaded or doesn't look like a theatre page counts as a
failed check, never as "not open". After `BLOCK_ALERT_THRESHOLD` (3) failed
checks in a row, the warning email goes out once.

## Every setting

Settings go in **Settings → Secrets and variables → Actions**. For the first
three, the checker uses the first value it finds, in this order: the **Run
workflow** form (manual runs only), a repository variable, then a repository
secret. Nothing is built in: when one is missing or unusable (a bad date, or
no usable theatre link), the run prints `SETUP NEEDED` with what to add and
exits with an error before loading any page. That sends no email, uses no
credits, leaves `state.json` alone and doesn't count toward the warning email.

| Name | Kind | Purpose |
| ---- | ---- | ------- |
| `MOVIE_NAME` | variable | Part of the movie title. |
| `WATCH_DATES` | variable | Dates, comma-separated: `2026-12-17`, `20261217`, `17-12-2026`, `17/12/2026` or `17.12.2026`. |
| `WATCH_WEEKDAY`, `DATES_TO_CHECK` | variables | Advanced, instead of `WATCH_DATES`: watch the next `DATES_TO_CHECK` (2) dates that fall on this weekday (`monday`, or 0 = Sunday to 6 = Saturday). |
| `THEATRE_LINKS` | variable | Theatre page links from BookMyShow, TicketNew or District, separated by commas, spaces or new lines. `VENUE_URLS`, the older name, still works. |
| `STOP` | variable | Any value pauses every run without loading pages. Delete it to resume. |
| `FIRECRAWL_API_KEY` | secret | Reads pages through Firecrawl. Without it, a browser on the GitHub runner is used, which the ticket sites usually block, and District pages are not read at all. |
| `TO_EMAIL` | secret | Where alerts go. |
| `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_FAILURE_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY` | secrets | EmailJS sending details. Both templates use `{{to_email}}`, `{{subject}}` and `{{message}}`. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `CALL_TO_NUMBER` | secrets | Optional, all four together. When set, each run that finds a new opening places one phone call to `CALL_TO_NUMBER` through Twilio (`call.js`), after the email, and logs whether it was answered, missed or failed. A failed call is logged and never stops the email or the run. The Run workflow form's **Test call** box (`TEST_CALL=true`) places only a test call: no page is read and `state.json` is unchanged. |
| `PROXY_URL` | secret | Proxy for the browser mode only. |

The theatre links are tidied and checked by `config.js` before anything is
fetched. When some links are usable and others aren't, the usable theatres are
still checked, then the run ends with `SETUP NEEDED` naming the bad links and a
red cross, so it can't be missed. A bad link doesn't count toward the warning
email.

## Files

| File | What it does |
| ---- | ------------ |
| `check.js` | Runs a check: reads the settings, loads each page, decides, emails, updates `state.json`. |
| `config.js` | Reads and checks the movie, dates and theatre links. |
| `call.js` | The optional Twilio phone call. |
| `extract.js` | Reads BookMyShow, TicketNew and District pages. |
| `state.json` | Which alerts were already sent and how many checks in a row failed. The workflow commits it after every run. Don't delete it unless you want to reset that record. |
| `stealth.js`, `fingerprint.js` | Browser mode only (no Firecrawl key). |
| `test/` | `npm test` runs the page readers against saved copies of real Firecrawl pages. |

Alerts are remembered per movie, theatre and date, so changing `MOVIE_NAME`
starts fresh.

## Running it on your own computer

```bash
npm install
cp .env.example .env     # then fill in .env
npm run check:local
npm test                 # page-reader tests, no network
```

`.env` is ignored by Git; keep it that way, because it holds your keys. Without
`FIRECRAWL_API_KEY`, run `npm run browsers` once to install the browser.

A local run needs the same three settings in `.env`: `MOVIE_NAME`,
`WATCH_DATES` and `THEATRE_LINKS`.

## Starting checks from cron-job.org

cron-job.org cannot run this Node.js project directly. Instead, it can call the
GitHub API to start the existing workflow_dispatch workflow. GitHub then runs
the project with the same repository variables, secrets, browser setup, and
state handling.

### 1. Prevent duplicate schedules

If you are moving to cron-job.org permanently, remove or comment out only the
schedule section in .github/workflows/check-movie.yaml, while keeping
workflow_dispatch. Commit and push that change. Do **not** disable the whole
workflow: a disabled workflow cannot be started by the API.

The trigger section should begin like this after the change:

~~~yaml
on:
  workflow_dispatch:
    inputs:
      # keep the existing inputs below this line
~~~

If you leave the built-in schedule enabled, both schedulers can start runs. The
workflow will serialize them and state prevents duplicate ticket emails, but it
creates unnecessary requests and Actions usage.

### 2. Create a narrowly scoped GitHub token

In GitHub, open **Settings → Developer settings → Personal access tokens →
Fine-grained tokens**.

- Limit the token to this one repository.
- Give it **Actions: Read and write** repository permission.
- Set an expiry date and copy the token immediately.

Store this token only in cron-job.org's request header. It is a credential: do
not place it in the repository, GitHub variables, or the cron job URL. GitHub's
[workflow dispatch API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
requires Actions: write for a fine-grained token.

### 3. Create the cron-job.org HTTP job

In [cron-job.org](https://cron-job.org/), create a new job with these settings.
Replace YOUR_OWNER, YOUR_REPOSITORY, and YOUR_BRANCH with your fork's values.
YOUR_BRANCH is usually main or master.

| Field          | Value |
| -------------- | ----- |
| Title          | Movie booking checker |
| URL            | https://api.github.com/repos/YOUR_OWNER/YOUR_REPOSITORY/actions/workflows/check-movie.yaml/dispatches |
| Request method | POST |
| Request body   | {"ref":"YOUR_BRANCH"} |
| Header         | Authorization: Bearer YOUR_FINE_GRAINED_TOKEN |
| Header         | Accept: application/vnd.github+json |
| Header         | Content-Type: application/json |
| Schedule       | Every hour at minute 0, with the time zone set to yours (for India, Asia/Kolkata gives 12:00 AM, 1:00 AM and so on). Each run spends Firecrawl credits. |

Enable failure notifications in cron-job.org as an extra signal that the GitHub
API request itself failed. A successful dispatch normally returns a no-content
response; the actual checker result will appear in the GitHub Actions run.

cron-job.org supports custom HTTP methods, headers, and request bodies. Its
[job setup documentation](https://docs.cron-job.org/creating-cron-jobs.html)
and [REST API reference](https://docs.cron-job.org/rest-api.html) are useful if
its UI changes.

### 4. Test the external trigger

Use cron-job.org's **Run now** option, then open the repository's **Actions**
tab. A new **Check Movie Bookings** run should appear. If cron-job.org shows
401 or 403, recreate the GitHub token, confirm its repository selection, and
confirm it has **Actions: Read and write** permission.

