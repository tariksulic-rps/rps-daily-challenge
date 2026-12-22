import { CLASS_GOAL, STAFF, PLAY_URL, teamsOf } from "./config.js";
import { now, dateStr, hhmm, at, esc, fmtM, mountainsSVG, niceDate, mergeCounts, rankPlayers, teamAverages, withGoal, goalNeeds, reachedGoal } from "./common.js";
import { api, cleanCode } from "./backend.js";
import { confetti, sleep, calm } from "./fun.js";
import { loadSeason, withToday, inSeason, rankSeasonPlayers, rankSeasonClasses, mondayOf } from "./season.js";

const $tv = document.getElementById("tv");
const date = dateStr();
let settings, day, mode = "", rosterSize = {}, stopLocks = null, rotate = null, refresh = null;
// Each school's TV opens tv.html?school=<id> (the first school when missing).
let schools = [], school = null, TEAMS = [], introDone = false, joinCode = "", sizes = {};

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
    if (!(await enter())) return;
    sizes = await api.getSizes().catch(() => ({}));
  } catch (e) {
    console.error(e);
    center("RP Summit", "Can't reach the game right now.");
    return setTimeout(() => location.reload(), 120000);
  }
  if (!day) return center("RP Summit", "No climb today. See you on the next school day!");
  if (day.locked) { center("RP Summit", `Today's climb opens at ${settings.openTime}.`); return setTimeout(() => location.reload(), 60000); }
  try { await Promise.all(TEAMS.filter(t => t !== STAFF).map(async t => rosterSize[t] = (await api.getRoster(school.id, t)).length)); } catch {}
  schedule();
}

// The TV shows names and puts the school code in the QR code, so it needs the code once: in its address (&code=) or typed here.
async function enter() {
  const given = cleanCode(new URLSearchParams(location.search).get("code"));
  joinCode = await api.membership().catch(() => "") || "";
  if (given && given !== joinCode && await api.join(given)) joinCode = given;
  if (joinCode) return true;
  $tv.className = "center";
  $tv.innerHTML = `${mountainsSVG()}<div><h1>School code</h1><p>Type the school code from the admin page (Names and school code).</p>
    <p><input id="sc" maxlength="8" autocomplete="off" spellcheck="false" style="font:inherit;padding:.3em .5em;width:9em;text-align:center"> <button id="ok" style="font:inherit;padding:.3em .8em">OK</button></p><p id="msg"></p></div>`;
  status("none");
  document.getElementById("ok").onclick = async () => (await api.join(document.getElementById("sc").value)) ? location.reload() : document.getElementById("msg").textContent = "That code isn't right.";
  return false;
}

function schedule() {
  const t = now();
  if (t < day.revealAt) {
    playView();
    setTimeout(() => { stopLocks?.(); revealView(); }, day.revealAt - t + 3000);
  } else revealView();
}

// "Student-made day" when every question has a "Question by", otherwise the names of the students who wrote some
function credits() {
  const by = [...new Set(day.questions.map(q => q.by).filter(Boolean))];
  if (!by.length) return "";
  return (by.length && day.questions.every(q => q.by) ? "Student-made day · questions by " : "Questions by ") + by.join(", ");
}

// ---------------------------------------------------------------- morning
function qrSVG() {
  const q = window.qrcode(0, "M");
  q.addData(`${PLAY_URL}?s=${encodeURIComponent(school.id)}${joinCode && joinCode !== "open" ? `&c=${encodeURIComponent(joinCode)}` : ""}`);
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
      ${credits() ? `<div class="madeby">${esc(credits())}</div>` : ""}
      <div class="qr">${qrSVG()}</div>
      <div class="scan">Scan to climb${joinCode && joinCode !== "open" ? ` <small>School code: <b>${esc(joinCode)}</b></small>` : ""}</div>
      ${mountainsSVG()}
    </section>
    <section class="right">
      <div class="lbl">${niceDate(date)}</div>
      <div class="count"><span class="big" id="total">0</span><span>climbers so far</span><span class="until">Answers close at ${esc(hhmm(day.revealAt))}</span></div>
      <div class="nudge" id="nudge"></div>
      <div class="lbl">Which class is climbing most? <span class="goalnote">Goal ${CLASS_GOAL.share * 100}%: +${CLASS_GOAL.metres} m for the whole class</span></div>
      <div class="bars" id="bars"></div>
      <div class="latest" id="latest"></div>
      <div class="latest" id="others"></div>
    </section>`;
  status("play");
  let lines = [], li = 0;
  const turn = () => { const el = document.getElementById("nudge"); if (el && lines.length) el.innerHTML = `<span class="fade">${lines[li++ % lines.length]}</span>`; };
  clearInterval(rotate); rotate = setInterval(turn, 9000);
  const stop = api.watchLocks(date, locks => {
    if (!locks) return;
    const all = locks;
    locks = locks.filter(l => (l.school || "rpi") === school.id);
    document.getElementById("total").textContent = locks.length;
    if (schools.length > 1) document.getElementById("others").innerHTML = schools.filter(x => x.id !== school.id)
      .map(x => `<b>${all.filter(l => l.school === x.id).length}</b> climbing at ${esc(x.short || x.name)}`).join(" · ");
    const by = Object.fromEntries(TEAMS.map(t => [t, 0]));
    locks.forEach(l => { if (by[l.cls] !== undefined) by[l.cls]++; });
    const pct = t => t === STAFF ? null : rosterSize[t] ? by[t] / rosterSize[t] : 0;
    const first = !lines.length;
    lines = nudges(by); if (first) turn();
    const best = Math.max(...TEAMS.filter(t => t !== STAFF).map(pct));
    document.getElementById("bars").innerHTML = TEAMS.map(t => {
      const p = pct(t), w = t === STAFF ? Math.min(100, by[t] * 10) : Math.round(p * 100);
      return `<div class="brow ${p && p === best ? "lead" : ""} ${t !== STAFF && reachedGoal(by[t], rosterSize[t]) ? "goal" : ""}"><span>${t}</span><span class="track"><span class="fill" style="display:block;width:${w}%"></span>${t === STAFF ? "" : `<u style="left:${CLASS_GOAL.share * 100}%"></u>`}</span>
        <span class="n">${t === STAFF ? by[t] : w + "%"}</span></div>`;
    }).join("");
    const last = [...locks].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 3);
    document.getElementById("latest").innerHTML = last.length
      ? "Just started: " + last.map(l => `<b>${esc(l.name)}</b> ${esc(l.cls)}`).join(" · ") : "Be the first to climb today!";
  });
  stopLocks = () => { stop?.(); clearInterval(rotate); };
}

// "3B needs 2 more climbers to pass 3A": the closest races right now, by share of the class
function nudges(by) {
  const list = TEAMS.filter(t => t !== STAFF && rosterSize[t]).map(t => ({ t, n: by[t], size: rosterSize[t], p: by[t] / rosterSize[t] })).sort((a, b) => b.p - a.p);
  const people = k => `${k} more ${k === 1 ? "climber" : "climbers"}`, out = [];
  if (!list.some(c => c.n)) return ["Which class goes first today?"];
  const races = [], goals = [];
  list.forEach((c, i) => {
    const up = list.slice(0, i).reverse().find(x => x.p > c.p);
    if (up) { const k = Math.floor(up.p * c.size + 1e-9) + 1 - c.n; if (k <= 4 && c.n + k <= c.size) races.push({ k, i, s: `<b>${esc(c.t)}</b> needs ${people(k)} to pass <b>${esc(up.t)}</b>` }); }
    const need = goalNeeds(c.n, c.size);
    if (!need) goals.push({ k: 0, s: `<b>${esc(c.t)}</b> reached the class goal: +${CLASS_GOAL.metres} m!` });
    else if (need <= 5 && c.n) goals.push({ k: need, s: `<b>${esc(c.t)}</b>: ${people(need)} for the +${CLASS_GOAL.metres} m class bonus` });
  });
  races.sort((a, b) => a.k - b.k || a.i - b.i); goals.sort((a, b) => a.k - b.k);
  for (let i = 0; i < 4; i++) { if (races[i]) out.push(races[i].s); if (goals[i]) out.push(goals[i].s); }
  return out.length ? out : [`<b>${esc(list[0].t)}</b> is in the lead. Who can catch them?`];
}

// Is this the last game day of the week? (A later day that exists can't be read yet, but it isn't empty.)
let lastOfWeek = null;
async function isLastOfWeek() {
  if (lastOfWeek !== null) return lastOfWeek;
  const d = new Date(date + "T12:00:00");
  for (;;) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 6 || d.getDay() === 0 || d.getDay() === 1) return lastOfWeek = true;
    if (await api.getDay(dateStr(d.getTime()))) return lastOfWeek = false;
  }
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
  const avg = new Map(withGoal(teamAverages(mine, p => p.cls), school.id, sizes).map(t => [t.key, t]));
  const classes = TEAMS.map(t => ({ t, n: avg.get(t)?.n || 0, avg: avg.get(t)?.avg || 0, goal: avg.get(t)?.goal })).sort((a, b) => b.avg - a.avg || b.n - a.n);
  const maxAvg = Math.max(1, ...classes.map(c => c.avg));
  const top = players.slice(0, 10);
  const bestHere = mine[0];

  const highlights = day.questions.map((q, qi) => {
    const c = Object.entries(counts.c?.[qi] || {}).filter(([, n]) => n > 0).map(([ci, n]) => ({ name: key?.answers?.[qi]?.[ci] || "?", n }));
    const total = counts.n?.[qi] || 0;
    c.sort((a, b) => b.n - a.n);
    const eagles = c.filter(x => x.n === 1).map(x => x.name);
    return { q: q.q, by: q.by || "", common: c[0], total, eagles: eagles.slice(0, 4), moreEagles: Math.max(0, eagles.length - 4), rarest: c.length > 1 ? c[c.length - 1] : null };
  });

  const ranking = `<div class="col"><h2>${multi ? esc(short(school.id)) + " · classes" : "Class ranking"}</h2>${classes.map((c, i) => `
    <div class="rank brow ${intro ? "pending" : ""}"><span class="pos">${i + 1}</span><span>${esc(c.t)}${c.goal ? `<i class="gm">★</i>` : ""}</span><span class="track"><span class="fill" data-w="${Math.round(c.avg / maxAvg * 100)}" style="display:block;width:${intro ? 0 : Math.round(c.avg / maxAvg * 100)}%"></span></span><span class="m">${c.n ? fmtM(c.avg) : "–"}</span></div>`).join("")}
    <div class="lbl">Average height of each class's climbers${classes.some(c => c.goal) ? ` · ★ class goal reached, +${CLASS_GOAL.metres} m` : ""}</div></div>`;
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
    <div class="qh"><span class="qq">${esc(h.q)}${h.by ? ` <span class="by">· by ${esc(h.by)}</span>` : ""}</span>
      ${h.common ? `<div class="line"><span class="tag">Most common</span><b>${esc(h.common.name)}</b><span class="lbl">${Math.round(h.common.n / Math.max(1, h.total) * 100)}%</span></div>` : ""}
      <div class="line">${h.eagles.length ? `<span class="tag e">Eagle</span>${h.eagles.map(e => `<b>${esc(e)}</b>`).join(" · ")}${h.moreEagles ? ` <span class="lbl">+${h.moreEagles} more</span>` : ""}`
        : h.rarest ? `<span class="tag">Rarest</span><b>${esc(h.rarest.name)}</b>` : `<span class="lbl">No answers</span>`}</div></div>`).join("")}</div>`;

  let seasonPanel = "", weekPanel = "";
  try {
    const season = withToday(await loadSeason(api), date, players);
    if (season && inSeason(season, date) && season.days.length) {
      const sp = rankSeasonPlayers(season).slice(0, 7), sc = rankSeasonClasses(season, school.id).slice(0, 4);
      seasonPanel = `<div class="col fade"><h2>${esc(season.name)} · season so far</h2>
        ${sp.map(p => `<div class="top ${p.s === school.id ? "" : "other"}"><span class="pos">${p.rank}</span><span class="who">${esc(p.n)}</span><span class="cl">${multi ? esc(short(p.s)) + " " : ""}${esc(p.k)}</span><span class="m">${fmtM(p.m)}</span></div>`).join("")}
        <div class="lbl" style="margin-top:1.2vmin">Classes${multi ? " at " + esc(short(school.id)) : ""}: ${sc.map(c => `<b style="color:#fff">${c.rank}. ${esc(c.k)}</b> ${fmtM(c.m)}`).join(" · ")}</div>
        <div class="lbl">After ${season.days.length} day${season.days.length > 1 ? "s" : ""} · every climb adds up</div></div>`;
      const ch = season.ch?.[mondayOf(date)], c = ch?.c[school.id], p = ch?.p[school.id];
      if (c && p && ch.last === date && await isLastOfWeek()) weekPanel = `<div class="col fade week"><h2>Champions of the week</h2>
        <div class="champ"><span class="lbl">Class of the week</span><span class="wname">${esc(c.k)}</span><span class="m">${fmtM(c.m)}</span></div>
        <div class="champ"><span class="lbl">Climber of the week</span><span class="wname who">${esc(p.n)}</span><span class="m">${esc(p.k)} · ${fmtM(p.m)}</span></div>
        <div class="lbl">Heights of the whole week added up · a new race starts next week</div></div>`;
    }
  } catch (e) { console.error(e); }

  const factPanel = key?.fact ? `<div class="col fade factp"><h2>Did you know?</h2><p>${esc(key.fact)}</p></div>` : "";

  $tv.className = "reveal";
  $tv.innerHTML = `<header><h1>Today's summit · <span>${esc(day.subject)}</span>${credits() && day.questions.every(q => q.by) ? ` <small class="madeby">student-made</small>` : ""}</h1><span class="lbl">${multi ? `${mine.length} climbers here · ${players.length} in all schools` : `${players.length} climbers`} · ${niceDate(date)}</span></header>
    <div class="cols">${ranking}<div id="swap" style="display:contents"></div></div>`;
  status("reveal");
  const panels = [...(weekPanel ? [weekPanel] : []), topList, ...(multi && sch.length > 1 ? [schoolsPanel] : []), ...(seasonPanel ? [seasonPanel] : []), rare, ...(factPanel ? [factPanel] : [])];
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
    if (drum && win) { drum.classList.remove("beat"); drum.innerHTML = `<span class="wname">${esc(win.children[1].firstChild.textContent)}</span><span>${esc(win.querySelector(".m").textContent)}</span>`; }
    confetti(6000, 260);
    await sleep(6000);
  }
  swap();
  rotate = setInterval(swap, 12000);
  // Scoreboards are a handful of records, so refreshing is cheap: every 3 minutes until the end of the day.
  clearTimeout(refresh);
  if (boards?.shards?.some(x => x.b)) refresh = setTimeout(revealView, 3 * 60000);
}

// a fresh start every night
setInterval(() => { if (dateStr() !== date) location.reload(); }, 60000);
boot();
