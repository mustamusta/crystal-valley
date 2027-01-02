// The line between two phones that play Crystal Valley together. The game only sees window.Together: start, say, send, take, state.
// The free relays bring the two phones together; then they talk directly when their networks allow it, because that is several times faster.
import { openRoom, newCode, readCode } from './net.js';
import { Seat, QUIET } from './seat.js';

const GAME = 'crystalvalley', HELLO = 700, SLOW = 90, MOST = 200;		// ms between greetings; ms between packets when they go through the relays; packets kept for the game
const PROBE = 200, DOUBT = 700, DEAD = 4000;		// ms between questions on the direct line; without an answer for so long the relays carry the game too; for so long the line is given up
const now = () => performance.now();
// The last room stays remembered on this phone, so that who was thrown out comes back to the same seat as the same player.
const KEPT = 'crystalvalley.room', FRESH = 3 * 3600e3, visit = Math.random();		// visit: a new one each time the page is opened
const kept = () => { try { const k = JSON.parse(localStorage.getItem(KEPT)); return k && readCode(k.code) && (k.side === 0 || k.side === 1) && typeof k.id === 'string' && Date.now() - k.at < FRESH ? k : null; } catch { return null; } };
const keepRoom = () => { try { if (seat) localStorage.setItem(KEPT, JSON.stringify({ code, side: seat.seat, id: seat.id, at: Date.now() })); } catch {} };
let room = null, seat = null, code = '', about = '', theirs = '', inbox = [], timer = 0, trip = 0, echo = null, sentAt = 0, pc = null, direct = null, tries = 0, signs = [], seen = -1, late = null, quick = false;
let asker = 0, asked = 0, answered = 0, relayed = 0, misses = 0, called = -Infinity, theirVisit = null;

const open = () => direct?.readyState === 'open';
// A dead line can say "open" for a long time. Only an answer proves that both ways work.
const good = () => open() && now() - answered < DOUBT;
const linked = () => !!seat && seat.linked(now());

function hear(m) {
  if (!seat || !seat.admit(m, now())) return;
  relayed = now();
  const fresh = m.visit !== theirVisit; theirVisit = m.visit;		// the same friend, but the page was opened again
  if (seat.newcomer || fresh) { hangUp(); theirs = ''; inbox = []; seen = -1; tries = misses = 0; called = -Infinity; }
  if (m.bye) return;
  if (typeof m.about === 'string') theirs = m.about.slice(0, 2000);
  if (typeof m.game === 'string') keep(m.game);
  if (Number.isFinite(m.ping)) echo = { t: m.ping, at: now() };
  if (Number.isFinite(m.pong) && !good()) { const t = now() - m.pong; if (t >= 0 && t < 5000) trip = trip ? trip * 0.7 + t * 0.3 : t; }
  if (Array.isArray(m.signs)) learn(m.signs, m.call);
}
function keep(text) { inbox.push(text); if (inbox.length > MOST) inbox.shift(); }

function hello() {
  if (!room) return;
  const m = { ...seat.greet(), visit, about, ping: now() };
  if (echo) m.pong = echo.t + (now() - echo.at);
  if (signs.length && !open()) { m.signs = signs; m.call = tries; }
  room.send(m);
  if (seat.seat === 0 && linked() && !open() && now() - called > (misses < 3 ? 12000 : 60000)) call();		// never stops trying: the phone may be in another network by now
}

// Talking directly. Seat 0 calls, seat 1 answers. All signs are sent with every greeting until the line stands, so a lost message does not matter.
function line() {
  hangUp(); signs = []; seen = -1;
  pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const me = pc;
  pc.onicecandidate = e => { if (me === pc && e.candidate && signs.length < 30) signs.push({ ice: e.candidate.toJSON() }); };
  pc.ondatachannel = e => { if (me === pc) take(e.channel); };
  return pc;
}
// The way there and back must be measured on the line that the game uses: the relays are ten times slower.
function probe() {
  const t = now(), gap = t - asked; asked = t; if (!open()) return;
  if (gap > 1000) answered += gap;		// this phone itself stood still: no reason to doubt the line
  if (t - answered > DEAD && relayed - answered > DEAD - 1000) { hangUp(); called = -Infinity; hello(); return; }		// the friend is there, but not on this line: call again
  direct.send('?' + t);
}
function measured(sent) { if (!good()) quick = false; answered = now(); misses = 0; const t = now() - sent; if (t >= 0 && t < 5000) { trip = quick ? trip * 0.7 + t * 0.3 : t; quick = true; } }
function take(channel) {
  direct = channel; quick = false; channel.onopen = () => { if (channel !== direct) return; answered = now(); for (let i = 0; i < 4; ++i) setTimeout(probe, i * 120); };
  channel.onmessage = e => { if (channel !== direct || typeof e.data !== 'string' || e.data.length > 20000 || !seat) return; seat.heard = now(); const c = e.data[0]; if (c === '?') { if (open()) direct.send('!' + e.data.slice(1)); } else if (c === '!') measured(+e.data.slice(1)); else keep(e.data); };
  channel.onclose = () => { if (channel === direct) hangUp(); };
}
async function call() {
  ++tries; ++misses; called = now();
  try {
    const me = line(); take(me.createDataChannel('game', { ordered: false, maxRetransmits: 0 }));
    const offer = await me.createOffer(); await me.setLocalDescription(offer); if (me === pc) signs.unshift({ sdp: { type: offer.type, sdp: offer.sdp } });
  } catch { hangUp(); }
}
async function learn(list, number) {
  try {
    if (seat.seat === 1 && list[0]?.sdp?.type === 'offer' && number !== tries) {
      tries = number; const me = line(); await me.setRemoteDescription(list[0].sdp); if (me !== pc) return;
      const answer = await me.createAnswer(); await me.setLocalDescription(answer); if (me === pc) signs.unshift({ sdp: { type: answer.type, sdp: answer.sdp } });
    }
    if (seat.seat === 0 && number !== tries) return;
    if (seat.seat === 0 && list[0]?.sdp?.type === 'answer' && pc && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription(list[0].sdp);
    if (!pc?.remoteDescription) return;
    for (let i = Math.max(1, seen + 1); i < list.length && i < 31; ++i) { seen = i; if (list[i]?.ice) await pc.addIceCandidate(list[i].ice); }
  } catch { /* the relays go on */ }
}
function hangUp() { const p = pc, d = direct; pc = direct = null; signs = []; try { d?.close(); p?.close(); } catch {} }

window.Together = {
  // seat 0 makes a room and gets its code back; seat 1 comes in with a code. Empty: the code is not a code
  start(which, text) {
    const old = kept(), c = readCode(text) ?? (which === 0 ? newCode() : null); if (!c) return '';		// seat 0 with a code: back into the own room
    this.stop(); code = c; seat = new Seat({ seat: which, id: old?.code === c && old.side === which ? old.id : crypto.randomUUID() }); room = openRoom(GAME, code, which, hear);
    theirVisit = null; keepRoom(); timer = setInterval(() => { hello(); if (linked()) keepRoom(); }, HELLO); asked = now(); asker = setInterval(probe, PROBE); return code;
  },
  // forget: left on purpose, there is no way back
  stop(forget = false) { if (forget) try { localStorage.removeItem(KEPT); } catch {} if (!room) return; room.send({ id: seat.id, visit, bye: true }); const r = room; setTimeout(() => r.close(), 400); clearInterval(timer); clearInterval(asker); clearTimeout(late); late = null; hangUp(); room = seat = null; code = about = theirs = ''; inbox = []; trip = 0; tries = misses = 0; called = -Infinity; echo = null; },
  say(text) { if (about !== text) { about = text; hello(); } },			// what the friend must always know: hero, place, start number
  heard: () => theirs,
  send(text) {
    if (!linked()) return;
    if (open() && direct.bufferedAmount < 60000) direct.send(text);
    if (good()) return;
    clearTimeout(late); const go = () => { late = null; sentAt = now(); room?.send({ ...seat.greet(), visit, game: text }); };		// only the newest: it holds everything the friend may miss
    const wait = SLOW - (now() - sentAt); if (wait <= 0) go(); else late = setTimeout(go, wait);
  },
  // the phone's own menu for sending; without one the link is copied
  share() { const url = this.link(); if (!code) return; const copy = () => navigator.clipboard?.writeText(url).catch(() => {}); if (navigator.share) navigator.share({ url }).catch(e => { if (e?.name !== 'AbortError') copy(); }); else copy(); },
  take: () => inbox.shift() ?? '',
  state: () => !room ? 0 : seat.full ? 4 : !linked() ? (seat.peer && !seat.left ? 5 : 1) : good() ? 3 : 2,		// 0 alone, 1 waits for a friend, 2 through the relays, 3 directly, 4 the room is full, 5 the friend is away
  last() { const k = kept(); return k ? k.side + k.code : ''; },
  trip: () => Math.round(trip), code: () => code, link: () => location.origin + location.pathname + '?with=' + code, asked: () => readCode(new URLSearchParams(location.search).get('with')) ?? '',
};
addEventListener('pagehide', () => window.Together.stop());
