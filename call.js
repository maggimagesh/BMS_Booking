// Optional phone-call alert, so an opening at 2 AM wakes you up instead of
// waiting in your inbox. The call is a free Telegram voice call placed by
// CallMeBot (callmebot.com): Telegram rings your phone and reads the message.
//
// Set it up with one repository secret:
// - CALL_TELEGRAM_USER: your Telegram username (@name), or the phone number
//   your Telegram account uses, with the country code (+91...).
// You must first allow CallMeBot to call you, once (see README).
//
// If it is not set, no call is made and the email works as before.

const TELEGRAM_CALL_URL = 'https://api.callmebot.com/start.php';
const MAX_TEXT = 256;   // CallMeBot cuts the spoken message here

const clean = (v) => String(v || '').trim();

/** Whether a call is set up, or why the setting cannot be used. */
export function callSettings(env) {
  const raw = clean(env.CALL_TELEGRAM_USER).replace(/\s/g, '');
  if (!raw) return { kind: 'none' };
  if (/^\+\d{8,15}$/.test(raw)) return { kind: 'telegram', user: raw };
  if (/^@?[A-Za-z][A-Za-z0-9_]{4,31}$/.test(raw)) {
    return { kind: 'telegram', user: raw.startsWith('@') ? raw : `@${raw}` };
  }
  return {
    kind: 'none',
    problem: 'CALL_TELEGRAM_USER must be your Telegram username, like @yourname, ' +
      'or your Telegram phone number with the country code, like +919876543210.'
  };
}

/** One line for the run's log. */
export function describeCall(settings) {
  if (settings.kind === 'telegram') return 'Telegram call set up';
  if (settings.problem) return `NOT SET UP - ${settings.problem}`;
  return 'not set up (optional)';
}

/** The CallMeBot address for this call, or null when no call is set up. */
export function callUrl(settings, text) {
  if (settings.kind !== 'telegram') return null;
  const q = new URLSearchParams({
    user: settings.user,
    text: clean(text).slice(0, MAX_TEXT),
    rpt: '3'   // say the message three times
  });
  return `${TELEGRAM_CALL_URL}?${q}`;
}

/**
 * Place the call. Never throws: a call that fails must not stop the email or
 * the rest of the run. Returns true when CallMeBot accepted it.
 */
export async function placeCall(settings, text, fetchImpl = fetch) {
  const url = callUrl(settings, text);
  if (!url) return false;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(90000) });
    const body = (await res.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!res.ok || /\berror\b/i.test(body)) {
      console.error(`   Telegram call failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
      return false;
    }
    console.log('   Telegram call placed');
    return true;
  } catch (e) {
    console.error(`   Telegram call failed: ${e.message}`);
    return false;
  }
}
