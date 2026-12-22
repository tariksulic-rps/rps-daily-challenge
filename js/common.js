import { TIERS, MISS, TOP_METRES, LANDMARKS, QUESTIONS_PER_DAY, CLASS_GOAL } from "./config.js";

// ---------- time ----------
// Test helpers: ?date=2026-12-16&time=10:30 pretends it is that moment.
const params = new URLSearchParams(location.search);
let offset = 0;
if (params.has("date") || params.has("time")) {
  const real = new Date();
  const sim = new Date(real);
  if (params.has("date")) {
    const [y, m, d] = params.get("date").split("-").map(Number);
    sim.setFullYear(y, m - 1, d);
  }
  if (params.has("time")) {
    const [h, mi] = params.get("time").split(":").map(Number);
    sim.setHours(h, mi, 0, 0);
  }
  offset = sim - real;
}
export const now = () => Date.now() + offset;
const pad = n => String(n).padStart(2, "0");
export const dateStr = (t = now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const hhmm = t => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function at(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
}
export function countdown(ms) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h}h ${pad(m)}m` : `${m}:${pad(s % 60)}`;
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function niceDate(date) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(y, m - 1, d);
  return `${DAYS[t.getDay()]} ${d} ${MONTHS[m - 1]}`;
}

// ---------- text ----------
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/đ/g, "dj").replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/ı/g, "i")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/&/g, " and ")
    .replace(/^(the|a|an)\s+/, "")
    .replace(/[^a-z0-9+#]/g, "");
}
export const slug = s => norm(s).replace(/[+#]/g, "") || "x";

async function sha(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 6).map(b => b.toString(16).padStart(2, "0")).join("");
}
const fuzzyOk = n => n.length >= 5 && !/^[0-9]+$/.test(n);
const deletions = n => { const out = new Set(); for (let i = 0; i < n.length; i++) out.add(n.slice(0, i) + n.slice(i + 1)); return [...out]; };

// Build the hidden answer map for one question (admin side).
// e: exact spellings, f: one-letter-off spellings. Keys are short hashes, so the answers can't simply be read.
export async function buildMatcher(answers, salt) {
  const e = {}, f = {};
  for (let ci = 0; ci < answers.length; ci++) {
    for (const alias of answers[ci].split("|")) {
      const n = norm(alias);
      if (!n) continue;
      const h = await sha(salt + n);
      if (e[h] === undefined) e[h] = ci;
      if (fuzzyOk(n)) for (const d of deletions(n)) {
        const hd = await sha(salt + d);
        f[hd] = f[hd] === undefined || f[hd] === ci ? ci : -1;
      }
    }
  }
  for (const k of Object.keys(f)) if (f[k] < 0) delete f[k];
  return { e, f };
}

// Returns the answer number, or -1 if it is not on the list.
// Forgiving on purpose: ignores capitals, accents, spaces, "the/a/an", singular vs plural,
// one wrong letter in words of 5+ letters, and two to three in words of 7+ letters (most letters right).
export async function matchAnswer(q, salt, text) { return (await matchAnswerInfo(q, salt, text)).ci; }
// Same, but also says whether the spelling was forgiven (close: true).
export async function matchAnswerInfo(q, salt, text) {
  const n = norm(text);
  if (!n) return { ci: -1 };
  const H = {}; const h = async x => H[x] ??= await sha(salt + x);
  const forms = [n];
  if (n.length > 3 && !/^[0-9]+$/.test(n)) {
    if (n.endsWith("es")) forms.push(n.slice(0, -2));
    if (n.endsWith("s")) forms.push(n.slice(0, -1)); else forms.push(n + "s");
  }
  for (const v of forms) { const k = await h(v); if (q.e[k] !== undefined) return { ci: q.e[k], close: false }; }
  if (!fuzzyOk(n)) return { ci: -1 };
  for (const v of forms) {
    const k = await h(v);
    if (q.f[k] !== undefined) return { ci: q.f[k], close: true };
    for (const d of deletions(v)) {
      const hd = await h(d);
      if (q.e[hd] !== undefined && d.length >= 4) return { ci: q.e[hd], close: true };
      if (q.f[hd] !== undefined) return { ci: q.f[hd], close: true };
    }
  }
  if (n.length >= 7) {
    for (const d of deletions(n)) for (const d2 of deletions(d)) {
      const k = await h(d2);
      if (q.f[k] !== undefined) return { ci: q.f[k], close: true };
      if (d2.length >= 5 && q.e[k] !== undefined) return { ci: q.e[k], close: true };
    }
  }
  return { ci: -1 };
}

// ---------- scoring ----------
export function tierFor(count, n) {
  if (!count || !n) return MISS;
  if (count === 1) return TIERS[0];
  const share = count / n;
  return TIERS.slice(1).find(t => share <= t.max) || TIERS[TIERS.length - 1];
}
export function scorePlay(play, counts) {
  const rows = [];
  let total = 0;
  for (let qi = 0; qi < QUESTIONS_PER_DAY; qi++) {
    const a = (play.answers || [])[qi];
    let tier = MISS, count = 0;
    if (a && a.ci >= 0) {
      count = counts?.c?.[qi]?.[a.ci] || 0;
      tier = tierFor(count, counts?.n?.[qi] || 0);
    }
    total += tier.points;
    rows.push({ a, tier, count });
  }
  return { total, rows, metres: metres(total) };
}
// ---------- whole-day results from the school scoreboards ----------
export function mergeCounts(boards) {
  const n = {}, c = {};
  const add = src => {
    for (const [qi, v] of Object.entries(src?.n || {})) n[qi] = (n[qi] || 0) + v;
    for (const [qi, m] of Object.entries(src?.c || {})) for (const [ci, v] of Object.entries(m || {})) { c[qi] ||= {}; c[qi][ci] = (c[qi][ci] || 0) + v; }
  };
  (boards?.shards || []).forEach(add);
  if (boards?.legacy) add(boards.legacy);
  return { n, c };
}
// Every player of the day with points and metres, best first. `plays` is only needed for days before scoreboards existed.
export function rankPlayers(boards, counts, plays = null) {
  let list = [];
  for (const sh of boards?.shards || []) for (const [key, e] of Object.entries(sh.b || {}))
    list.push({ key, school: sh.school, cls: e.k, name: e.n, t: e.t || 0, answers: (e.a || []).map(ci => ({ ci })) });
  if (!list.length && plays) list = plays.filter(p => (p.answers || []).length).map(p => ({
    school: p.school || "rpi", cls: p.cls, name: p.name, answers: p.answers, t: p.answers.reduce((s, a) => s + (a?.s || 20), 0) }));
  list.forEach(p => Object.assign(p, scorePlay(p, counts)));
  list.sort((a, b) => b.total - a.total || a.t - b.t);
  list.forEach((p, i) => p.rank = i && p.total === list[i - 1].total && p.t === list[i - 1].t ? list[i - 1].rank : i + 1);
  return list;
}
// average metres per team ([school, class] pairs) and per school
export function teamAverages(players, keyFn) {
  const m = new Map();
  players.forEach(p => { const k = keyFn(p); const x = m.get(k) || { key: k, sum: 0, n: 0 }; x.sum += p.metres; x.n++; m.set(k, x); });
  return [...m.values()].map(x => ({ ...x, avg: Math.round(x.sum / x.n) })).sort((a, b) => b.avg - a.avg || b.n - a.n);
}

// sizes: how many students each class has ({"rpi|1A": 23}). Classes that reached the class goal get the extra metres.
export const classSize = (sizes, school, cls) => sizes?.[`${school}|${cls}`] || 0;
export const reachedGoal = (n, size) => size > 0 && n / size >= CLASS_GOAL.share;
export const goalNeeds = (n, size) => Math.max(0, Math.ceil(size * CLASS_GOAL.share - 1e-9) - n);
export function withGoal(list, school, sizes) {
  return list.map(x => { const goal = reachedGoal(x.n, classSize(sizes, school, x.key)); return { ...x, goal, avg: x.avg + (goal ? CLASS_GOAL.metres : 0) }; })
    .sort((a, b) => b.avg - a.avg || b.n - a.n);
}

export const metres = points => Math.round(points / (100 * QUESTIONS_PER_DAY) * TOP_METRES);
export function landmark(m) {
  let passed = null;
  for (const l of LANDMARKS) if (m >= l.m) passed = l;
  return passed;
}
export const fmtM = m => m.toLocaleString("en-US") + " m";

// ---------- picture ----------
// The Sarajevo skyline of peaks, used on every screen. `climb` (0..1) places the climber marker.
export function mountainsSVG(climb = null, cls = "", fit = "xMidYMax slice") {
  const marker = climb === null ? "" : (() => {
    // path along the main ridge
    const x = 60 + climb * 520, y = 300 - climb * 225;
    return `<g class="climber" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle r="11"/><circle r="4" class="dot"/></g>`;
  })();
  return `<svg class="mountains ${cls}" viewBox="0 0 800 320" preserveAspectRatio="${fit}" data-fit="${fit}" aria-hidden="true">
  <circle class="sun" cx="640" cy="92" r="46"/>
  <path class="m3" d="M0 230 L90 150 L150 190 L250 95 L330 160 L420 110 L520 170 L610 120 L700 175 L800 140 L800 320 L0 320Z"/>
  <path class="m2" d="M0 260 L120 175 L200 225 L300 140 L380 200 L470 150 L560 215 L660 165 L800 230 L800 320 L0 320Z"/>
  <path class="m1" d="M0 300 L60 300 L330 110 L580 75 L720 210 L800 250 L800 320 L0 320Z"/>
  <path class="snow" d="M520 84 L580 75 L622 116 L600 108 L585 122 L566 104 L545 116Z"/>
  <path class="trail" d="M60 300 Q200 230 330 190 T580 75" fill="none"/>
  ${marker}
</svg>`;
}

// Small drawn badges for the tiers (no emoji).
export function tierIcon(id) {
  const shapes = {
    eagle: `<path d="M2 12 L9 9 L12 4 L15 9 L22 12 L15 13 L12 20 L9 13Z"/>`,
    summit: `<path d="M2 20 L12 4 L22 20Z"/><path class="cut" d="M9 9 L12 4 L15 9 L12 8Z"/>`,
    peak: `<path d="M2 20 L9 8 L13 14 L16 10 L22 20Z"/>`,
    ridge: `<path d="M2 20 L7 12 L11 15 L15 10 L22 20Z"/>`,
    forest: `<path d="M7 3 L12 12 H9 L13 19 H1 L5 12 H2Z"/><path d="M17 7 L22 19 H12Z"/>`,
    valley: `<path d="M2 20 L2 9 Q12 22 22 9 L22 20Z"/>`,
    miss: `<path d="M5 5 L19 19 M19 5 L5 19" stroke="currentColor" stroke-width="3" fill="none"/>`
  };
  return `<svg class="ti ti-${id}" viewBox="0 0 24 24" aria-hidden="true">${shapes[id] || ""}</svg>`;
}

// On very wide, short areas "slice" would cut the tops off the peaks: stretch the range sideways instead.
export function fitMountains() {
  for (const svg of document.querySelectorAll("svg.mountains")) {
    const w = svg.clientWidth, h = svg.clientHeight;
    if (!w || !h) continue;
    const want = w / h > 2.5 ? "none" : svg.dataset.fit;
    if (svg.getAttribute("preserveAspectRatio") !== want) svg.setAttribute("preserveAspectRatio", want);
    const sun = svg.querySelector(".sun"), k = w / h / 2.5;  // keep the sun round when stretched
    if (sun) sun.setAttribute("transform", want === "none" ? `translate(640 92) scale(${(1 / k).toFixed(3)} 1) translate(-640 -92)` : "");
  }
}
if (typeof window !== "undefined") {
  addEventListener("resize", fitMountains);
  new MutationObserver(() => requestAnimationFrame(fitMountains)).observe(document.documentElement, { childList: true, subtree: true });
}
