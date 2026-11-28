// Optional phone-call alert, so an opening at 2 AM wakes you up instead of
// waiting in your inbox. The call is a normal phone call to your mobile,
// placed through Twilio (twilio.com); a voice reads out what opened.
//
// Set it up with four repository secrets (see README):
// - TWILIO_ACCOUNT_SID: your Twilio Account SID (starts with AC)
// - TWILIO_AUTH_TOKEN:  your Twilio Auth Token
// - TWILIO_FROM_NUMBER: your Twilio phone number, like +15551234567
// - CALL_TO_NUMBER:     your mobile number, like +919876543210
//
// If none of them is set, no call is made and the email works as before.

const API = 'https://api.twilio.com/2010-04-01';
const MAX_TEXT = 400;
const FINAL = new Set(['completed', 'busy', 'failed', 'no-answer', 'canceled']);

const clean = (v) => String(v || '').trim();
const phone = (v) => clean(v).replace(/[\s()-]/g, '');

/** Whether a call is set up, or why the settings cannot be used. */
export function callSettings(env) {
  const sid = clean(env.TWILIO_ACCOUNT_SID);
  const token = clean(env.TWILIO_AUTH_TOKEN);
  const from = phone(env.TWILIO_FROM_NUMBER);
  const to = phone(env.CALL_TO_NUMBER);
  if (!sid && !token && !from && !to) return { kind: 'none' };

  const problems = [];
  if (!/^AC[0-9a-f]{32}$/i.test(sid)) problems.push('TWILIO_ACCOUNT_SID must be the Account SID from your Twilio console (AC followed by 32 letters and digits)');
  if (!token) problems.push('TWILIO_AUTH_TOKEN is missing');
  if (!/^\+\d{8,15}$/.test(from)) problems.push('TWILIO_FROM_NUMBER must be your Twilio phone number with the country code, like +15551234567');
  if (!/^\+\d{8,15}$/.test(to)) problems.push('CALL_TO_NUMBER must be your mobile number with the country code, like +919876543210');
  if (problems.length) return { kind: 'none', problem: problems.join('. ') + '.' };
  return { kind: 'twilio', sid, token, from, to };
}

/** One line for the run's log. */
export function describeCall(settings) {
  if (settings.kind === 'twilio') return `phone call to ${maskNumber(settings.to)} set up`;
  if (settings.problem) return `NOT SET UP - ${settings.problem}`;
  return 'not set up (optional)';
}

/** +919876543210 -> +91******3210, so the log doesn't show the whole number. */
export function maskNumber(n) {
  const s = String(n);
  return s.length > 7 ? s.slice(0, 3) + '*'.repeat(s.length - 7) + s.slice(-4) : s;
}

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** What Twilio should say: the message three times, after a short pause. */
export function callTwiml(text) {
  const said = xml(clean(text).slice(0, MAX_TEXT));
  return `<Response><Pause length="1"/><Say loop="3">${said}</Say></Response>`;
}

/** The request that starts the call, or null when no call is set up. */
export function callRequest(settings, text) {
  if (settings.kind !== 'twilio') return null;
  return {
    url: `${API}/Accounts/${settings.sid}/Calls.json`,
    init: {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${settings.sid}:${settings.token}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        To: settings.to,
        From: settings.from,
        Twiml: callTwiml(text),
        Timeout: '45'   // let it ring for 45 seconds
      }).toString()
    }
  };
}

const STATUS_TEXT = {
  completed: 'answered',
  'no-answer': 'rang, but nobody answered',
  busy: 'your line was busy',
  failed: 'failed - Twilio could not connect it',
  canceled: 'cancelled',
  ringing: 'still ringing when the check stopped waiting',
  'in-progress': 'answered, still talking when the check stopped waiting',
  queued: 'still queued when the check stopped waiting',
  initiated: 'still dialling when the check stopped waiting'
};

/** Did the call reach the phone? A missed call still rang, which is the point. */
export const reachedPhone = (status) => !['failed', 'busy', 'canceled', 'queued', 'initiated'].includes(status);

async function twilioError(res) {
  try {
    const j = await res.json();
    return `${j.message || 'unknown error'}${j.code ? ` (Twilio error ${j.code})` : ''}`;
  } catch { return 'no details'; }
}

/**
 * Place the call and wait to hear how it went. Never throws: a call that
 * fails must not stop the email or the rest of the run.
 * Returns { placed, status, rang }.
 */
export async function placeCall(settings, text, fetchImpl = fetch, { waitMs = 120000, pollMs = 5000 } = {}) {
  const req = callRequest(settings, text);
  if (!req) return { placed: false, status: 'not-set-up', rang: false };
  try {
    const res = await fetchImpl(req.url, { ...req.init, signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      console.error(`   Phone call failed (HTTP ${res.status}): ${await twilioError(res)}`);
      return { placed: false, status: 'refused', rang: false };
    }
    const call = await res.json();
    let status = call.status || 'queued';
    console.log(`   Phone call placed to ${maskNumber(settings.to)}`);

    const statusUrl = `${API}/Accounts/${settings.sid}/Calls/${call.sid}.json`;
    const deadline = Date.now() + waitMs;
    while (!FINAL.has(status) && Date.now() < deadline) {
      if (pollMs) await new Promise((r) => setTimeout(r, pollMs));
      try {
        const s = await fetchImpl(statusUrl, {
          headers: { Authorization: req.init.headers.Authorization },
          signal: AbortSignal.timeout(15000)
        });
        if (s.ok) status = (await s.json()).status || status;
      } catch { /* keep waiting */ }
    }
    const rang = reachedPhone(status);
    (rang ? console.log : console.error)(`   Phone call result: ${STATUS_TEXT[status] || status}`);
    return { placed: true, status, rang };
  } catch (e) {
    console.error(`   Phone call failed: ${e.message}`);
    return { placed: false, status: 'error', rang: false };
  }
}
