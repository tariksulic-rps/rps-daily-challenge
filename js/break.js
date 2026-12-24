// Winter break: the first semester's final standings plus a teaser for the February update.
// The admin page adds up every revealed day and saves ONE record (settings/break), readable by everyone,
// so phones and TVs need a single read. Phones and the TV show it on days without a climb between `from` and `until`.
import { STAFF } from "./config.js";
import { niceDate, teamAverages, now } from "./common.js";

export const BREAK_DEFAULT = { enabled: true, from: "2026-12-24", until: "2027-02-01", title: "Semester 1" };

export const breakActive = (b, date) => !!b && b.enabled !== false && date >= b.from && date < b.until;
export const daysUntil = (b, date) => {
  const [y, m, d] = b.until.split("-").map(Number), [y2, m2, d2] = date.split("-").map(Number);
  return Math.max(0, Math.round((new Date(y, m - 1, d) - new Date(y2, m2 - 1, d2)) / 864e5));
};

// days: [{ date, subject, players }] where players come from rankPlayers()
export function buildBreak(meta, days) {
  const P = new Map(), C = new Map(), S = new Map();
  let climbs = 0;
  for (const { players } of days) {
    climbs += players.length;
    for (const p of players) {
      const k = `${p.school}~${p.cls}~${p.name}`;
      const x = P.get(k) || { n: p.name, k: p.cls, s: p.school, m: 0, d: 0, e: 0, b: 0 };
      x.m += p.metres; x.d++; x.b = Math.max(x.b, p.metres);
      x.e += (p.rows || []).filter(r => r.tier.id === "eagle").length;
      P.set(k, x);
      const s = S.get(p.school) || { s: p.school, sum: 0, n: 0, w: 0 };
      s.sum += p.metres; s.n++; S.set(p.school, s);
    }
    // classes: each day's class average is added to its season total; the best class of each school wins the day
    for (const sch of new Set(players.map(p => p.school))) {
      const avg = teamAverages(players.filter(p => p.school === sch), p => p.cls);
      const win = avg.find(t => t.key !== STAFF)?.key;
      avg.forEach(t => {
        const k = `${sch}~${t.key}`;
        const x = C.get(k) || { s: sch, k: t.key, m: 0, n: 0, d: 0, w: 0 };
        x.m += t.avg; x.n += t.n; x.d++;
        if (t.key === win) x.w++;
        C.set(k, x);
      });
    }
    const sa = teamAverages(players, p => p.school);
    if (sa.length > 1) S.get(sa[0].key).w++;
  }
  const players = [...P.values()].sort((a, b) => b.m - a.m || b.e - a.e || b.b - a.b);
  players.forEach((p, i) => p.r = i && p.m === players[i - 1].m && p.e === players[i - 1].e ? players[i - 1].r : i + 1);
  const classes = [...C.values()].sort((a, b) => b.m - a.m || b.w - a.w);
  const schools = [...S.values()].map(x => ({ s: x.s, avg: Math.round(x.sum / x.n), n: x.n, w: x.w })).sort((a, b) => b.avg - a.avg);
  return { ...meta, days: days.map(d => d.date), subjects: days.map(d => d.subject), climbs, players, classes, schools, updatedAt: now() };
}

// What's coming in February (shown on phones and the TV)
export const TEASER = [
  ["🏆", "Season leaderboard", "Your metres add up all semester. Every climb counts."],
  ["🏅", "13 badges to collect", "First Eagle, Clean sheet, Maglić, Unstoppable… can you get them all?"],
  ["🔥", "Real streaks", "Saved for you, with one streak saver every month."],
  ["🎯", "Class goal", "When 70% of a class climbs, the whole class gets +100 m."],
  ["👑", "Champions of the week", "Best class and best climber every week, with certificates."],
  ["💡", "Your questions", "Suggest questions and see your name on a student-made day."],
  ["🔔", "Reminders", "A buzz on your phone when the climb opens and when results are out."]
];

export const subjectsLine = b => (b.subjects || []).join(" · ");
export const rangeLine = b => b.days?.length ? `${niceDate(b.days[0]).split(" ").slice(1).join(" ")} – ${niceDate(b.days[b.days.length - 1]).split(" ").slice(1).join(" ")}` : "";
