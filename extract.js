// Reads BookMyShow, TicketNew and District pages and decides whether a movie
// is bookable on a date. The first part reads BookMyShow's server-rendered state.
//
// Two things here are non-obvious and were established by testing the live site:
//
// 1. Not the DOM. The client-side call to
//    /api/movies-data/v5/showtimes-by-event/primary-dynamic is 403'd for
//    automated clients, so the rendered page shows "Oops! Something went wrong"
//    with no showtimes. The same payload ships inside the HTML as
//    window.__INITIAL_STATE__, which is not behind that rule.
//
// 2. The date strip, not the showtime list. The embedded showtime list is
//    always TODAY's schedule whatever date the URL asks for (verified
//    byte-identical for dates months out). The date strip is genuinely
//    per-date. Also note a format chip's isDisabled flag means "this is the
//    selected format", not "unavailable" - it is not an availability signal.

export function extractInitialState(html) {
  const marker = 'window.__INITIAL_STATE__';
  const at = html.indexOf(marker);
  if (at === -1) return null;

  const eq = html.indexOf('=', at + marker.length);
  if (eq === -1) return null;

  const stop = html.indexOf('</script>', eq);
  if (stop === -1) return null;

  try {
    return JSON.parse(html.slice(eq + 1, stop).trim().replace(/;+\s*$/, ''));
  } catch {
    return null;
  }
}

function* walk(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 40) return;
  yield node;
  for (const value of Array.isArray(node) ? node : Object.values(node)) {
    yield* walk(value, depth + 1);
  }
}

const DATE_ID = /^\d{8}$/;

/**
 * Collect the date strip keyed by YYYYMMDD.
 *
 * Matched on shape rather than widget path so a layout change moves the strip
 * without breaking us. A date is on sale when it has a dateSelector cta and no
 * "disabled" styling; BookMyShow renders unavailable dates without a cta.
 */
function readDateStrip(payload) {
  const dates = new Map();

  for (const node of walk(payload)) {
    if (typeof node.id !== 'string' || !DATE_ID.test(node.id)) continue;

    const styleId = typeof node.styleId === 'string' ? node.styleId : '';
    if (!/^date-/.test(styleId) && node.cta?.type !== 'dateSelector') continue;

    const hasCta = node.cta?.type === 'dateSelector';
    const disabled = /disabled/i.test(styleId) ||
      (Array.isArray(node.data) &&
       node.data.some((d) => /disabled/i.test(d?.styleId ?? '')));

    if (!dates.has(node.id)) {
      dates.set(node.id, { dateCode: node.id, onSale: hasCta && !disabled });
    }
  }

  return dates;
}

/**
 * @param state    parsed window.__INITIAL_STATE__
 * @param dateStrs "YYYYMMDD" dates to report on
 */
export function analyseState(state, dateStrs) {
  const queries = state?.showtimesFunctionalApi?.queries ?? {};
  const key = Object.keys(queries).find((k) => k.includes('fetchPrimaryDynamic'));
  if (!key) return { ok: false, reason: 'no showtimes query in page state' };

  const payload = queries[key]?.data?.data;
  if (!payload) return { ok: false, reason: 'showtimes query has no payload' };

  const strip = readDateStrip(payload);
  if (strip.size === 0) {
    return { ok: false, reason: 'could not find the date strip in page state' };
  }

  const results = dateStrs.map((dateCode) => {
    const cell = strip.get(dateCode);
    if (!cell) {
      // Past the window BookMyShow currently publishes (~7 days).
      return { dateCode, onSale: false, note: 'not in booking window yet' };
    }
    return {
      dateCode,
      onSale: cell.onSale,
      note: cell.onSale ? 'ON SALE' : 'listed but not on sale'
    };
  });

  return {
    ok: true,
    stripRange: [...strip.keys()].sort(),
    stripOnSale: [...strip.values()].filter((c) => c.onSale).map((c) => c.dateCode),
    results
  };
}

// --- venue (cinema) pages ----------------------------------------------------
//
// A cinema page (/cinemas/<city>/<slug>/buytickets/<VENUE>/<YYYYMMDD>) lists
// every movie, in every language and format, showing at that one cinema on one
// date. That makes it the right page for "is <movie> bookable at <cinema>":
// no need to know which of a film's many format-specific event codes the
// cinema will carry.
//
// Its payload lives at venueShowtimesFunctionalApi.queries
// ["getShowtimesByVenue-<VENUE>-<YYYYMMDD>"]. When the requested date has no
// shows at this cinema yet, BookMyShow serves TODAY's list instead of an
// error, so the date the payload is actually for (originalArgs.dateCode) must
// be compared with the date that was asked for - otherwise a movie showing
// today would be reported as open on the watched date.

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

// Movie names are compared without case or punctuation, so "the big movie",
// "The Big Movie:" and "big movie" all find "The Big Movie (UA16+)".
const loose = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const titleMatches = (title, movieMatch) => {
  const want = loose(movieMatch);
  return want !== '' && loose(title).includes(want);
};

/**
 * @param state         parsed window.__INITIAL_STATE__ of a cinema page
 * @param requestedDate "YYYYMMDD" date that was requested
 * @param movieMatch    case-insensitive substring of the movie title, e.g. "big movie"
 */
export function analyseVenueState(state, requestedDate, movieMatch) {
  const queries = state?.venueShowtimesFunctionalApi?.queries ?? {};
  const key = Object.keys(queries).find((k) => k.startsWith('getShowtimesByVenue-'));
  if (!key) return { ok: false, reason: 'no venue showtimes query in page state' };

  const query = queries[key];
  const data = query?.data;
  const events = data?.showDetailsTransformed?.Event;
  if (!data || !Array.isArray(events)) {
    return { ok: false, reason: 'venue showtimes query has no event list' };
  }

  let venueName = null;
  for (const node of walk(state)) {
    venueName = node.VenueName || node.venueName;
    if (typeof venueName === 'string' && venueName) break;
    venueName = null;
  }

  const servedDate = String(query.originalArgs?.dateCode ||
    data.showDetailsTransformed?.Date || key.split('-').pop());

  const strip = (data.ShowDatesArray || []).map((d) => ({
    dateCode: String(d.DateCode), onSale: !d.isDisabled
  }));

  const base = { ok: true, venueName, servedDate, strip, formats: [] };

  if (servedDate !== requestedDate) {
    return { ...base, onSale: false,
      note: `date not open at this cinema yet (page fell back to ${servedDate})` };
  }

  const formats = [];
  for (const ev of events) {
    for (const child of ev.ChildEvents || []) {
      const title = `${ev.EventTitle || ''} ${child.EventName || ''}`;
      if (!titleMatches(title, movieMatch)) continue;
      const shows = (child.ShowTimes || []).filter((s) => s.ShowDateCode == null ||
        String(s.ShowDateCode) === requestedDate);
      if (shows.length === 0) continue;
      formats.push({
        name: child.EventName || ev.EventTitle,
        eventCode: child.EventCode,
        language: child.EventLanguage,
        dimension: child.EventDimension,
        times: shows.map((s) => s.ShowTime).filter(Boolean)
      });
    }
  }

  return {
    ...base,
    onSale: formats.length > 0,
    formats,
    note: formats.length > 0
      ? `ON SALE - ${formats.map((f) => `${f.language || '?'} ${f.dimension || ''}`.trim()).join(', ')}`
      : 'cinema has shows this date, but not this movie (yet)'
  };
}

// --- TicketNew cinema pages ---------------------------------------------------
//
// Some cinemas are not on BookMyShow at all, only on TicketNew. A TicketNew cinema page
// (ticketnew.com/movies/<city>/<slug>-c/<id>?fromdate=YYYY-MM-DD) honours the
// requested date: a date with nothing scheduled yet shows "No shows playing at
// the moment" rather than falling back to today. A date that is bookable gets
// a chip in the date strip (an <a> whose href carries fromdate=<that date>).
//
// The listing is read from the page's rendered text (innerText), between the
// cinema's details and "Nearby Cinemas". Everything after that - including a
// city-wide "Now Showing" rail that lists movies as "Bookings Open" whether
// or not THIS cinema has them - is ignored, or it would raise a false alert.

const TN_TIME = /^\d{1,2}:\d{2}\s*[AP]M$/i;
const TN_RATING = /^(U|UA|A|S)(\d{1,2}\+)?\s*\|/i;

/**
 * @param html        page.content() of a TicketNew cinema page
 * @param text        document.body.innerText of the same page
 * @param requestedIso "YYYY-MM-DD" date that was requested
 * @param movieMatch  case-insensitive substring of the movie title
 */
export function analyseTicketnewVenue(html, text, requestedIso, movieMatch) {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html || '');
  // The heading is plain text on TicketNew. Anything with markup in it is not
  // the layout this reads, so it is rejected rather than stripped - the name
  // then can never carry markup into an alert email.
  const rawName = h1 ? h1[1].trim() : '';
  const venueName = rawName && !/[<>]/.test(rawName)
    ? rawName.replace(/&amp;/g, '&') : null;
  return analyseTicketnewListing({
    venueName, text, requestedIso, movieMatch,
    dateInStrip: dateChipPresent(html, requestedIso)
  });
}

/**
 * Same as analyseTicketnewVenue, for the markdown Firecrawl returns. The
 * cinema name is the page's only "# " heading, and the date strip's chips are
 * links carrying fromdate=<date>, so both survive the conversion.
 */
export function analyseTicketnewMarkdown(md, requestedIso, movieMatch) {
  const h1 = /^#[ \t]+(.+)$/m.exec(md || '');
  const rawName = h1 ? h1[1].trim() : '';
  const venueName = rawName && !/[<>]/.test(rawName) ? rawName : null;
  return analyseTicketnewListing({
    venueName, text: markdownToText(md), requestedIso, movieMatch,
    dateInStrip: dateChipPresent(md, requestedIso)
  });
}

/**
 * A District theatre page (district.in/movies/<theatre>-CD<id>?fromdate=...)
 * as Firecrawl returns it. District runs on the same platform as TicketNew,
 * so the movie cards, show times and "No tickets are available" notes read
 * the same way. Differences: the theatre name is only in the page title
 * ("<name> — Showtimes & Movie Tickets | District"), an empty day says
 * "No show found", and the theatre's own listing ends where the
 * "Frequently Asked Questions" section (which names movies too) begins.
 */
export function analyseDistrictMarkdown(md, requestedIso, movieMatch, pageTitle) {
  const rawName = String(pageTitle || '').split(/\s+[—–]\s+|\s+\|\s+/)[0].trim();
  const venueName = rawName && !/[<>]/.test(rawName) ? rawName : null;
  return analyseTicketnewListing({
    venueName, text: markdownToText(md), requestedIso, movieMatch,
    dateInStrip: dateChipPresent(md, requestedIso),
    site: 'District',
    start: /Services & amenities/i,
    end: /Frequently Asked Questions/i,
    noShows: /No shows? (playing|found)/i
  });
}

function dateChipPresent(page, requestedIso) {
  return new RegExp(`fromdate=${requestedIso}(?![\\d-])`).test(page || '');
}

// Shared by the browser path and the Firecrawl path.
// The theatre's own listing runs from `start` (default: the theatre's name)
// to `end`; anything outside it, like a city-wide rail, is ignored.
function analyseTicketnewListing({ venueName, text, dateInStrip, requestedIso, movieMatch,
  site = 'TicketNew', start = null, end: endRe = /Nearby Cinemas/i,
  noShows = /No shows playing/i }) {
  const all = String(text || '');
  const end = all.search(endRe);
  const startAt = !venueName ? -1 : start ? all.search(start) : all.indexOf(venueName);
  if (end === -1 || startAt === -1 || startAt > end) {
    return { ok: false, reason: `${site} theatre page layout not recognised` };
  }
  const main = all.slice(startAt, end);
  const base = { ok: true, venueName, formats: [] };

  if (noShows.test(main)) {
    return { ...base, onSale: false, note: 'no shows listed at this cinema for this date yet' };
  }

  const lines = main.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.some((l) => TN_TIME.test(l))) {
    return { ok: false, reason: `${site} page shows neither showtimes nor a "no shows" notice` };
  }

  // A listing for some other day must never count as the watched date.
  if (!dateInStrip) {
    return { ...base, onSale: false,
      note: `date not in this cinema's date strip yet (requested ${requestedIso})` };
  }

  const formats = [];
  let listedOnly = false;
  for (let i = 0; i < lines.length; i++) {
    // A movie card starts with its title line, followed by "UA16+ | Tamil".
    if (!TN_RATING.test(lines[i + 1] || '') || !titleMatches(lines[i], movieMatch)) continue;
    const shows = [];
    for (let j = i + 2; j < lines.length; j++) {
      if (TN_RATING.test(lines[j + 1] || '')) break;          // next movie's title
      if (TN_TIME.test(lines[j])) shows.push({ time: lines[j].toUpperCase(), open: true });
      // TicketNew lists a show before it sells it: the time is there, with
      // "No tickets are available for this show" under it. That is not open.
      else if (/No tickets are available/i.test(lines[j]) && shows.length) {
        shows[shows.length - 1].open = false;
      }
    }
    const times = shows.filter((s) => s.open).map((s) => s.time);
    if (shows.length && !times.length) listedOnly = true;
    if (times.length) {
      formats.push({ name: lines[i], language: lines[i + 1].split('|')[1]?.trim(), times });
    }
  }

  return {
    ...base,
    onSale: formats.length > 0,
    formats,
    note: formats.length > 0
      ? `ON SALE - ${formats.map((f) => f.name).join(', ')}`
      : listedOnly
        ? 'movie listed for this date, but no tickets on sale yet'
        : 'cinema has shows this date, but not this movie (yet)'
  };
}

// --- Firecrawl markdown -----------------------------------------------------
//
// Firecrawl (FIRECRAWL_API_KEY) fetches the page from its own servers and
// returns markdown. These turn that markdown into what the readers above need.

/** Markdown -> the plain lines a browser's innerText would show. */
export function markdownToText(md) {
  return String(md || '')
    .replace(/\\\\\n/g, '\n')                 // "\\" line continuations
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')       // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')    // links -> their text
    .replace(/\\([|\\_*\[\]()#.!-])/g, '$1')  // markdown escapes
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')         // list bullets
    .replace(/^#+[ \t]*/gm, '')                   // heading marks
    .replace(/\*\*/g, '');                        // bold
}

const BMS_TIME = /^\d{1,2}:\d{2}\s*[AP]M$/i;
const BMS_MOVIE = /^\[([^\]]+)\]\(https?:\/\/in\.bookmyshow\.com\/movies\//i;
const BMS_DAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)(\d{2})(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A BookMyShow cinema page (.../buytickets/<CODE>/<YYYYMMDD>) as Firecrawl
 * markdown. A date that is not bookable yet redirects to today, so the page
 * only counts when Firecrawl ended on the requested date AND that date is in
 * the date strip.
 *
 * @param md            Firecrawl markdown
 * @param finalUrl      Firecrawl metadata.url (where the redirects ended)
 * @param requestedDate "YYYYMMDD"
 * @param movieMatch    case-insensitive substring of the movie title
 * @param pageTitle     Firecrawl metadata.title ("<cinema> | Movie Showtimes ...")
 */
export function analyseBmsVenueMarkdown(md, finalUrl, requestedDate, movieMatch, pageTitle) {
  const rawName = String(pageTitle || '').split(' | ')[0].trim();
  const venueName = rawName && !/[<>]/.test(rawName) ? rawName : null;
  const lines = String(md || '').split('\n').map((l) => l.trim()).filter(Boolean);

  const strip = lines.map((l) => BMS_DAY.exec(l)).filter(Boolean);
  if (!strip.length) {
    return { ok: false, reason: 'BookMyShow cinema page layout not recognised (no date strip)' };
  }
  const base = { ok: true, venueName, formats: [] };

  const landed = /\/(\d{8})\/?(?:[?#]|$)/.exec(finalUrl || '')?.[1];
  if (landed && landed !== requestedDate) {
    return { ...base, onSale: false,
      note: `date not open yet (BookMyShow showed ${landed} instead)` };
  }
  const dd = requestedDate.slice(6, 8);
  const mon = MONTHS[Number(requestedDate.slice(4, 6)) - 1];
  if (!strip.some((m) => m[2] === dd && m[3] === mon)) {
    return { ...base, onSale: false,
      note: `date not in this cinema's date strip yet (requested ${requestedDate})` };
  }

  const formats = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const m = BMS_MOVIE.exec(lines[i]);
    if (m) {
      current = titleMatches(m[1], movieMatch)
        ? { name: m[1], language: markdownToText(lines[i + 1] || '').trim(), times: [] }
        : null;
      if (current) formats.push(current);
      continue;
    }
    if (current && BMS_TIME.test(lines[i])) current.times.push(lines[i].toUpperCase());
  }
  const open = formats.filter((f) => f.times.length);

  return {
    ...base,
    onSale: open.length > 0,
    formats: open,
    note: open.length > 0
      ? `ON SALE - ${open.map((f) => f.name).join(', ')}`
      : 'cinema has shows this date, but not this movie (yet)'
  };
}
