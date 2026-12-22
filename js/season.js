// ---- Season leaderboard, streaks and badges ----
// The admin page adds up every revealed day of the season into ONE record (season/<id>), so phones and TVs
// read a single document. Phones and TVs add today's results on top themselves at lunch, so the season is
// up to date the moment results come out, even before the admin page has saved it.
import { TOP_METRES } from "./config.js";
import { reachedGoal, classSize } from "./common.js";
import { CLASS_GOAL } from "./config.js";

// Default season (the admin page can change it under "Season").
export const DEFAULT_SEASON = { id: "spring-2027", name: "Spring 2027", from: "2027-02-01", to: "2027-06-11" };

// Badges, roughly from easiest to hardest. test(player, today) gets the player's season record and today's result.
export const BADGES = [
  { id: "first",    icon: "🥾", name: "First steps",      desc: "Your first climb of the season",            test: p => p.d >= 1 },
  { id: "eagle1",   icon: "🦅", name: "First Eagle",      desc: "An answer nobody else gave",                test: p => p.e >= 1 },
  { id: "clean",    icon: "✅", name: "Clean sheet",      desc: "All 5 answers accepted in one climb",       test: (p, t) => t.rows.every(r => r.tier.id !== "miss") },
  { id: "streak5",  icon: "🔥", name: "Full week",        desc: "5 school days in a row",                    test: p => p.r >= 5 },
  { id: "jahorina", icon: "⛷️", name: "Above Jahorina",   desc: "Climb higher than 1,916 m in one day",      test: (p, t) => t.metres >= 1916 },
  { id: "climbs10", icon: "🎒", name: "Regular",          desc: "10 climbs this season",                     test: p => p.d >= 10 },
  { id: "eagle10",  icon: "🪶", name: "Eagle eye",        desc: "10 Eagles this season",                     test: p => p.e >= 10 },
  { id: "streak10", icon: "💪", name: "Two weeks strong", desc: "10 school days in a row",                   test: p => p.r >= 10 },
  { id: "top",      icon: "🥇", name: "Climber of the day", desc: "Number 1 of all climbers on a day",       test: (p, t) => t.rank === 1 },
  { id: "maglic",   icon: "🏔️", name: "Maglić",           desc: "A perfect day: the top at 2,386 m",         test: (p, t) => t.metres >= TOP_METRES },
  { id: "climbs40", icon: "🐐", name: "Mountain goat",    desc: "40 climbs this season",                     test: p => p.d >= 40 },
  { id: "eagle25",  icon: "👑", name: "Eagle legend",     desc: "25 Eagles this season",                     test: p => p.e >= 25 },
  { id: "streak25", icon: "⚡", name: "Unstoppable",      desc: "25 school days in a row",                   test: p => p.r >= 25 }
];
export const badgeById = Object.fromEntries(BADGES.map(b => [b.id, b]));

export const playerId = (school, key) => `${school}|${key}`;
export const classId = (school, cls) => `${school}|${cls}`;

export function emptySeason(meta) {
  return { id: meta.id, name: meta.name, from: meta.from, to: meta.to, days: [], p: {}, c: {}, w: null, ch: {} };
}
// the Monday of a date's week
export function mondayOf(date) {
  const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Streak saver: one missed game day a month doesn't break a streak.
// Given how the season stands (days = game days so far), would a climb on the next game day continue the player's streak?
function keeps(days, p) {
  const i = days.indexOf(p.l), missed = days.length - 1 - i;
  if (i < 0 || missed > 1) return null;
  if (!missed) return { saver: null };
  const month = days[days.length - 1].slice(0, 7);
  return p.v === month ? null : { saver: month };
}
export const saverActive = (season, p) => !!keeps(season.days, p)?.saver;
export const inSeason = (season, date) => !!season && date >= season.from && date <= season.to;

// Add one revealed day. `players` comes from rankPlayers() (every climber of all schools, with metres, rows and rank).
// Days must be added in date order. sizes = students per class (for the class goal). Returns the season (changed in place).
export function addDay(season, date, players, sizes = {}) {
  if (season.days.includes(date) || !players.length) return season;
  const before = season.days.slice();
  season.days.push(date);
  const mon = mondayOf(date);
  if (season.w?.mon !== mon) season.w = { mon, n: 0, p: {}, c: {} };
  const week = season.w; week.n++;
  // players
  for (const t of players) {
    const id = playerId(t.school, t.key);
    const p = season.p[id] ||= { n: t.name, k: t.cls, s: t.school, m: 0, d: 0, e: 0, b: 0, r: 0, x: 0, l: null, g: {} };
    p.n = t.name;
    p.m += t.metres;
    p.d += 1;
    p.e += t.rows.filter(r => r.tier.id === "eagle").length;
    p.b = Math.max(p.b, t.metres);
    const k = p.l ? keeps(before, p) : null;     // streak: game days in a row (days without a climb don't break it)
    p.r = k ? p.r + 1 : 1;
    if (k?.saver) p.v = k.saver;
    week.p[id] = (week.p[id] || 0) + t.metres;
    p.x = Math.max(p.x, p.r);
    p.l = date;
    for (const b of BADGES) if (!p.g[b.id] && b.test(p, t)) p.g[b.id] = date;
  }
  // classes: each day adds the class's average height (like the daily ranking), so small classes aren't disadvantaged
  const teams = new Map();
  for (const t of players) {
    const id = classId(t.school, t.cls);
    const x = teams.get(id) || { s: t.school, k: t.cls, sum: 0, n: 0 };
    x.sum += t.metres; x.n++; teams.set(id, x);
  }
  for (const [id, x] of teams) {
    const c = season.c[id] ||= { s: x.s, k: x.k, m: 0, d: 0, w: 0 };
    x.avg = Math.round(x.sum / x.n);
    if (reachedGoal(x.n, classSize(sizes, x.s, x.k))) { x.avg += CLASS_GOAL.metres; c.g = (c.g || 0) + 1; }
    c.m += x.avg;
    c.d += 1;
    week.c[id] = (week.c[id] || 0) + x.avg;
  }
  // the class that won the day (per school) gets a day win
  const bySchool = new Map();
  for (const [id, x] of teams) {
    const avg = x.avg, best = bySchool.get(x.s);
    if (!best || avg > best.avg) bySchool.set(x.s, { id, avg });
  }
  for (const { id } of bySchool.values()) season.c[id].w += 1;
  // champions of the week (they change until its last game day): best class and climber per school
  const champs = season.ch[mon] = { last: date, days: week.n, c: {}, p: {} };
  const best = (from, to, info) => Object.entries(from).forEach(([id, m]) => { const x = info(id); if (!to[x.s] || m > to[x.s].m) to[x.s] = { ...x, m }; });
  best(week.c, champs.c, id => ({ s: season.c[id].s, k: season.c[id].k }));
  best(week.p, champs.p, id => ({ s: season.p[id].s, k: season.p[id].k, n: season.p[id].n }));
  return season;
}

// A player's current streak: alive if they climbed on the latest game day, or if the streak saver covers it.
export const currentStreak = (season, p) => p && keeps(season.days, p) ? p.r : 0;

export function rankSeasonPlayers(season) {
  const list = Object.entries(season?.p || {}).map(([id, p]) => ({ id, ...p }));
  list.sort((a, b) => b.m - a.m || b.e - a.e || a.n.localeCompare(b.n));
  list.forEach((p, i) => p.rank = i && p.m === list[i - 1].m && p.e === list[i - 1].e ? list[i - 1].rank : i + 1);
  return list;
}
export function rankSeasonClasses(season, school = null) {
  const list = Object.entries(season?.c || {}).map(([id, c]) => ({ id, ...c })).filter(c => !school || c.s === school);
  list.sort((a, b) => b.m - a.m || b.w - a.w);
  list.forEach((c, i) => c.rank = i + 1);
  return list;
}

// Season record from the server plus today's results (when the server copy doesn't have today yet).
export function withToday(season, date, players) {
  if (!season || !inSeason(season, date) || season.days.includes(date) || !players?.length) return season;
  return addDay(structuredClone(season), date, players, season.sizes);
}

export const badgeChip = (id, isNew = false) => {
  const b = badgeById[id];
  return b ? `<span class="sbadge${isNew ? " new" : ""}" title="${b.desc}"><i>${b.icon}</i>${b.name}</span>` : "";
};

// The season's dates (admin → Season) and its saved record. Never throws: no season shows nothing.
export async function loadSeason(api) {
  try {
    const meta = { ...DEFAULT_SEASON, ...(await api.getSeasonMeta() || {}) };
    const [saved, sizes] = await Promise.all([api.getSeason(meta.id), api.getSizes()]);
    if (!saved) return { ...emptySeason(meta), sizes };
    const { updatedAt, ...rest } = saved;
    return { ...emptySeason(meta), ...rest, ...meta, sizes };
  } catch (e) { console.error(e); return null; }
}
