# Movie Booking Alert

Get an email the moment a movie opens for booking at the theatres you care about.

You tell it three things: the **movie**, the **date**, and the **theatres**. Every
hour it looks at those theatres' pages on BookMyShow, TicketNew or District. As
soon as the movie has shows you can book on your date, it emails you the show
times and a link to book.

It only watches and emails. It never logs in, picks seats or pays for anything.
You book the tickets yourself.

---

## What you need

All of these are free:

- A **GitHub** account (github.com). This is where the checker runs.
- A **Firecrawl** account (firecrawl.dev). This reads the ticket pages for the checker.
- An **EmailJS** account (emailjs.com). This sends the alert emails.

Setting it up takes about 20 minutes, once. After that, changing the movie,
date or theatres takes a minute and needs no code.

---

## Step 1: Make your own copy

1. Sign in to GitHub and open this project's page.
2. Click **Fork** (top right), then **Create fork**. You now have your own copy.
3. In your copy, open the **Actions** tab. If GitHub asks, click
   **I understand my workflows, go ahead and enable them**.
4. Open **Settings → Actions → General**. Under **Workflow permissions**, choose
   **Read and write permissions** and click **Save**. The checker needs this to
   remember which alerts it has already sent, so you don't get the same email
   every hour.

> **Where are "Settings"?** Every page below starts from your copy of the
> project on GitHub. **Settings** is the last tab along the top. Inside it,
> **Secrets and variables → Actions** is in the menu on the left.

---

## Step 2: Choose the movie, date and theatres

Open **Settings → Secrets and variables → Actions**, click the **Variables**
tab, then **New repository variable**. Add these three, one at a time. The
**Name** must be typed exactly as shown. All three are needed: nothing is
filled in for you, and a check with one missing stops and tells you which.

| Name | What to put in it | Example |
| ---- | ----------------- | ------- |
| `MOVIE_NAME` | The movie's name, or a distinctive part of it. Capital letters and punctuation don't matter. | `the big movie` |
| `WATCH_DATES` | The date you want to watch it. For more than one date, separate them with commas. Write the date as year-month-day or day-month-year. | `2026-12-17` or `17-12-2026` |
| `THEATRE_LINKS` | The web address of each theatre's page (see below). For more than one theatre, put a comma between the links. A space after the comma is fine. | `https://in.bookmyshow.com/cinemas/chennai/some-theatre/buytickets/ABCD` |

For example, to watch two theatres, `THEATRE_LINKS` would hold:

```
https://in.bookmyshow.com/cinemas/chennai/some-theatre/buytickets/ABCD, https://www.district.in/movies/another-theatre-chennai-CD1234
```

### How to get a theatre's link

Use the theatre's own page, not the movie's page. You can mix sites, for
example one theatre from BookMyShow and another from District.

- **BookMyShow:** open bookmyshow.com, pick your city, open **Cinemas**, click
  the theatre, and copy the address from your browser's address bar. It looks like
  `https://in.bookmyshow.com/cinemas/<city>/<theatre>/buytickets/<CODE>`.
- **TicketNew:** open ticketnew.com, search for the theatre, click it, and copy
  the address. It looks like
  `https://ticketnew.com/movies/<city>/<theatre>-c/<number>`.
- **District:** open district.in, go to **Movies**, search for the theatre,
  click it, and copy the address. It looks like
  `https://www.district.in/movies/<theatre>-CD<number>`.

It's fine if the copied address has a date or extra text after a `?` at the
end. The checker removes them. If a link is wrong, for example a movie's page
instead of a theatre's, the run log tells you which link and why, and that
theatre is skipped.

> **Variables or secrets?** Use **Variables**. You can see and edit them
> later, and they show up in the run log. Secrets with the same names also
> work, but GitHub hides secret values everywhere, even in the log.

To **change** the movie, date or theatres later, go back to the **Variables**
tab, click the pencil next to the one you want to change, edit it, and save.
The next check uses the new values.

---

## Step 3: Add your Firecrawl key

Ticket sites block GitHub's computers, so the checker reads the pages through
Firecrawl instead.

1. Sign up at **firecrawl.dev**.
2. In your Firecrawl dashboard, find your **API key**. It starts with `fc-`. Copy it.
3. In GitHub, open **Settings → Secrets and variables → Actions**, stay on
   the **Secrets** tab, and click **New repository secret**.
4. Name: `FIRECRAWL_API_KEY`. Secret: paste the key. Click **Add secret**.

**How long the free plan lasts.** Firecrawl's free plan gives 1,000 credits a
month. Each check of one theatre for one date uses 1 credit, and the checker
runs every hour:

| Theatres × dates | Credits a day | Free plan lasts about |
| ---------------- | ------------- | --------------------- |
| 1 | 24 | a whole month |
| 2 | 48 | 3 weeks |
| 3 | 72 | 2 weeks |
| 4 | 96 | 10 days |

Each manual run uses credits too. When the credits run out, checks fail and
you get the "checker is blocked" email (see below). You can then wait for the
monthly refill or buy more credits on Firecrawl.

---

## Step 4: Set up the emails

### 4a. In EmailJS

1. Sign up at **emailjs.com**.
2. Open **Email Services → Add New Service**, choose your email provider (for
   example Gmail), connect it, and send yourself the test email.
3. Open **Email Templates → Create New Template**. In the template:
   - set **To Email** to `{{to_email}}`
   - set **Subject** to `{{subject}}`
   - set the message body to `{{message}}`

   Save it. This is your **alert template**.
4. Create a second template the same way. This is your **warning template**,
   for when the checker can't read the pages.
5. Open **Account → Security** and turn on **API access for non-browser
   applications**. On the same page, create a **Private Key**.

### 4b. In GitHub

Open **Settings → Secrets and variables → Actions**, stay on the **Secrets**
tab, and add each of these with **New repository secret**:

| Name | Where to find it |
| ---- | ---------------- |
| `TO_EMAIL` | The email address that should get the alerts. |
| `EMAILJS_SERVICE_ID` | EmailJS → **Email Services** → your service → **Service ID**. |
| `EMAILJS_TEMPLATE_ID` | EmailJS → **Email Templates** → the alert template → **Template ID**. |
| `EMAILJS_FAILURE_TEMPLATE_ID` | The same, for the warning template. |
| `EMAILJS_PUBLIC_KEY` | EmailJS → **Account** → **Public Key**. |
| `EMAILJS_PRIVATE_KEY` | EmailJS → **Account → Security** → **Private Key**. |

---

## Step 5: Run it once to test

1. Open the **Actions** tab and click **Check Movie Bookings** on the left.
2. Click **Run workflow** (on the right), leave every box empty, and click the
   green **Run workflow** button.
3. Wait a minute, then click the run that appears and open **check**, then
   **Check availability**.

From now on it also runs by itself every hour, at half past the hour UTC.
In India (IST) that is on the hour: 12:00 AM, 1:00 AM, 2:00 AM and so on.
You don't need to do anything else. GitHub sometimes starts these runs a few
minutes late; if you need it on the minute, see
[Starting checks from cron-job.org](docs/ADVANCED.md#starting-checks-from-cron-joborg).

**Want to try a different movie or theatre just once?** Fill in the boxes in
the **Run workflow** form. Those values are used for that one run only. Your
saved settings stay the same, and the hourly checks keep using them.

---

## Optional: get a phone call too

An email at 2 AM won't wake you. The checker can also ring your mobile with a
normal phone call when bookings open, and a voice reads out the movie and
theatre. It uses Twilio. A Twilio free trial needs no card and is enough for
this: it lasts 30 days and includes some free call minutes.

1. **Make a Twilio account** at twilio.com with your own mobile number. That
   number is verified as you sign up, and a trial can only call verified
   numbers.
2. **Get a Twilio phone number.** In the Twilio console, open **Phone
   Numbers → Manage → Active numbers**. If none is listed, get the free trial
   number the console offers.
3. **Allow calls to your country.** Open **Voice → Settings → Geo
   permissions** and make sure your country (for example India) is ticked.
4. **Add four secrets.** In GitHub, add repository secrets (Settings → Secrets
   and variables → Actions → **Secrets** → **New repository secret**). The SID
   and token are on the Twilio console's home page, under **Account Info**.

   | Name | Secret |
   | ---- | ------ |
   | `TWILIO_ACCOUNT_SID` | Your Account SID, starting with `AC`. |
   | `TWILIO_AUTH_TOKEN` | Your Auth Token. |
   | `TWILIO_FROM_NUMBER` | Your Twilio phone number with the country code, like `+15551234567`. |
   | `CALL_TO_NUMBER` | Your mobile number with the country code, like `+919876543210`. |

5. **Test it.** Open **Actions → Check Movie Bookings → Run workflow**, tick
   **Test call**, and click the green **Run workflow** button. Your phone
   should ring within a minute. A test call checks no theatre and uses no
   Firecrawl credits, and its log says whether the call was answered, missed
   or failed.

**So it really wakes you up:** save the Twilio number in your contacts, so
your phone doesn't treat it as an unknown or spam caller, and let that
contact ring through Do Not Disturb. Keep your phone's silent switch off at
night.

You get one call per check when bookings newly open, whatever the number of
theatres, together with the email. On a trial, each call starts with a short
Twilio notice before the message. When the trial ends, the call stops and the
email carries on as before.

---

## How to tell it's working

The top of the log shows what it checked:

```
Watching:    Thursday, 17 December 2026
Movie:       "the big movie"
Theatres:    2
   1. BookMyShow: https://in.bookmyshow.com/cinemas/...
   2. District: https://www.district.in/movies/...
Page reader: Firecrawl (2 credits per check, about 48 a day when run hourly)
Email:       set up
Phone call:  phone call to +91******3210 set up
```

Then it shows one line for each theatre. These mean:

| The log says | What it means |
| ------------ | ------------- |
| `ON SALE - ...` | **Bookings are open.** You get an email with the show times and a booking link, and a phone call if you set one up. |
| `date not open yet` / `date not in this cinema's date strip yet` | The theatre hasn't opened that date for booking yet. |
| `no shows listed at this cinema for this date yet` | The theatre has nothing on that date yet. |
| `cinema has shows this date, but not this movie (yet)` | The theatre is booking that date, but not for your movie. |
| `movie listed for this date, but no tickets on sale yet` | The movie is on the schedule, but the site isn't selling tickets yet. You get no email until it does. |
| `already emailed about this - not sending again` | Still open, and you were already told. |

A green tick next to the run means it worked. A red cross means a page or link
couldn't be read. The bottom of the log says which one and why. A line that
says `Email: NOT SET UP` means one of the email secrets in Step 4 is missing.

If the log starts with `SETUP NEEDED`, nothing was checked because one of the
three settings from Step 2 is missing or can't be used. The lines under it
name each one and show an example. Add or fix them, then run the workflow
again. This doesn't send an email or use Firecrawl credits.

---

## The emails you can get

- **"OPEN - (movie) at (theatre), (date)"**: bookings are open. It lists the
  show times and gives a link to book. You get **one** email per theatre per
  date. If shows close and open again, you get another.
- **"Movie booking checker is blocked"**: the checker failed to read the pages
  3 checks in a row, so it can't tell you whether bookings are open. The usual
  reasons are Firecrawl credits running out or a wrong theatre link. Open the
  latest run in the **Actions** tab to see the reason, and check the theatres
  yourself in the meantime. You get this email once, until checks work again.

There are no "still not open" emails. If nothing is open, you hear nothing.

---

## Pausing or stopping it

- **Pause:** add a variable named `STOP` with any value, for example `yes`.
  Every check is skipped and no credits are used. Delete the variable to resume.
- **Stop for good:** open **Actions → Check Movie Bookings**, click **⋯** (top
  right), and choose **Disable workflow**.

Remember to pause it after you've booked, so it doesn't keep using Firecrawl
credits.

---

## Questions

**My movie has a common word in its name.** Use more of the title in
`MOVIE_NAME`, so it doesn't match a different movie.

**Can I watch several dates?** Yes. Put them all in `WATCH_DATES`, separated
by commas. Each extra date costs credits for every theatre (see the table in
Step 3).

**Does it work in any city?** Yes. The theatre link already includes the city.

**Which sites are supported?** BookMyShow, TicketNew and District theatre pages.

**Where are the technical details?** See [docs/ADVANCED.md](docs/ADVANCED.md)
for how the checker decides a show is open, every setting it understands,
running it on your own computer, and starting it from an outside scheduler.
