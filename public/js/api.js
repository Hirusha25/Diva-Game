/**
 * Backend client. Talks to the PHP API next to the page (public/api/*.php).
 * In offline preview builds (window.__DIVA_OFFLINE) every call resolves
 * locally so the game is playable without a server.
 */
const BASE = globalThis.__DIVA_API_BASE || 'api/';
const OFFLINE = !!globalThis.__DIVA_OFFLINE;
const TOKEN_KEY = 'diva.token';
const NAME_KEY = 'diva.name';
const BEST_KEY = 'diva.best';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// One-time wipe of sign-ups saved in this browser by earlier builds (the
// static build keeps name, number and gender here). Bump RESET to wipe again.
const RESET = '2026-12-07';
if (store.get('diva.reset') !== RESET) {
  for (const k of [TOKEN_KEY, NAME_KEY, BEST_KEY, 'diva.profile']) store.set(k, null);
  store.set('diva.reset', RESET);
}
const profile = () => { try { return JSON.parse(store.get('diva.profile') || 'null') || {}; } catch { return {}; } };

async function call(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = store.get(TOKEN_KEY);
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError('No connection. Check your internet and try again.', 0);
  }
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok || data.ok === false) throw new ApiError(data.error || `Request failed (${res.status})`, res.status, data);
  return data;
}

export class ApiError extends Error {
  constructor(message, status, data = {}) { super(message); this.status = status; this.data = data; }
}

export const api = {
  offline: OFFLINE,
  hasToken: () => !!store.get(TOKEN_KEY),
  /** forget this player on this device: name, number, gender and best score */
  signOut: () => { for (const k of [TOKEN_KEY, NAME_KEY, BEST_KEY, 'diva.profile']) store.set(k, null); },

  /** details: { gender: 'male' | 'female', consentGame: true, consentMarketing: boolean } */
  async register(name, phone, details = {}) {
    if (OFFLINE) {
      store.set(NAME_KEY, name);
      store.set('diva.profile', JSON.stringify({ phone, ...details, at: new Date().toISOString() }));
      return { ok: true, resend_in: 0, otp_length: 4, offline: true };
    }
    const r = await call('register.php', {
      method: 'POST', auth: false,
      body: { name, phone, gender: details.gender, consent_game: !!details.consentGame, consent_marketing: !!details.consentMarketing },
    });
    // OTP switched off on the server (config otp.enabled = false): already signed in, no code step
    if (r.token) { store.set(TOKEN_KEY, r.token); store.set(NAME_KEY, r.player.name); }
    return r;
  },

  async verify(phone, code) {
    if (OFFLINE) return { ok: true, player: { name: store.get(NAME_KEY) || 'Player', gender: profile().gender || null, best: +store.get(BEST_KEY) || 0 } };
    const r = await call('verify.php', { method: 'POST', body: { phone, code }, auth: false });
    store.set(TOKEN_KEY, r.token);
    store.set(NAME_KEY, r.player.name);
    return r;
  },

  /** Returns the signed-in player or null (token missing / expired). */
  async me() {
    if (OFFLINE) {
      const name = store.get(NAME_KEY);
      return name ? { name, gender: profile().gender || null, best: +store.get(BEST_KEY) || 0 } : null;
    }
    if (!store.get(TOKEN_KEY)) return null;
    try {
      return (await call('me.php')).player;
    } catch (e) {
      if (e.status === 401) store.set(TOKEN_KEY, null);
      return null;
    }
  },

  async submitScore(score, distance, duration) {
    const best = Math.max(+store.get(BEST_KEY) || 0, score);
    store.set(BEST_KEY, String(best));
    if (OFFLINE) return { score, best, rank: null, top: [] };
    return call('score.php', { method: 'POST', body: { score, distance, duration } });
  },

  async leaderboard() {
    if (OFFLINE) return { top: [] };
    return call('leaderboard.php', { auth: false });
  },
};
