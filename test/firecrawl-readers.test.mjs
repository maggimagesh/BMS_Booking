// Run: node test/firecrawl-readers.test.mjs
// Fixtures are trimmed copies of real Firecrawl markdown, captured 28 Nov 2026.
import fs from 'fs';
import assert from 'assert/strict';
import { analyseTicketnewMarkdown, analyseBmsVenueMarkdown } from '../extract.js';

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

let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
