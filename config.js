// Reading the settings people type into GitHub (movie, dates, theatre links).
// Kept apart from check.js so the rules can be tested without a browser, and
// so every mistake comes back as a plain sentence the run log can print.

/** "YYYYMMDD" for a UTC midnight Date. */
export const urlDate = (d) =>
  `${d.getUTCFullYear()}` +
  `${String(d.getUTCMonth() + 1).padStart(2, '0')}` +
  `${String(d.getUTCDate()).padStart(2, '0')}`;

/**
 * Dates to watch, from text like "2026-12-17" or "17-12-2026, 18/12/2026".
 * Accepts year-first (2026-12-17, 20261217) and day-first (17-12-2026,
 * 17/12/2026, 17.12.2026), separated by commas, semicolons or new lines.
 *
 * Rejects rather than silently rounds a date that does not exist (a "31st" of
 * a 30-day month), because a typo here means the checker watches the wrong day
 * and never says so.
 */
export function parseWatchDates(spec) {
  const parts = String(spec ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('WATCH_DATES is set but lists no dates');
  const seen = new Set();
  const out = [];
  for (const s of parts) {
    let y, m, d;
    let hit = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
    if (hit) [, y, m, d] = hit;
    else if ((hit = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) [, d, m, y] = hit;
    else {
      throw new Error(`WATCH_DATES: "${s}" is not a date. Write it like 2026-12-17 ` +
        `(year-month-day) or 17-12-2026 (day-month-year).`);
    }
    const date = new Date(Date.UTC(+y, +m - 1, +d));
    if (urlDate(date) !== `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`) {
      throw new Error(`WATCH_DATES: "${s}" is not a real date.`);
    }
    if (!seen.has(urlDate(date))) { seen.add(urlDate(date)); out.push(date); }
  }
  return out.sort((a, b) => a - b);
}

const BMS_HOST = /^(?:in\.|www\.)?bookmyshow\.com$/i;
const TN_HOST = /^(?:www\.)?ticketnew\.com$/i;
const DISTRICT_HOST = /^(?:www\.)?district\.in$/i;

/**
 * Theatre links, from text holding BookMyShow, TicketNew or District theatre pages
 * separated by commas, spaces or new lines. Each link is tidied (date,
 * ?query and #fragment removed) and checked, so a wrong link is reported
 * before any page is fetched or Firecrawl credit spent.
 *
 * @returns {{ theatres: {url, site, label}[], problems: string[] }}
 *   site is 'bms', 'tn' or 'district'; label is a short name taken from the link.
 */
export function parseTheatreLinks(spec) {
  const theatres = [];
  const problems = [];
  const seen = new Set();
  for (const raw of String(spec ?? '').split(/[\s,;]+/).filter(Boolean)) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      problems.push(`"${raw}" is not a web link.`);
      continue;
    }
    const segs = u.pathname.split('/').filter(Boolean);
    if (BMS_HOST.test(u.hostname)) {
      // /cinemas/<city>/<theatre>/buytickets/<CODE>[/<YYYYMMDD>]
      if (segs.length && /^\d{8}$/.test(segs[segs.length - 1])) segs.pop();
      if (segs.length === 5 && segs[0].toLowerCase() === 'cinemas' &&
          segs[3].toLowerCase() === 'buytickets' && /^[A-Z0-9]+$/i.test(segs[4])) {
        add(`https://in.bookmyshow.com/${segs.join('/')}`, 'bms', segs[2]);
      } else if (segs[0]?.toLowerCase() === 'movies') {
        problems.push(`${raw} is a BookMyShow movie page, not a theatre page. ` +
          'On BookMyShow, open Cinemas, pick the theatre and copy that link.');
      } else {
        problems.push(`${raw} is not a BookMyShow theatre page. It should look like ` +
          'https://in.bookmyshow.com/cinemas/chennai/<theatre>/buytickets/<CODE>');
      }
    } else if (TN_HOST.test(u.hostname)) {
      // /movies/<city>/<theatre>-c/<id>
      if (segs.length === 4 && segs[0].toLowerCase() === 'movies' &&
          /-c$/i.test(segs[2]) && /^\d+$/.test(segs[3])) {
        add(`https://ticketnew.com/${segs.join('/')}`, 'tn', segs[2].replace(/-c$/i, ''));
      } else if (/-movie-detail-\d+$/i.test(segs[segs.length - 1] || '')) {
        problems.push(`${raw} is a TicketNew movie page, not a theatre page. ` +
          'On TicketNew, open the theatre and copy that link.');
      } else {
        problems.push(`${raw} is not a TicketNew theatre page. It should look like ` +
          'https://ticketnew.com/movies/chennai/<theatre>-c/<number>');
      }
    } else if (DISTRICT_HOST.test(u.hostname)) {
      // /movies/<theatre>-CD<id>
      if (segs.length === 2 && segs[0].toLowerCase() === 'movies' && /-CD\d+$/i.test(segs[1])) {
        add(`https://www.district.in/${segs.join('/')}`, 'district', segs[1].replace(/-CD\d+$/i, ''));
      } else if (/-MV\d+$/i.test(segs[segs.length - 1] || '')) {
        problems.push(`${raw} is a District movie page, not a theatre page. ` +
          'On District, open the theatre and copy that link.');
      } else {
        problems.push(`${raw} is not a District theatre page. It should look like ` +
          'https://www.district.in/movies/<theatre>-CD<number>');
      }
    } else {
      problems.push(`${raw} is not a BookMyShow, TicketNew or District link.`);
    }
  }
  return { theatres, problems };

  function add(url, site, label) {
    if (seen.has(url)) return;
    seen.add(url);
    theatres.push({ url, site, label });
  }
}

/**
 * Movie name as used in "already emailed" records, so changing the movie
 * starts fresh instead of being silenced by the old movie's alert.
 */
export const movieKey = (name) =>
  String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
