// Run: node test/firecrawl-readers.test.mjs
// Fixtures are trimmed copies of real Firecrawl markdown, captured 28 Nov 2026.
import fs from 'fs';
import assert from 'assert/strict';
import {
  analyseTicketnewMarkdown, analyseBmsVenueMarkdown, analyseDistrictMarkdown, titleMatches
} from '../extract.js';
import { parseTheatreLinks, parseWatchDates, urlDate, movieKey } from '../config.js';
import { callSettings, callRequest, callTwiml, maskNumber, placeCall } from '../call.js';

const fx = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const cases = [];
const t = (name, fn) => cases.push([name, fn]);

t('BookMyShow: Doomsday open at PVR Palazzo on 17 Dec', () => {
  const r = analyseBmsVenueMarkdown(fx('bms-pvr-palazzo-20261217.md'),
    'https://in.bookmyshow.com/cinemas/chennai/pvr-palazzo-the-nexus-vijaya-mall/buytickets/PVPZ/20261217',
    '20261217', 'doomsday', 'PVR: Palazzo, The Nexus Vijaya Mall | Movie Showtimes & Ticket Booking');
  assert.equal(r.ok, true); assert.equal(r.onSale, true);
  assert.equal(r.venueName, 'PVR: Palazzo, The Nexus Vijaya Mall');
  assert.equal(r.formats.length, 2);
  assert.deepEqual(r.formats[0].times, ['09:50 AM', '10:10 AM', '01:15 PM', '04:45 PM', '08:10 PM', '11:35 PM']);
  assert.match(r.formats[0].language, /^Tamil, MS-Infinity/);
  assert.equal(r.formats[1].times.length, 4);
});

t('BookMyShow: Rakki redirected to today means not open', () => {
  const r = analyseBmsVenueMarkdown(fx('bms-rakki-redirected.md'),
    'https://in.bookmyshow.com/cinemas/chennai/rakki-cinemas-omr-kelambakkam/buytickets/RAKK/20261128',
    '20261217', 'doomsday', 'Rakki Cinemas: OMR, Kelambakkam | Movie Showtimes');
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.match(r.note, /20261128/);
});

t('BookMyShow: a matching movie on another date never counts', () => {
  // Same open page, but asked about a date it does not show.
  const r = analyseBmsVenueMarkdown(fx('bms-pvr-palazzo-20261217.md'),
    'https://in.bookmyshow.com/cinemas/chennai/pvr-palazzo-the-nexus-vijaya-mall/buytickets/PVPZ/20261225',
    '20261225', 'doomsday', 'PVR | x');
  assert.equal(r.onSale, false);
});

t('BookMyShow: unrecognised page is a failure, not "closed"', () => {
  const r = analyseBmsVenueMarkdown('Access denied', 'https://x/20261217', '20261217', 'doomsday', '');
  assert.equal(r.ok, false);
});

t('TicketNew: Vettri with no shows on 17 Dec is not open (city rail ignored)', () => {
  const r = analyseTicketnewMarkdown(fx('tn-vettri-20261217.md'), '2026-12-17', 'doomsday');
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.equal(r.venueName, 'Vettri Theatres RGB Laser, Chrompet, Chennai');
});

t('TicketNew: Doomsday listed but "No tickets are available" is not open', () => {
  const r = analyseTicketnewMarkdown(fx('tn-kamala-20261217.md'), '2026-12-17', 'doomsday');
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.match(r.note, /no tickets on sale yet/);
});

t('TicketNew: the same listing once tickets are on sale is open', () => {
  const md = fx('tn-kamala-20261217.md')
    .replace(/No tickets are available\s*\n\s*\n\s*for this show/g, '');
  const r = analyseTicketnewMarkdown(md, '2026-12-17', 'doomsday');
  assert.equal(r.onSale, true);
  assert.equal(r.formats.length, 1);
  assert.equal(r.formats[0].name, 'Avengers: Doomsday');
  assert.equal(r.formats[0].language, 'English, Tamil');
  assert.deepEqual(r.formats[0].times, ['06:00 AM', '01:00 PM', '09:30 AM', '08:00 PM']);
});

t('TicketNew: cinema with shows today, but not this movie', () => {
  const r = analyseTicketnewMarkdown(fx('tn-kamala-20261128.md'), '2026-11-28', 'doomsday');
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.match(r.note, /not this movie/);
  const r2 = analyseTicketnewMarkdown(fx('tn-kamala-20261128.md'), '2026-11-28', 'ramayana');
  assert.equal(r2.onSale, true);
  assert.deepEqual(r2.formats[0].times, ['07:30 PM', '11:30 PM']);
});

t('TicketNew: date missing from the strip is not open', () => {
  const r = analyseTicketnewMarkdown(fx('tn-kamala-20261128.md'), '2026-12-25', 'ramayana');
  assert.equal(r.onSale, false);
  assert.match(r.note, /date strip/);
});

t('TicketNew: page without the cinema heading is a failure', () => {
  const r = analyseTicketnewMarkdown(fx('tn-pvr-no-heading.md'), '2026-12-17', 'doomsday');
  assert.equal(r.ok, false);
});

const KAMALA_TITLE = 'Kamala Cinemas 4K RGB Laser Dolby, Vadapalani, Chennai — Showtimes & Movie Tickets | District';

t('District: movie listed but "No tickets are available" is not open', () => {
  const r = analyseDistrictMarkdown(fx('district-kamala-20261217.md'), '2026-12-17', 'doomsday', KAMALA_TITLE);
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.equal(r.venueName, 'Kamala Cinemas 4K RGB Laser Dolby, Vadapalani, Chennai');
  assert.match(r.note, /no tickets on sale yet/);
});

t('District: the same listing once tickets are on sale is open', () => {
  const md = fx('district-kamala-20261217.md')
    .replace(/No tickets are available\s*\n\s*\n\s*for this show/g, '');
  const r = analyseDistrictMarkdown(md, '2026-12-17', 'avengers doomsday', KAMALA_TITLE);
  assert.equal(r.onSale, true);
  assert.deepEqual(r.formats[0].times, ['06:00 AM', '01:00 PM', '09:30 AM']);
});

t('District: shows today, but not this movie; FAQ mentions are ignored', () => {
  const r = analyseDistrictMarkdown(fx('district-kamala-20261128.md'), '2026-11-28', 'doomsday', KAMALA_TITLE);
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.match(r.note, /not this movie/);
  const r2 = analyseDistrictMarkdown(fx('district-kamala-20261128.md'), '2026-11-28', 'O.M Operation Mole', KAMALA_TITLE);
  assert.equal(r2.onSale, true);
  assert.deepEqual(r2.formats[0].times, ['08:10 PM', '11:55 PM']);
});

t('District: "No show found" on a date outside the strip is not open', () => {
  const r = analyseDistrictMarkdown(fx('district-vettri-20261217.md'), '2026-12-17', 'doomsday',
    'Vettri Theatres RGB Laser, Chrompet, Chennai — Showtimes & Movie Tickets | District');
  assert.equal(r.ok, true); assert.equal(r.onSale, false);
  assert.match(r.note, /no shows/);
});

t('District: date missing from the strip is not open even with shows', () => {
  const r = analyseDistrictMarkdown(fx('district-kamala-20261128.md'), '2026-12-25', 'ramayana', KAMALA_TITLE);
  assert.equal(r.onSale, false);
  assert.match(r.note, /date strip/);
});

t('District: unrecognised page is a failure', () => {
  assert.equal(analyseDistrictMarkdown('Access denied', '2026-12-17', 'x', KAMALA_TITLE).ok, false);
  assert.equal(analyseDistrictMarkdown(fx('district-kamala-20261217.md'), '2026-12-17', 'x', '').ok, false);
});

t('Movie names match without case or punctuation', () => {
  assert.equal(titleMatches('Avengers: Doomsday (UA16+)', 'avengers doomsday'), true);
  assert.equal(titleMatches('O.M: Operation Mole', 'om operation'), false);
  assert.equal(titleMatches('O.M: Operation Mole', 'operation mole'), true);
  assert.equal(titleMatches('Anything', ''), false);
  assert.equal(movieKey('  Avengers: DOOMSDAY '), 'avengers doomsday');
});

t('Theatre links: all three sites, tidied and de-duplicated', () => {
  const { theatres, problems } = parseTheatreLinks(`
    https://in.bookmyshow.com/cinemas/chennai/rakki-cinemas-omr-kelambakkam/buytickets/RAKK/20261217?x=1,
    https://ticketnew.com/movies/chennai/kamala-cinemas-4k-rgb-laser-dolby-vadapalani-chennai-c/5059?fromdate=2026-12-17
    https://www.district.in/movies/vettri-theatres-rgb-laser-chrompet-chennai-CD4891?srsltid=abc
    in.bookmyshow.com/cinemas/chennai/rakki-cinemas-omr-kelambakkam/buytickets/RAKK`);
  assert.deepEqual(problems, []);
  assert.deepEqual(theatres.map((t) => [t.site, t.url]), [
    ['bms', 'https://in.bookmyshow.com/cinemas/chennai/rakki-cinemas-omr-kelambakkam/buytickets/RAKK'],
    ['tn', 'https://ticketnew.com/movies/chennai/kamala-cinemas-4k-rgb-laser-dolby-vadapalani-chennai-c/5059'],
    ['district', 'https://www.district.in/movies/vettri-theatres-rgb-laser-chrompet-chennai-CD4891']
  ]);
  assert.deepEqual(theatres.map((t) => t.label),
    ['rakki-cinemas-omr-kelambakkam', 'kamala-cinemas-4k-rgb-laser-dolby-vadapalani-chennai', 'vettri-theatres-rgb-laser-chrompet-chennai']);
});

t('Theatre links: movie pages and other sites are explained, not fetched', () => {
  const { theatres, problems } = parseTheatreLinks(
    'https://in.bookmyshow.com/movies/chennai/some-film/buytickets/ET00480917,' +
    'https://ticketnew.com/movies/some-film-movie-detail-176735,' +
    'https://www.district.in/movies/some-film-movie-tickets-in-chennai-MV176735,' +
    'https://example.com/cinema');
  assert.equal(theatres.length, 0);
  assert.equal(problems.length, 4);
  assert.match(problems[0], /movie page, not a theatre page/);
  assert.match(problems[1], /movie page, not a theatre page/);
  assert.match(problems[2], /movie page, not a theatre page/);
  assert.match(problems[3], /not a BookMyShow, TicketNew or District link/);
});

t('Dates: year-first and day-first, sorted, bad ones explained', () => {
  assert.deepEqual(parseWatchDates('18/12/2026, 2026-12-17\n17-12-2026').map(urlDate),
    ['20261217', '20261218']);
  assert.throws(() => parseWatchDates('31-11-2026'), /not a real date/);
  assert.throws(() => parseWatchDates('Dec 17'), /not a date/);
});

const SID = 'AC' + '0123456789abcdef'.repeat(2);
const TW = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM_NUMBER: '+1 555 123 4567', CALL_TO_NUMBER: '+91 98765 43210' };

t('Phone call: settings, missing values and masking', () => {
  assert.deepEqual(callSettings({}), { kind: 'none' });
  assert.deepEqual(callSettings(TW), { kind: 'twilio', sid: SID, token: 'tok', from: '+15551234567', to: '+919876543210' });
  const bad = callSettings({ ...TW, CALL_TO_NUMBER: '9876543210', TWILIO_AUTH_TOKEN: '' });
  assert.equal(bad.kind, 'none');
  assert.match(bad.problem, /CALL_TO_NUMBER/); assert.match(bad.problem, /TWILIO_AUTH_TOKEN/);
  assert.equal(maskNumber('+919876543210'), '+91******3210');
});

t('Phone call: request carries the numbers and a safe spoken message', () => {
  const req = callRequest(callSettings(TW), 'Open at <Rakki> & Vettri');
  assert.equal(req.url, `https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls.json`);
  const body = new URLSearchParams(req.init.body);
  assert.equal(body.get('To'), '+919876543210');
  assert.equal(body.get('From'), '+15551234567');
  assert.match(body.get('Twiml'), /<Say loop="3">Open at &lt;Rakki&gt; &amp; Vettri<\/Say>/);
  assert.equal(req.init.headers.Authorization, 'Basic ' + Buffer.from(`${SID}:tok`).toString('base64'));
  assert.equal(callTwiml('x'.repeat(900)).match(/x+/)[0].length, 400);
  assert.equal(callRequest({ kind: 'none' }, 'hi'), null);
});

t('Phone call: waits for the result and never throws', async () => {
  const s = callSettings(TW);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const sequence = (...replies) => async () => replies.shift();
  const quiet = [console.log, console.error]; console.log = console.error = () => {};
  try {
    const answered = await placeCall(s, 'hi',
      sequence(json({ sid: 'CA1', status: 'queued' }, 201), json({ status: 'ringing' }), json({ status: 'completed' })),
      { pollMs: 0 });
    assert.deepEqual(answered, { placed: true, status: 'completed', rang: true });
    const missed = await placeCall(s, 'hi', sequence(json({ sid: 'CA2', status: 'queued' }, 201), json({ status: 'no-answer' })), { pollMs: 0 });
    assert.equal(missed.rang, true);
    const failed = await placeCall(s, 'hi', sequence(json({ sid: 'CA3', status: 'queued' }, 201), json({ status: 'failed' })), { pollMs: 0 });
    assert.deepEqual(failed, { placed: true, status: 'failed', rang: false });
    const refused = await placeCall(s, 'hi', async () => json({ code: 21219, message: 'not verified' }, 400));
    assert.deepEqual(refused, { placed: false, status: 'refused', rang: false });
    const offline = await placeCall(s, 'hi', async () => { throw new Error('offline'); });
    assert.equal(offline.placed, false);
    const none = await placeCall({ kind: 'none' }, 'hi', async () => { throw new Error('should not call'); });
    assert.equal(none.placed, false);
  } finally { [console.log, console.error] = quiet; }
});

let failed = 0;
for (const [name, fn] of cases) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
