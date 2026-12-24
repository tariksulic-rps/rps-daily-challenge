import { STAFF, PLAY_URL, teamsOf } from "./config.js";
import { now, dateStr, hhmm, at, esc, fmtM, mountainsSVG, niceDate, mergeCounts, rankPlayers, teamAverages } from "./common.js";
import { api } from "./backend.js";
import { confetti, sleep, calm } from "./fun.js";
import { breakActive, daysUntil, TEASER, rangeLine } from "./break.js";

const $tv = document.getElementById("tv");
const date = dateStr();
let settings, day, mode = "", rosterSize = {}, stopLocks = null, rotate = null, refresh = null;
// Each school's TV opens tv.html?school=<id> (the first school when missing).
let schools = [], school = null, TEAMS = [], introDone = false;

// Tell the school TV app (if we are inside it) whether there is anything to show.
function status(m) {
  mode = m;
  try { window.parent?.postMessage({ rpsSummit: m }, "*"); } catch {}
}
setInterval(() => status(mode), 30000);

function center(title, text, m = "none") {
  $tv.className = "center";
  $tv.innerHTML = `${mountainsSVG()}<div><h1>${esc(title)}</h1><p>${esc(text)}</p></div>`;
  status(m);
}

async function boot() {
  try {
    await api.init();
    [settings, day, schools] = await Promise.all([api.getSettings(), api.getDay(date), api.getSchools()]);
    const want = new URLSearchParams(location.search).get("school");
    school = schools.find(x => x.id === want) || schools[0];
    TEAMS = teamsOf(school);
  } catch (e) {
    console.error(e);
    center("RP Summit", "Can't reach the game right now.");
    return setTimeout(() => location.reload(), 120000);
  }
  if (!day) {
    let brk = null; try { brk = await api.getBreak(); } catch {}
    if (breakActive(brk, date)) return breakView(brk);
    return center("RP Summit", "No climb today. See you on the next school day!");
  }
  if (day.locked) { center("RP Summit", `Today's climb opens at ${settings.openTime}.`); return setTimeout(() => location.reload(), 60000); }
  try { await Promise.all(TEAMS.filter(t => t !== STAFF).map(async t => rosterSize[t] = (await api.getRoster(school.id, t)).length)); } catch {}
  schedule();
}

function schedule() {
  const t = now();
  if (t < day.revealAt) {
    playView();
    setTimeout(() => { stopLocks?.(); revealView(); }, day.revealAt - t + 3000);
  } else revealView();
}

// ---------------------------------------------------------------- morning
function qrSVG() {
  const q = window.qrcode(0, "M");
  q.addData(`${PLAY_URL}?s=${encodeURIComponent(school.id)}&d=${date}`);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function playView() {
  $tv.className = "play";
  $tv.innerHTML = `
    <section class="left">
      <div class="name">RP Summit${schools.length > 1 ? ` <span class="sch">${esc(school.short || school.name)}</span>` : ""}</div>
      <div class="lbl" style="color:var(--ink-2)">Today's subject</div>
      <div class="subject">${esc(day.subject)}</div>
      <div class="qr">${qrSVG()}</div>
      <div class="scan">Scan to climb</div>
      ${mountainsSVG()}
    </section>
    <section class="right">
      <div class="lbl">${niceDate(date)}</div>
      <div class="count"><span class="big" id="total">0</span><span>climbers so far</span></div>
      <div class="until">Answers close at ${esc(hhmm(day.revealAt))} · results at lunch</div>
      <div class="lbl">Which class is climbing most?</div>
      <div class="bars" id="bars"></div>
      <div class="latest" id="latest"></div>
      <div class="latest" id="others"></div>
    </section>`;
  status("play");
  stopLocks = api.watchLocks(date, locks => {
    if (!locks) return;
    const all = locks;
    locks = locks.filter(l => (l.school || "rpi") === school.id);
    document.getElementById("total").textContent = locks.length;
    if (schools.length > 1) document.getElementById("others").innerHTML = schools.filter(x => x.id !== school.id)
      .map(x => `<b>${all.filter(l => l.school === x.id).length}</b> climbing at ${esc(x.short || x.name)}`).join(" · ");
    const by = Object.fromEntries(TEAMS.map(t => [t, 0]));
    locks.forEach(l => { if (by[l.cls] !== undefined) by[l.cls]++; });
    const pct = t => t === STAFF ? null : rosterSize[t] ? by[t] / rosterSize[t] : 0;
    const best = Math.max(...TEAMS.filter(t => t !== STAFF).map(pct));
    document.getElementById("bars").innerHTML = TEAMS.map(t => {
      const p = pct(t), w = t === STAFF ? Math.min(100, by[t] * 10) : Math.round(p * 100);
      return `<div class="brow ${p && p === best ? "lead" : ""}"><span>${t}</span><span class="track"><span class="fill" style="display:block;width:${w}%"></span></span>
        <span class="n">${t === STAFF ? by[t] : w + "%"}</span></div>`;
    }).join("");
    const last = [...locks].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 4);
    document.getElementById("latest").innerHTML = last.length
      ? "Just started: " + last.map(l => `<b>${esc(l.name)}</b> ${esc(l.cls)}`).join(" · ") : "Be the first to climb today!";
  });
}

// ---------------------------------------------------------------- lunch
async function revealView() {
  let boards, key, counts, players = [];
  try {
    [boards, key] = await Promise.all([api.getBoards(date), api.getKey(date)]);
    counts = mergeCounts(boards);
    players = rankPlayers(boards, counts);
    if (!players.length && boards.legacy) players = rankPlayers(boards, counts, await api.listPlays(date)); // days before scoreboards
  } catch (e) { console.error(e); }
  if (!counts || !Object.keys(counts.n).length) {
    if (counts && now() > day.revealAt + 10 * 60000) return center("RP Summit", "Nobody climbed today.", "reveal");
    center("RP Summit", "Counting the answers…", "reveal"); return setTimeout(revealView, 15000);
  }
  const multi = schools.length > 1;
  const intro = !introDone && !calm;   // the big countdown reveal, once per page load
  const short = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
  const mine = players.filter(p => p.school === school.id);
  const avg = new Map(teamAverages(mine, p => p.cls).map(t => [t.key, t]));
  const classes = TEAMS.map(t => ({ t, n: avg.get(t)?.n || 0, avg: avg.get(t)?.avg || 0 })).sort((a, b) => b.avg - a.avg || b.n - a.n);
  const maxAvg = Math.max(1, ...classes.map(c => c.avg));
  const top = players.slice(0, 10);
  const bestHere = mine[0];

  const highlights = day.questions.map((q, qi) => {
    const c = Object.entries(counts.c?.[qi] || {}).filter(([, n]) => n > 0).map(([ci, n]) => ({ name: key?.answers?.[qi]?.[ci] || "?", n }));
    const total = counts.n?.[qi] || 0;
    c.sort((a, b) => b.n - a.n);
    const eagles = c.filter(x => x.n === 1).map(x => x.name);
    return { q: q.q, common: c[0], total, eagles: eagles.slice(0, 4), moreEagles: Math.max(0, eagles.length - 4), rarest: c.length > 1 ? c[c.length - 1] : null };
  });

  const ranking = `<div class="col"><h2>${multi ? esc(short(school.id)) + " · classes" : "Class ranking"}</h2>${classes.map((c, i) => `
    <div class="rank brow ${intro ? "pending" : ""}"><span class="pos">${i + 1}</span><span>${esc(c.t)}</span><span class="track"><span class="fill" data-w="${Math.round(c.avg / maxAvg * 100)}" style="display:block;width:${intro ? 0 : Math.round(c.avg / maxAvg * 100)}%"></span></span><span class="m">${c.n ? fmtM(c.avg) : "–"}</span></div>`).join("")}
    <div class="lbl">Average height of each class's climbers</div></div>`;
  const topList = `<div class="col fade"><h2>Top climbers${multi ? " · all schools" : ""}</h2>${top.length ? top.map(p => `
    <div class="top ${p.school === school.id ? "" : "other"}"><span class="pos">${p.rank}</span><span class="who">${esc(p.name)}</span><span class="cl">${multi ? esc(short(p.school)) + " " : ""}${esc(p.cls)}</span><span class="m">${fmtM(p.metres)}</span></div>`).join("") : "<p>No climbers today.</p>"}
    ${multi && bestHere && bestHere.rank > 10 ? `<div class="lbl">Best at ${esc(short(school.id))}: <b style="color:#fff">${esc(bestHere.name)}</b> ${esc(bestHere.cls)} · #${bestHere.rank} · ${fmtM(bestHere.metres)}</div>` : ""}</div>`;
  const sch = teamAverages(players, p => p.school);
  const maxS = Math.max(1, ...sch.map(x => x.avg));
  const schoolsPanel = `<div class="col fade"><h2>School vs school</h2>${sch.map((x, i) => `
    <div class="rank brow school-row ${x.key === school.id ? "here" : ""}"><span class="pos">${i + 1}</span><span class="sn">${esc(short(x.key))}</span><span class="track"><span class="fill" style="display:block;width:${Math.round(x.avg / maxS * 100)}%"></span></span><span class="m">${fmtM(x.avg)}</span></div>
    <div class="lbl" style="margin:-.4vmin 0 .8vmin 2.4em">${x.n} climbers</div>`).join("")}
    <div class="lbl">Average height of each school's climbers</div></div>`;
  const rare = `<div class="col fade"><h2>Rarest answers</h2>${highlights.map(h => `
    <div class="qh"><span class="qq">${esc(h.q)}</span>
      ${h.common ? `<div class="line"><span class="tag">Most common</span><b>${esc(h.common.name)}</b><span class="lbl">${Math.round(h.common.n / Math.max(1, h.total) * 100)}%</span></div>` : ""}
      <div class="line">${h.eagles.length ? `<span class="tag e">Eagle</span>${h.eagles.map(e => `<b>${esc(e)}</b>`).join(" · ")}${h.moreEagles ? ` <span class="lbl">+${h.moreEagles} more</span>` : ""}`
        : h.rarest ? `<span class="tag">Rarest</span><b>${esc(h.rarest.name)}</b>` : `<span class="lbl">No answers</span>`}</div></div>`).join("")}</div>`;

  $tv.className = "reveal";
  $tv.innerHTML = `<header><h1>Today's summit · <span>${esc(day.subject)}</span></h1><span class="lbl">${multi ? `${mine.length} climbers here · ${players.length} in all schools` : `${players.length} climbers`} · ${niceDate(date)}</span></header>
    <div class="cols">${ranking}<div id="swap" style="display:contents"></div></div>`;
  status("reveal");
  const panels = multi && sch.length > 1 ? [topList, schoolsPanel, rare] : [topList, rare];
  let i = 0;
  const swap = () => { const el = document.getElementById("swap"); if (el) el.innerHTML = panels[i++ % panels.length]; };
  clearInterval(rotate);
  if (intro) {
    introDone = true;
    // Bars appear from last place to first, then a pause, then the winner with confetti.
    const swapEl = document.getElementById("swap");
    swapEl.innerHTML = `<div class="col drum"><div class="drumtxt" id="drum">The results are in…</div></div>`;
    const rows = [...document.querySelectorAll(".cols > .col:first-child .rank")];
    await sleep(1500);
    for (let k = rows.length - 1; k >= 1; k--) {
      rows[k].classList.remove("pending");
      const f = rows[k].querySelector(".fill"); f.style.width = f.dataset.w + "%";
      await sleep(rows[k].querySelector(".m").textContent === "–" ? 250 : 650);
    }
    const drum = document.getElementById("drum");
    if (drum) { drum.textContent = `And the summit goes to…`; drum.classList.add("beat"); }
    await sleep(2600);
    const win = rows[0];
    if (win) { win.classList.remove("pending"); win.classList.add("winner"); const f = win.querySelector(".fill"); f.style.width = f.dataset.w + "%"; }
    if (drum && win) { drum.classList.remove("beat"); drum.innerHTML = `<span class="wname">${esc(win.children[1].textContent)}</span><span>${esc(win.querySelector(".m").textContent)}</span>`; }
    confetti(6000, 260);
    await sleep(6000);
  }
  swap();
  rotate = setInterval(swap, 12000);
  // Scoreboards are a handful of records, so refreshing is cheap: every 3 minutes until the end of the day.
  clearTimeout(refresh);
  if (boards?.shards?.some(x => x.b)) refresh = setTimeout(revealView, 3 * 60000);
}

// ---------------------------------------------------------------- winter break
// The semester's final standings and the February teaser, shown as a normal slide ("play") on days without a climb.
function breakView(b) {
  const multi = schools.length > 1;
  const short = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
  const cls = b.classes.filter(c => c.s === school.id).slice(0, 13);
  const maxC = Math.max(1, ...cls.map(c => c.m));
  const back = niceDate(b.until).replace(/^\w+ /, "");
  const left = daysUntil(b, date);
  const ranking = `<div class="col"><h2>${multi ? esc(short(school.id)) + " · classes" : "Class ranking"}</h2>${cls.map((c, i) => `
    <div class="rank brow"><span class="pos">${i + 1}</span><span>${esc(c.k)}</span><span class="track"><span class="fill" style="display:block;width:${Math.round(c.m / maxC * 100)}%"></span></span><span class="m">${fmtM(c.m)}</span></div>`).join("")}
    <div class="lbl">Each day's class average height, added up${cls.some(c => c.w) ? " · " + cls.filter(c => c.w).map(c => `${esc(c.k)} won ${c.w} day${c.w > 1 ? "s" : ""}`).slice(0, 3).join(", ") : ""}</div></div>`;
  const topList = `<div class="col fade"><h2>Top climbers${multi ? " · all schools" : ""}</h2>${b.players.slice(0, 10).map(p => `
    <div class="top ${p.s === school.id ? "" : "other"}"><span class="pos">${p.r}</span><span class="who">${esc(p.n)}</span><span class="cl">${multi ? esc(short(p.s)) + " " : ""}${esc(p.k)} · ${p.d}×</span><span class="m">${fmtM(p.m)}</span></div>`).join("")}
    <div class="lbl">Metres of every climb added up · ${b.players.length} climbers</div></div>`;
  const maxS = Math.max(1, ...b.schools.map(x => x.avg));
  const schoolsPanel = `<div class="col fade"><h2>School vs school</h2>${b.schools.map((x, i) => `
    <div class="rank brow school-row ${x.s === school.id ? "here" : ""}"><span class="pos">${i + 1}</span><span class="sn">${esc(short(x.s))}</span><span class="track"><span class="fill" style="display:block;width:${Math.round(x.avg / maxS * 100)}%"></span></span><span class="m">${fmtM(x.avg)}</span></div>
    <div class="lbl" style="margin:-.4vmin 0 .8vmin 2.4em">${x.n} climbs${x.w ? ` · won ${x.w} day${x.w > 1 ? "s" : ""}` : ""}</div>`).join("")}
    <div class="lbl">Average height of all climbs</div></div>`;
  const teaser = `<div class="col fade"><h2>Coming ${esc(back)}: a big update</h2>${TEASER.slice(0, 6).map(([i, t, d]) => `
    <div class="qh"><div class="line"><b>${i} ${esc(t)}</b></div><span class="qq">${esc(d)}</span></div>`).join("")}</div>`;
  $tv.className = "reveal";
  $tv.innerHTML = `<header><h1>${esc(b.title || "Semester")} final standings · <span>back ${esc(back)}</span></h1><span class="lbl">${b.days.length} game days · ${b.climbs.toLocaleString("en-US")} climbs · ${esc(rangeLine(b))}${left ? ` · ${left} days to go` : ""}</span></header>
    <div class="cols">${ranking}<div id="swap" style="display:contents"></div></div>`;
  status("play");
  const panels = multi && b.schools.length > 1 ? [topList, teaser, schoolsPanel, teaser] : [topList, teaser];
  let i = 0;
  const swap = () => { const el = document.getElementById("swap"); if (el) el.innerHTML = panels[i++ % panels.length]; };
  swap(); clearInterval(rotate); rotate = setInterval(swap, 12000);
  setTimeout(() => location.reload(), 60 * 60000);   // pick up changes once an hour
}

// a fresh start every night
setInterval(() => { if (dateStr() !== date) location.reload(); }, 60000);
boot();
