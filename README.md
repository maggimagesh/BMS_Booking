# BookMyShow IMAX Availability Checker

I built this to avoid repeatedly refreshing BookMyShow while waiting for tickets
to open. It watches a chosen movie, city, and format page, then emails me when
one of the dates I care about becomes bookable.

It is a notification tool only. It does not log in, reserve seats, add anything
to a cart, or complete a booking.

## How it works

On each run, the checker opens the BookMyShow buytickets page for the event I
configured. It reads the page's server-rendered state and checks the availability
status of the relevant dates. By default, it watches the next two Mondays in
India time (IST).

When a watched date opens:

- it sends an EmailJS email with a direct BookMyShow link;
- it records that alert in state.json, so the same date is not emailed again;
- if the date later disappears, its alert is re-armed.

The workflow also detects when it cannot reliably read the page (for example, a
Cloudflare block or a page-layout change). After three consecutive failed runs,
it sends a separate failure email and uploads the returned HTML and screenshot
as a GitHub Actions artifact.

The checker makes one BookMyShow page request per run. Please keep the cadence
reasonable and comply with BookMyShow's terms and policies.

## Use your own copy

1. Fork this repository, or clone it into a repository you control.
2. Keep .github/workflows/check-imax.yml; it is the GitHub Actions runner.
3. Configure EmailJS and repository settings as described below.
4. Run the **Check IMAX Availability** workflow once manually and verify that
   you receive the test result in the Actions log.

For GitHub Actions, open **Settings → Actions → General** and allow workflows
to have **Read and write permissions**. The workflow needs this to commit the
updated state.json file after each run. Without it, the checker can run but
will forget which alerts it has already sent.

## Configure the movie, city, format, and dates

### Find the target URL

Open the exact BookMyShow listing you want to watch and copy its buytickets
URL. It must contain the correct city and event code, for example:

~~~
https://in.bookmyshow.com/movies/chennai/example-film/buytickets/ET01234567
~~~

Use the URL **without a trailing date**. The event code is format-specific, so
the 2D, IMAX, 3D, and other listings for the same film may have different URLs.
Choose the listing for the format you actually want.

### Repository variables

In GitHub, go to **Settings → Secrets and variables → Actions → Variables** and
add the following values.

| Variable        | Required | Value |
| --------------- | -------- | ----- |
| TARGET_URL_BASE | Yes      | The buytickets URL found above, with no trailing date. |
| WATCH_DATES     | No       | Specific dates to watch, comma-separated: 2026-08-15,2026-08-22. This overrides the weekday settings. |
| WATCH_WEEKDAY   | No       | Weekday to watch, such as monday or friday. Names and 0–6 (0 is Sunday) work. Default: monday. |
| DATES_TO_CHECK  | No       | Number of upcoming matching weekdays to watch. Default: 2. |
| STOP            | No       | A non-empty value pauses every run. Delete the variable to resume; STOP=0 also pauses it. |

Use either WATCH_DATES or the weekday settings:

~~~
# Watch the next two Fridays
WATCH_WEEKDAY=friday
DATES_TO_CHECK=2

# Or watch only these exact dates
WATCH_DATES=2026-08-15,2026-08-22
~~~

BookMyShow generally exposes only a short booking window. A future date may
correctly show as unavailable until it enters that window.

## Watch specific cinemas for a movie (venue mode)

Use this when you care about *where*, not just *when*: for example, "tell me
when Avengers: Doomsday opens at Rakki Cinemas, Kelambakkam and Vettri,
Chromepet". Instead of a movie page, the checker loads each cinema's own
BookMyShow page for each watched date and looks for the movie in its list.
Cinema pages list every language and format, so you do not need to pick an
event code.

Set these repository variables:

| Variable   | Value |
| ---------- | ----- |
| VENUE_URLS | Cinema buytickets URLs, comma-separated, **no trailing date**. |
| MOVIE_NAME | Part of the movie title, matched case-insensitively, e.g. doomsday. |
| WATCH_DATES| The dates you want, e.g. 2026-12-17,2026-12-18. |

To find a cinema URL, open BookMyShow, pick your city, open **Cinemas**, select
the cinema, and copy the address up to the venue code. For example:

~~~
VENUE_URLS=https://in.bookmyshow.com/cinemas/chennai/rakki-cinemas-omr-kelambakkam/buytickets/RAKK,https://ticketnew.com/movies/thiruvallur/vettri-theatres-rgb-laser-chrompet-chennai-c/4891
MOVIE_NAME=doomsday
WATCH_DATES=2026-12-17
~~~

Cinemas that are not on BookMyShow can be listed by their TicketNew cinema
page instead (as Vettri, Chromepet is above): copy the address from
ticketnew.com up to the cinema id, without `?fromdate=`. The checker loads it
with `?fromdate=<date>` and reads only that cinema's own listing, not the
city-wide "Now Showing" rail further down the page.

When VENUE_URLS is set, TARGET_URL_BASE is ignored. You get one email per
cinema per date, listing the languages, formats and show times found. Each run
makes one request per cinema per date, so keep both lists short.

If BookMyShow has no shows yet for a requested date at that cinema, it serves
today's list instead; the checker detects that and reports "date not open at
this cinema yet" rather than a false alert.

TicketNew sometimes lists a show before it sells tickets for it, with "No
tickets are available for this show" under the time. Those shows do not count
as open.

### Read the pages through Firecrawl (recommended on GitHub Actions)

BookMyShow and TicketNew refuse GitHub's runners with HTTP 403, whatever the
browser looks like. With a FIRECRAWL_API_KEY secret set, venue mode fetches
each cinema page through [Firecrawl](https://www.firecrawl.dev)'s scrape API
instead, from Firecrawl's servers, and reads the markdown it returns. No
browser is started, and the browser download step is skipped.

1. Sign up at firecrawl.dev and copy your API key (it starts with `fc-`).
2. In GitHub, open **Settings → Secrets and variables → Actions → Secrets →
   New repository secret**, name it `FIRECRAWL_API_KEY`, and paste the key.

Each page costs 1 Firecrawl credit, so a run costs one credit per cinema per
watched date. The free plan has 1,000 credits a month: two cinemas and one
date, checked hourly, is 48 a day. Every extra trigger (cron-job.org, manual
runs) spends credits too. A failed Firecrawl call counts as a failed run, so
the "checker is blocked" email still covers running out of credits.

Without the secret, the checker uses the local browser as before.

## Configure email alerts with EmailJS

EmailJS delivers both the ticket-open alert and the checker-failure alert.

1. Create an account at [EmailJS](https://www.emailjs.com/).
2. Open **Email Services**, connect an email provider, and send its test email.
3. In **Email Templates**, create two templates:
   - a ticket-open template;
   - a failure-warning template.
4. In both templates set:
   - **To Email** to {{to_email}};
   - subject to {{subject}};
   - message/body to {{message}}.
5. On **Account → Security**, enable non-browser/API use and create or reveal a
   private key. This project runs from Node.js on GitHub, not from a browser.

EmailJS provides the values in its dashboard:

| Value needed | Where to get it |
| ------------ | --------------- |
| Service ID   | Open **Email Services** and select the connected service. |
| Template IDs | Open **Email Templates** and select each template. |
| Public key   | **Account** page. |
| Private key  | **Account → Security** after enabling private-key/API access. |

The send request needs the service ID, template ID, public key, and template
parameters; this is the EmailJS REST API contract. See the [EmailJS send API](https://www.emailjs.com/docs/rest-api/send/)
and [EmailJS template guide](https://www.emailjs.com/docs/user-guide/creating-email-templates/)
if the dashboard changes.

### Repository secrets

In GitHub, open **Settings → Secrets and variables → Actions → Secrets** and
create these secrets. Do not commit any of them to .env, state.json, or the
repository.

| Secret                      | Required                | What to store |
| --------------------------- | ----------------------- | ------------- |
| TO_EMAIL                    | Yes                     | The email address that should receive alerts. |
| EMAILJS_SERVICE_ID          | Yes                     | EmailJS service ID. |
| EMAILJS_TEMPLATE_ID         | Yes                     | Ticket-open template ID. |
| EMAILJS_FAILURE_TEMPLATE_ID | Yes, for failure emails | Failure-warning template ID. |
| EMAILJS_PUBLIC_KEY          | Yes                     | EmailJS public key. |
| EMAILJS_PRIVATE_KEY         | Yes                     | EmailJS private key. Keep this private. |
| PROXY_URL                   | No                      | A residential proxy URL, such as http://user:password@host:port, only if BookMyShow blocks the runner IP. |
| FIRECRAWL_API_KEY           | No, but recommended     | Firecrawl API key. Venue mode then reads pages through Firecrawl instead of a browser on the runner. See "Read the pages through Firecrawl". |

TO_EMAIL is not a credential, but I still store it as a secret because the
workflow reads it from the secrets store and it avoids exposing a personal email
address in repository settings.

## Run and verify GitHub Actions

Go to **Actions → Check IMAX Availability → Run workflow**. Leave the inputs
blank to use the repository variables, or use watch_dates for a one-off test.

Check that the log shows the target URL, the watched dates, and a result for
each date. If a run cannot read the page, download its **debug-artifacts**
artifact from the workflow run before changing anything.

The included schedule triggers at :02, :17, :32, and :47 of every hour. Runs
are serialized so they cannot race while updating state.json.

## If the GitHub Actions schedule is unreliable: trigger it with cron-job.org

cron-job.org cannot run this Node.js project directly. Instead, it can call the
GitHub API to start the existing workflow_dispatch workflow. GitHub then runs
the project with the same repository variables, secrets, browser setup, and
state handling.

### 1. Prevent duplicate schedules

If you are moving to cron-job.org permanently, remove or comment out only the
schedule section in .github/workflows/check-imax.yml, while keeping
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
| Title          | BookMyShow availability checker |
| URL            | https://api.github.com/repos/YOUR_OWNER/YOUR_REPOSITORY/actions/workflows/check-imax.yml/dispatches |
| Request method | POST |
| Request body   | {"ref":"YOUR_BRANCH"} |
| Header         | Authorization: Bearer YOUR_FINE_GRAINED_TOKEN |
| Header         | Accept: application/vnd.github+json |
| Header         | Content-Type: application/json |
| Schedule       | Every 15 minutes, preferably at minutes 02, 17, 32, and 47 |

Enable failure notifications in cron-job.org as an extra signal that the GitHub
API request itself failed. A successful dispatch normally returns a no-content
response; the actual checker result will appear in the GitHub Actions run.

cron-job.org supports custom HTTP methods, headers, and request bodies. Its
[job setup documentation](https://docs.cron-job.org/creating-cron-jobs.html)
and [REST API reference](https://docs.cron-job.org/rest-api.html) are useful if
its UI changes.

### 4. Test the external trigger

Use cron-job.org's **Run now** option, then open the repository's **Actions**
tab. A new **Check IMAX Availability** run should appear. If cron-job.org shows
401 or 403, recreate the GitHub token, confirm its repository selection, and
confirm it has **Actions: Read and write** permission.

## Run it locally

Local runs are useful for testing configuration before committing anything:

~~~bash
npm install
npm run browsers
cp .env.example .env
# Fill in TARGET_URL_BASE and the EmailJS values in .env
npm run check:local
~~~

.env is ignored by Git. Keep it that way.

The local-only tuning values in .env.example are:

| Variable              | Default | Purpose |
| --------------------- | ------- | ------- |
| MAX_ATTEMPTS          | 3       | Page-load attempts in a single local run. |
| BLOCK_ALERT_THRESHOLD | 3       | Consecutive unreadable runs before a failure email. |
| FINGERPRINT_SEED      | Random  | Replays a fingerprint printed in an earlier log for debugging. |

The hosted workflow currently fixes the failure threshold at three and accepts a
fingerprint seed only through the manual workflow input. Adding these names as
repository variables will not change the hosted workflow.

## Operational notes

- state.json is intentionally committed by GitHub Actions. It holds the
  notification history and consecutive-failure count; do not delete it unless
  you deliberately want to reset those records.
- Set STOP to any non-empty value to pause safely. It makes no BookMyShow
  request and does not alter state.json.
- If BookMyShow blocks a GitHub-hosted IP, PROXY_URL is the available
  configuration escape hatch. It should be a legitimate proxy you are
  authorized to use.
- A CAPTCHA, an IP ban, or a BookMyShow page redesign can still prevent this
  checker from working. Treat its failure email as a prompt to check manually.
