import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import {
  windowsUserAgent, launchArgs, contextOptions, stealthInitScript,
  probeClientHints, fixAcceptLanguage, actHuman, rand
} from './stealth.js';
import { buildProfile, describeProfile } from './fingerprint.js';
import {
  extractInitialState, analyseVenueState, analyseTicketnewVenue,
  analyseTicketnewMarkdown, analyseBmsVenueMarkdown, analyseDistrictMarkdown
} from './extract.js';
import { parseWatchDates, parseTheatreLinks, urlDate, movieKey } from './config.js';
import { callSettings, describeCall, placeCall } from './call.js';

// What to watch. All three come from the repository's settings (the workflow
// passes them in); nothing is built in, so a run with one missing stops and
// says which to add.
// - THEATRE_LINKS (older name VENUE_URLS): theatre page links from BookMyShow,
//   TicketNew or District, separated by commas, spaces or new lines.
//   config.js tidies and checks each link; a link it cannot use is reported
//   as a failed page, so it is never silently skipped.
// - MOVIE_NAME: matched against the titles a theatre lists, ignoring case and
//   punctuation, so part of the title catches every language and format.
// - WATCH_DATES: the date or dates to watch (below).
const VENUE_SPEC = (process.env.THEATRE_LINKS || process.env.VENUE_URLS || '').trim();
const { theatres: THEATRES, problems: LINK_PROBLEMS } = parseTheatreLinks(VENUE_SPEC);
const MOVIE_NAME = (process.env.MOVIE_NAME || '').trim();

// Firecrawl page reader. BookMyShow and TicketNew refuse GitHub's
// runners with HTTP 403 whatever the browser looks like. With an API key set,
// each cinema page is fetched by Firecrawl's scrape API from Firecrawl's own
// servers and read from the markdown it returns; no browser is started. Each
// page costs 1 Firecrawl credit. Without a key, the Playwright browser is used
// as before.
const FIRECRAWL_API_KEY = (process.env.FIRECRAWL_API_KEY || '').trim();
const FIRECRAWL_SCRAPE_URL = 'https://api.firecrawl.dev/v2/scrape';

const STATE_FILE = 'state.json';
const DEBUG_DIR = 'debug';

// Kill switch. Any non-empty value pauses the checker whatever the caller is -
// an external cron, the Actions schedule, a manual run. The value is never
// interpreted, only its presence: STOP=0 pauses just like STOP=1, because
// "set means stopped" is the rule you can remember at 2am. Delete or blank it
// to resume.
const STOP = (process.env.STOP || '').trim();

// Optional phone call (Twilio) when bookings open (call.js). TEST_CALL=true (the
// "Test call" box on the Run workflow form) only rings you and checks nothing.
const CALL = callSettings(process.env);
const TEST_CALL = /^true$/i.test((process.env.TEST_CALL || '').trim());

// Which weekday to watch, as a name ("monday") or a number (0=Sunday..6=Saturday).
const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday',
                       'thursday', 'friday', 'saturday'];

function parseWeekday(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const raw = String(value).trim().toLowerCase();
  if (/^\d$/.test(raw)) return Number(raw);
  const i = WEEKDAY_NAMES.findIndex((n) => n.startsWith(raw));
  if (i === -1) throw new Error(`WATCH_WEEKDAY: not a weekday: "${value}"`);
  return i;
}

const WATCH_WEEKDAY_SET = (process.env.WATCH_WEEKDAY || '').trim();

// The dates to watch, e.g. "2026-08-15,2026-08-22". Required, unless the
// advanced WATCH_WEEKDAY setting is used instead (it then watches the next
// DATES_TO_CHECK dates falling on that weekday).
const WATCH_DATES = (process.env.WATCH_DATES || '').trim();

// BookMyShow only publishes ~7 days, so dates beyond the second read
// "not in booking window yet" until they come into range.
const DATES_TO_CHECK = Number(process.env.DATES_TO_CHECK || 2);
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 3);
const PROXY_URL = process.env.PROXY_URL || '';

const FINGERPRINT_SEED = process.env.FINGERPRINT_SEED ||
  (process.env.GITHUB_RUN_ID &&
    `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT || 1}`) ||
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// Consecutive blind runs before the failure alert fires. Counts any run that
// could not read availability, not just HTTP blocks.
const BLOCK_ALERT_THRESHOLD = Number(process.env.BLOCK_ALERT_THRESHOLD || 3);

// Separate EmailJS templates so a "checker is broken" mail looks different
// from a "tickets are open" mail in the inbox.
const TEMPLATE_ALERT = process.env.EMAILJS_TEMPLATE_ID;
const TEMPLATE_FAILURE =
  process.env.EMAILJS_FAILURE_TEMPLATE_ID;

// --- state ------------------------------------------------------------------

function loadState() {
  try {
    const p = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return {
      notified: p.notified || {},
      consecutiveBlocks: p.consecutiveBlocks || 0,
      blockAlertSent: p.blockAlertSent || false,
      lastRun: p.lastRun || null
    };
  } catch {
    return { notified: {}, consecutiveBlocks: 0, blockAlertSent: false, lastRun: null };
  }
}

function saveState(state) {
  state.lastRun = new Date().toISOString();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

// --- dates (IST, the timezone BookMyShow's date codes are in) ----------------

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

/**
 * Upcoming dates that fall on `weekday`, starting with the coming one. Today
 * counts if it already is that weekday - the day's shows are still bookable.
 */
function nextWeekdays(weekday, count) {
  const [y, m, d] = todayIST().split('-').map(Number);
  const cursor = new Date(Date.UTC(y, m - 1, d));   // UTC: no DST, no off-by-one
  const out = [];
  while (out.length < count) {
    if (cursor.getUTCDay() === weekday) out.push(new Date(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

const humanDate = (d) => d.toLocaleDateString('en-IN', {
  timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
});

// --- notification -----------------------------------------------------------

async function sendEmail(templateId, subject, message) {
  const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service_id: process.env.EMAILJS_SERVICE_ID,
      template_id: templateId,
      user_id: process.env.EMAILJS_PUBLIC_KEY,
      accessToken: process.env.EMAILJS_PRIVATE_KEY,
      template_params: { subject, message, to_email: process.env.TO_EMAIL }
    })
  });
  if (!res.ok) throw new Error(`EmailJS ${res.status}: ${await res.text()}`);
}

/** Tickets are open. Failing here should fail the run - it is the whole point. */
async function notifyAvailable(subject, message) {
  await sendEmail(TEMPLATE_ALERT, subject, message);
  console.log('   alert email sent');
}

/** Link back to the run that produced this, when running in Actions. */
function workflowRunUrl() {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL || 'https://github.com'}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : null;
}

/**
 * The checker is blind. Best-effort: a failure to deliver this must not mask
 * the underlying failure we are trying to report.
 */
async function notifyBlocked(runs, reason) {
  const runUrl = workflowRunUrl();
  const body = [
    `The movie booking checker could not read the theatre pages on ${runs} checks in a row,`,
    `so right now it cannot tell you whether bookings have opened.`,
    ``,
    `Last reason: ${reason}`,
    ``,
    runUrl ? `Check the workflow run: ${runUrl}` : `Check the workflow run in the Actions tab.`,
    `The run's log says what went wrong for each theatre.`,
    ``,
    `Meanwhile, check by hand:`,
    ...THEATRES.map((t) => `  ${t.url}`)
  ].join('\n');

  try {
    await sendEmail(TEMPLATE_FAILURE, `Movie booking checker is blocked (${runs} checks)`, body);
    console.log('   failure email sent');
    return true;
  } catch (e) {
    console.error('   failure email could not be sent:', e.message);
    return false;
  }
}

// --- block detection --------------------------------------------------------

const BLOCK_SIGNALS = [
  /sorry, you have been blocked/i,
  /attention required/i,
  /access denied/i,
  /just a moment/i,
  /checking your browser/i,
  /verify (you are|you're) (a )?human/i,
  /captcha/i,
  /cloudflare ray id/i,
  /unusual traffic/i
];

function classifyBlock(status, html) {
  if (status === 403 || status === 429 || status === 503) return `HTTP ${status}`;
  const hit = BLOCK_SIGNALS.find((re) => re.test(html.slice(0, 8000)));
  return hit ? `challenge/block page (${hit})` : null;
}

async function dumpDebug(page, label) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    const safe = label.replace(/[^\w.-]+/g, '_');
    await page.screenshot({ path: path.join(DEBUG_DIR, `${safe}.png`), fullPage: true });
    fs.writeFileSync(path.join(DEBUG_DIR, `${safe}.html`), await page.content());
    console.log(`   wrote ${DEBUG_DIR}/${safe}.{png,html}`);
  } catch (e) {
    console.error('   could not write debug artifacts:', e.message);
  }
}

// --- fetch ------------------------------------------------------------------

/**
 * The window size is a launch flag, so the browser is launched per attempt
 * rather than once per run - a retry that reuses the blocked attempt's window
 * geometry is only half a new machine.
 */
async function launchBrowser(profile) {
  const opts = {
    headless: true,
    args: launchArgs(profile),
    ...(PROXY_URL ? { proxy: { server: PROXY_URL } } : {})
  };
  try {
    const b = await chromium.launch({ ...opts, channel: 'chrome' });
    console.log(`   Google Chrome ${b.version()}`);
    return b;
  } catch {
    const b = await chromium.launch(opts);
    console.log(`   bundled Chromium ${b.version()} (Chrome channel unavailable)`);
    return b;
  }
}

/**
 * Load the showtimes page once.
 *
 * Do not add a homepage warm-up. Visiting the homepage first makes Cloudflare
 * issue a bot-management cookie that gets the next request 403'd; going
 * straight to the target on a cold context returns 200. Each attempt therefore
 * uses a brand-new browser and context so no cookie is ever carried over.
 *
 * Each attempt also draws a *different* hardware profile: retrying a block with
 * the fingerprint that was just refused is the one thing guaranteed not to
 * help.
 */
async function fetchPage(url) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const profile = buildProfile(`${FINGERPRINT_SEED}#${attempt}`);
    console.log(`\n   attempt ${attempt}/${MAX_ATTEMPTS}`);
    console.log(`   posing as: ${describeProfile(profile)}`);

    const browser = await launchBrowser(profile);

    // The UA has to be built from the browser that actually launched, so the
    // major version in the UA string matches the engine behind it.
    profile.chromeVersion = browser.version();
    const userAgent = windowsUserAgent(profile.chromeVersion);

    // Client-hint brands come from the browser itself, with "HeadlessChrome"
    // rewritten. Has to happen before the real context exists, because
    // extraHTTPHeaders are fixed at context creation.
    profile.uaBrands = await probeClientHints(browser);

    const context = await browser.newContext(contextOptions(profile, userAgent));
    await fixAcceptLanguage(context, profile);
    await context.addInitScript(stealthInitScript, profile);
    const page = await context.newPage();

    try {
      const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const status = res?.status() ?? 0;
      await page.waitForTimeout(rand(2500, 4500));
      await actHuman(page, profile);

      const html = await page.content();
      const text = await page.innerText('body').catch(() => '');
      const block = classifyBlock(status, html);

      if (block) {
        console.log(`   blocked: ${block}`);
        await dumpDebug(page, `blocked-attempt${attempt}`);
        await browser.close();
        if (attempt < MAX_ATTEMPTS) {
          const backoff = rand(8000, 20000) * attempt;
          console.log(`   backing off ${Math.round(backoff / 1000)}s`);
          await new Promise((r) => setTimeout(r, backoff));
          continue;
        }
        return { blocked: true, reason: block };
      }

      console.log(`   loaded ok (HTTP ${status}, ${html.length} bytes)`);
      await browser.close();
      return { blocked: false, html, text };
    } catch (e) {
      console.log(`   error: ${e.message}`);
      await dumpDebug(page, `error-attempt${attempt}`).catch(() => {});
      await browser.close().catch(() => {});
      if (attempt === MAX_ATTEMPTS) {
        return { blocked: true, reason: `navigation error: ${e.message}` };
      }
      await new Promise((r) => setTimeout(r, rand(5000, 12000) * attempt));
    }
  }
}

/**
 * One Firecrawl scrape. Returns { blocked:false, markdown, finalUrl, title }
 * or { blocked:true, reason }. maxAge 0 forces a live fetch, never a cached
 * copy - a cached page could hide the moment booking opens. Not retried: a
 * failed run is retried by the next scheduled run, and every call costs a
 * credit.
 */
async function fetchViaFirecrawl(url) {
  try {
    const res = await fetch(FIRECRAWL_SCRAPE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${FIRECRAWL_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true, maxAge: 0 }),
      signal: AbortSignal.timeout(120000)
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.success) {
      const why = body?.error || body?.message || res.statusText || 'no details';
      return { blocked: true, reason: `Firecrawl HTTP ${res.status}: ${String(why).slice(0, 200)}` };
    }
    const meta = body.data?.metadata || {};
    if (meta.statusCode >= 400) {
      return { blocked: true, reason: `site answered Firecrawl with HTTP ${meta.statusCode}` };
    }
    const markdown = body.data?.markdown || '';
    console.log(`   loaded via Firecrawl (HTTP ${meta.statusCode ?? '?'}, ${markdown.length} chars` +
      `${meta.url && meta.url !== url ? `, ended at ${meta.url}` : ''})`);
    return { blocked: false, markdown, finalUrl: meta.url || url, title: meta.title || '' };
  } catch (e) {
    return { blocked: true, reason: `Firecrawl request failed: ${e.message}` };
  }
}

// --- main -------------------------------------------------------------------

async function main() {
  // Before anything else: no page load, no email, no state write, exit 0 so a
  // paused checker never looks like a broken one to cron or to Actions.
  if (STOP) {
    console.log(`STOPPED - the STOP variable is set (STOP=${STOP}).`);
    if (/^(0|false|no|off)$/i.test(STOP)) {
      console.log('Note: the value is ignored - being set at all is what pauses it.');
    }
    console.log('Nothing was checked; state.json was left untouched.');
    console.log('Delete the STOP variable to resume.');
    return;
  }

  if (TEST_CALL) return testCall();

  const setup = checkSetup();
  if (setup.problems.length) return stopForSetup(setup.problems);
  const { watchDates } = setup;

  const state = loadState();
  const today = todayIST();
  console.log(`Today (IST): ${today}`);
  console.log(`Watching:    ${watchDates.map(humanDate).join(', ')}` +
    (WATCH_DATES ? '' : `  (next ${DATES_TO_CHECK} matching WATCH_WEEKDAY)`));

  // A pinned date that has passed can never go on sale, so the run would look
  // healthy forever while watching nothing. Say so loudly.
  const stale = watchDates.filter((d) => urlDate(d) < today.replace(/-/g, ''));
  if (stale.length) {
    console.warn(`\nWARNING: ${stale.map(humanDate).join(', ')} ` +
      `${stale.length > 1 ? 'are' : 'is'} in the past - update WATCH_DATES.`);
  }
  if (PROXY_URL) console.log('Using proxy from PROXY_URL');

  return runVenueMode(state, watchDates);
}

// --- setup ------------------------------------------------------------------

/**
 * The settings every run needs. A missing or unusable one is a setup problem,
 * not a failed check: it is reported by name, nothing is loaded, no email is
 * sent and state.json is left alone, so it never counts toward the
 * "checker is blocked" warning.
 */
function checkSetup() {
  const problems = [];
  let watchDates = [];

  if (!MOVIE_NAME) {
    problems.push('MOVIE_NAME is missing. Add it with the movie\'s name or part of it, for example: the big movie');
  }

  if (!VENUE_SPEC) {
    problems.push('THEATRE_LINKS is missing. Add it with the link of each theatre\'s page, separated by commas, ' +
      'for example: https://in.bookmyshow.com/cinemas/chennai/some-theatre/buytickets/ABCD, ' +
      'https://www.district.in/movies/another-theatre-chennai-CD1234');
  } else if (!THEATRES.length) {
    problems.push('THEATRE_LINKS has no link that can be used:\n' +
      LINK_PROBLEMS.map((p) => `       - ${p}`).join('\n'));
  }

  if (WATCH_DATES) {
    try {
      watchDates = parseWatchDates(WATCH_DATES);
    } catch (e) {
      problems.push(e.message);
    }
  } else if (WATCH_WEEKDAY_SET) {
    try {
      watchDates = nextWeekdays(parseWeekday(WATCH_WEEKDAY_SET), DATES_TO_CHECK);
    } catch (e) {
      problems.push(e.message);
    }
  } else {
    problems.push('WATCH_DATES is missing. Add it with the date you want to watch, for example: 2026-12-17 ' +
      '(more than one date: separate them with commas)');
  }

  return { problems, watchDates };
}

function stopForSetup(problems) {
  console.error('SETUP NEEDED - nothing was checked.\n');
  problems.forEach((p, i) => console.error(`  ${i + 1}. ${p}`));
  console.error('\nAdd these in your repository: Settings -> Secrets and variables -> Actions -> ' +
    'Variables -> New repository variable. Then run the workflow again.');
  console.error('No email was sent and no Firecrawl credits were used.');
  // Show the first problem on the run's summary page too.
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::error title=Setup needed::${problems.map((p) => p.split('\n')[0]).join(' | ')}`);
  }
  process.exit(1);
}

/** "Test call" run: ring the phone once, check no theatre, spend no credits. */
async function testCall() {
  console.log('TEST CALL - no theatre is checked and no Firecrawl credits are used.');
  if (CALL.kind === 'none') {
    console.error(CALL.problem ||
      'The phone call is not set up. Add the four Twilio secrets (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, ' +
      'TWILIO_FROM_NUMBER, CALL_TO_NUMBER) under Settings -> Secrets and variables -> Actions. See the README.');
    if (process.env.GITHUB_ACTIONS) console.log('::error title=Test call::Phone call is not set up - see the log.');
    process.exit(1);
  }
  const call = await placeCall(CALL,
    'Hello. This is a test call from your movie booking checker. ' +
    'When bookings open, it will call you like this.');
  if (!call.rang) {
    console.error('\nThe call did not reach your phone. Check the four Twilio secrets, that CALL_TO_NUMBER is ' +
      'the number you verified with Twilio, and that calls to your country are allowed in Twilio ' +
      '(Voice -> Settings -> Geo permissions). If the call was refused by your phone or carrier, save the ' +
      'Twilio number in your contacts and test again.');
    if (process.env.GITHUB_ACTIONS) console.log('::error title=Test call::The call did not reach your phone - see the log.');
    process.exit(1);
  }
  console.log('\nThe test call reached your phone.');
}

// --- checking theatres ------------------------------------------------------

const SITE_NAMES = { bms: 'BookMyShow', tn: 'TicketNew', district: 'District' };
const isoDate = (d) => d.toISOString().slice(0, 10);

/** Email settings that are missing, so a run can say "you will not be emailed". */
function missingEmailSettings() {
  return ['TO_EMAIL', 'EMAILJS_SERVICE_ID', 'EMAILJS_TEMPLATE_ID',
          'EMAILJS_PUBLIC_KEY', 'EMAILJS_PRIVATE_KEY']
    .filter((k) => !(process.env[k] || '').trim());
}

/**
 * One page load per (theatre, date). Every pair is checked even if an earlier
 * one could not be read, so a block on one theatre never hides an opening at
 * another; the run still counts as failed if any page (or link) failed.
 */
async function runVenueMode(state, watchDates) {
  const pagesPerRun = THEATRES.length * watchDates.length;
  const missingEmail = missingEmailSettings();
  console.log(`Movie:       "${MOVIE_NAME}"`);
  console.log(`Theatres:    ${THEATRES.length}`);
  THEATRES.forEach((t, i) => console.log(`   ${i + 1}. ${SITE_NAMES[t.site]}: ${t.url}`));
  for (const p of LINK_PROBLEMS) console.log(`   SKIPPED: ${p}`);
  console.log(`Page reader: ${FIRECRAWL_API_KEY
    ? `Firecrawl (${pagesPerRun} credit${pagesPerRun === 1 ? '' : 's'} per check, ` +
      `about ${pagesPerRun * 24} a day when run hourly)`
    : 'local browser (no FIRECRAWL_API_KEY; GitHub runs are usually blocked this way)'}`);
  console.log(missingEmail.length
    ? `Email:       NOT SET UP - missing ${missingEmail.join(', ')}. You will not get an email.`
    : 'Email:       set up');
  console.log(`Phone call:  ${describeCall(CALL)}`);

  // A link that can't be used is a setup problem, not a failed check: the
  // usable theatres are still checked, and the bad link is reported at the end
  // without counting toward the "checker is blocked" email.
  const failures = [];
  const opened = [];        // new openings this run, for the one phone call
  const emailErrors = [];
  let first = true;

  for (const theatre of THEATRES) {
    const { url: venueUrl, site, label: venueLabel } = theatre;
    for (const d of watchDates) {
      const dateCode = urlDate(d);
      const url = site === 'bms' ? `${venueUrl}/${dateCode}` : `${venueUrl}?fromdate=${isoDate(d)}`;
      if (!first) await new Promise((r) => setTimeout(r, rand(4000, 9000)));
      first = false;

      console.log(`\nLoading ${url}`);
      let r;
      if (FIRECRAWL_API_KEY) {
        const fc = await fetchViaFirecrawl(url);
        if (fc.blocked) { failures.push(`${venueLabel}: ${fc.reason}`); continue; }
        r = site === 'tn' ? analyseTicketnewMarkdown(fc.markdown, isoDate(d), MOVIE_NAME)
          : site === 'district' ? analyseDistrictMarkdown(fc.markdown, isoDate(d), MOVIE_NAME, fc.title)
          : analyseBmsVenueMarkdown(fc.markdown, fc.finalUrl, dateCode, MOVIE_NAME, fc.title);
      } else if (site === 'district') {
        failures.push(`${venueLabel}: District pages are read through Firecrawl only - add FIRECRAWL_API_KEY`);
        continue;
      } else {
        const fetched = await fetchPage(url);
        if (fetched.blocked) { failures.push(`${venueLabel}: ${fetched.reason}`); continue; }
        if (site === 'tn') {
          r = analyseTicketnewVenue(fetched.html, fetched.text, isoDate(d), MOVIE_NAME);
        } else {
          const parsed = extractInitialState(fetched.html);
          r = parsed ? analyseVenueState(parsed, dateCode, MOVIE_NAME)
                     : { ok: false, reason: 'window.__INITIAL_STATE__ not found' };
        }
      }
      if (!r.ok) { failures.push(`${venueLabel}: ${r.reason}`); continue; }

      const venue = r.venueName || venueLabel;
      const label = humanDate(d);
      // The movie is part of the key, so changing MOVIE_NAME starts fresh
      // instead of being silenced by an alert sent for the previous movie.
      const key = `${movieKey(MOVIE_NAME)}|${site}:${venueUrl.split('/').pop()}:${dateCode}`;
      console.log(`${venue} - ${label} -> ${r.note}`);
      for (const f of r.formats) {
        console.log(`   ${f.name}: ${f.times.join(', ')}`);
      }

      if (r.onSale && !state.notified[key]) {
        const lines = r.formats.map((f) =>
          `- ${f.language || ''} ${f.dimension || ''}: ${f.times.join(', ')}`.replace(/\s+:/, ':'));
        // Name the movie as the site lists it, not as it was typed.
        const title = [...new Set(r.formats.map((f) => f.name))].join(' / ') || MOVIE_NAME;
        opened.push({ title, venue, label });
        try {
          await notifyAvailable(
            `OPEN - ${title} at ${venue}, ${label}`,
            `Tickets matching "${MOVIE_NAME}" are now bookable at ${venue} for ${label}.\n\n` +
            `${lines.join('\n')}\n\nBook now: ${url}`
          );
          state.notified[key] = new Date().toISOString();
        } catch (e) {
          // Not remembered as sent, so the next run emails (and calls) again.
          console.error(`   alert email could not be sent: ${e.message}`);
          emailErrors.push(e);
        }
      } else if (r.onSale) {
        console.log('   already emailed about this - not sending again');
      } else if (state.notified[key]) {
        console.log('   was on sale, no longer - will email again if it reopens');
        delete state.notified[key];
      }
    }
  }

  // One call per run, however many theatres opened, placed whether or not
  // the email went out.
  if (opened.length && CALL.kind !== 'none') {
    const o = opened[0];
    const more = opened.length > 1 ? ` and ${opened.length - 1} more` : '';
    await placeCall(CALL,
      `Wake up! Bookings are open for ${o.title} at ${o.venue} on ${o.label}${more}. ` +
      'Check your email and book now.');
  }
  // Tickets are open but the email failed: fail the run, as before, so it shows red.
  if (emailErrors.length) throw emailErrors[0];

  if (failures.length) {
    const reason = failures.join('; ');
    state.consecutiveBlocks++;
    console.error(`\nCOULD NOT CHECK ${failures.length} page(s) - ${reason}`);
    console.error(`Failed checks in a row: ${state.consecutiveBlocks} ` +
      `(a warning email goes out at ${BLOCK_ALERT_THRESHOLD})`);
    if (state.consecutiveBlocks >= BLOCK_ALERT_THRESHOLD && !state.blockAlertSent) {
      state.blockAlertSent = await notifyBlocked(state.consecutiveBlocks, reason);
    }
    saveState(state);
    process.exit(2);
  }

  if (state.consecutiveBlocks > 0) console.log('\nRecovered - pages readable again.');
  state.consecutiveBlocks = 0;
  state.blockAlertSent = false;
  saveState(state);

  if (LINK_PROBLEMS.length) {
    console.error('\nSETUP NEEDED - the other theatres were checked, but fix these in THEATRE_LINKS:');
    LINK_PROBLEMS.forEach((p) => console.error(`  - ${p}`));
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error title=Setup needed::THEATRE_LINKS: ${LINK_PROBLEMS.join(' | ')}`);
    }
    process.exit(1);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
