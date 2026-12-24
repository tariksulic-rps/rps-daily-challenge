import { STAFF, SECONDS_PER_QUESTION, QUESTIONS_PER_DAY, TIERS, TOP_METRES } from "./config.js";
import { now, dateStr, at, hhmm, norm, niceDate, metres, countdown, esc, matchAnswer, matchAnswerInfo, scorePlay, landmark, fmtM, mountainsSVG, tierIcon, mergeCounts, rankPlayers } from "./common.js";
import { api, boardKey } from "./backend.js";
import { breakActive, daysUntil, TEASER, rangeLine } from "./break.js";
import { tween, trailPos, confetti, buzz, calm, markPlayed, streak, myStats, recordResult, shareCard, sharePicture } from "./fun.js";

const $screen = document.getElementById("screen");
const $hero = document.getElementById("hero");
const brand = $hero.innerHTML;
const date = dateStr();
const LS = `rps-play-${date}${new URLSearchParams(location.search).get("dev") || ""}`; // dev: test players in one browser
let settings, day, me = null, timers = [], brk = null;

const loadLocal = () => { try { return JSON.parse(localStorage.getItem(LS)); } catch { return null; } };
const saveLocal = s => { try { localStorage.setItem(LS, JSON.stringify(s)); } catch {} };
const clearTimers = () => { timers.forEach(t => { clearInterval(t); clearTimeout(t); cancelAnimationFrame(t); }); timers = []; };

function hero(climb = null, small = false) {
  $hero.className = "hero" + (small ? " small" : "");
  $hero.innerHTML = mountainsSVG(climb, "", small ? "xMidYMax slice" : "xMaxYMax slice") + brand;
}
function show(html, opts = {}) {
  clearTimers();
  hero(opts.climb ?? null, opts.small);
  document.body.dataset.screen = opts.small ? "busy" : "calm";   // the install card only shows on calm screens
  $screen.innerHTML = html;
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- start
async function boot() {
  try {
    me = await api.init();
    [settings, day, schools, brk] = await Promise.all([api.getSettings(), api.getDay(date), api.getSchools(), api.getBreak().catch(() => null)]);
    if (!breakActive(brk, date)) brk = null;
  } catch (e) {
    console.error(e);
    return show(`<h1>Can't reach the mountain</h1><p class="muted">Check your internet connection and try again.</p>
      <button class="btn" onclick="location.reload()">Try again</button>`);
  }
  await forgetIfReset();
  route();
}

// "Let play again" on the admin page deletes a climb at school. This phone keeps its own copy, so check and forget it too.
async function forgetIfReset() {
  const local = loadLocal();
  if (!local?.id || !day || day.locked || now() >= day.revealAt) return false;
  try { if (!(await api.wasReset(local.id))) return false; } catch { return false; }   // no internet: keep it
  try { localStorage.removeItem(LS); localStorage.removeItem(`rps-revealed-${date}`); } catch {}
  return true;
}
document.addEventListener("visibilitychange", async () => {
  if (!document.hidden && loadLocal()?.done && await forgetIfReset()) location.reload();
});

function route() {
  const t = now();
  const local = loadLocal();
  if (!day && brk) return breakView();
  if (!day) return show(`<span class="chip">No climb today</span><h1>The trail is closed</h1>
    <p class="muted">There is a new climb every school day. See you tomorrow!</p>`);
  if (day.locked || t < day.openAt) {
    // open by itself at the start time (a few seconds late, so not every phone asks at once)
    const opens = (day.openAt || at(date, settings.openTime)) + 3000 + Math.random() * 12000;
    if (t < opens) setTimeout(() => timers.push(setInterval(() => { if (now() >= opens) location.reload(); }, 2000)));
    return show(`<span class="chip">Opens at ${esc(settings.openTime)}</span><h1>Not open yet</h1>
    <p class="muted">Today's climb opens at ${esc(settings.openTime)}. This page opens by itself then.</p>`);
  }

  if (local?.id) {
    if (!local.done && t < day.revealAt + 120000) return resume(local);
    if (t >= day.revealAt) {
      let seen = false; try { seen = localStorage.getItem(`rps-revealed-${date}`) === "1"; } catch {}
      return seen || !local.done ? results(local) : resultsOut(local);
    }
    return waiting(local);
  }
  if (t >= day.revealAt && brk) return breakView();
  if (t >= day.revealAt) return show(`<span class="chip coral">Results are on the TV</span><h1>Today's climb is closed</h1>
    <p class="muted">Answers were open until ${esc(hhmm(day.revealAt))}. Come back tomorrow for a new subject.</p>`);
  home();
}

function streakLine() {
  const st = streak(date), my = myStats();
  if (!st && !my.best) return "";
  return `<p class="streak">${st ? `<b>🔥 ${st} school day${st > 1 ? "s" : ""} in a row</b> – keep it going today!` : "Your streak starts again today!"}${my.best ? `<br>Your best climb: ${fmtM(my.best)}` : ""}</p>`;
}

function home() {
  show(`<span class="chip">Today · ${esc(day.subject)}</span>
    <h1>How rare is your answer?</h1>
    <ul class="rules">
      <li><b>${QUESTIONS_PER_DAY}</b><span>questions about <strong>${esc(day.subject)}</strong>, each with many right answers</span></li>
      <li><b>${SECONDS_PER_QUESTION}s</b><span>to type each answer</span></li>
      <li><b>↑</b><span>The fewer people who think of your answer, the higher you climb</span></li>
    </ul>
    ${streakLine()}
    <button class="btn" id="go">Start climbing</button>
    <p class="muted">One climb per person and per phone. Results on the TV at ${esc(hhmm(day.revealAt))}.</p>`);
  document.getElementById("go").onclick = chooseStart;
}

// ---------------------------------------------------------------- who are you
// The school comes from the TV's QR code (?s=rpi); otherwise the student picks it (and it's remembered).
let schools = [], school = null;
const SCHOOL_LS = "rps-school";
function chooseStart() {
  const wanted = new URLSearchParams(location.search).get("s") || (() => { try { return localStorage.getItem(SCHOOL_LS); } catch { return null; } })();
  school = schools.find(x => x.id === wanted) || (schools.length === 1 ? schools[0] : null);
  if (school) try { localStorage.setItem(SCHOOL_LS, school.id); } catch {}   // so the app remembers it too
  school ? pickClass() : pickSchool();
}
function pickSchool() {
  show(`<h2>Your school</h2>
    <div class="grid-classes">${schools.map(x => `<button class="staff school" data-s="${esc(x.id)}">${esc(x.name)}</button>`).join("")}</div>
    <button class="link" id="back">Back</button>`, { small: true });
  $screen.querySelectorAll("[data-s]").forEach(b => b.onclick = () => {
    school = schools.find(x => x.id === b.dataset.s);
    try { localStorage.setItem(SCHOOL_LS, school.id); } catch {}
    pickClass();
  });
  document.getElementById("back").onclick = home;
}
function pickClass() {
  show(`<h2>Your class</h2><p class="muted">${esc(school.name)}${schools.length > 1 ? ` · <button class="link inline" id="chs">change school</button>` : ""}</p>
    <div class="grid-classes">${school.classes.map(c => `<button data-c="${esc(c)}">${esc(c)}</button>`).join("")}
      <button class="staff" data-c="${STAFF}">Staff</button></div>
    <button class="link" id="back">Back</button>`, { small: true });
  $screen.querySelectorAll("[data-c]").forEach(b => b.onclick = () => b.dataset.c === STAFF ? staffName() : pickName(b.dataset.c));
  document.getElementById("back").onclick = home;
  const chs = document.getElementById("chs"); if (chs) chs.onclick = pickSchool;
}

async function pickName(cls) {
  show(`<h2>${esc(cls)} · find your name</h2><p class="muted">Loading…</p>`, { small: true });
  let names = [], taken = new Set();
  try {
    const [r, locks] = await Promise.all([api.getRoster(school.id, cls), api.listLocks(date, school.id, cls)]);
    names = r; locks.forEach(l => taken.add(l.name));
  } catch (e) { console.error(e); }
  if (!names.length) {
    show(`<h2>${esc(cls)}</h2><p class="notice">This class list hasn't been added yet. Ask your ICT teacher.</p>
      <button class="link" id="back">Back</button>`, { small: true });
    document.getElementById("back").onclick = pickClass;
    return;
  }
  show(`<h2>${esc(cls)} · find your name</h2>
    <ul class="names">${names.map((n, i) => `<li><button data-i="${i}" ${taken.has(n) ? "disabled" : ""}><span>${esc(n)}</span>${taken.has(n) ? "<small>already climbed</small>" : ""}</button></li>`).join("")}</ul>
    <button class="link" id="back">Back</button>`, { small: true });
  $screen.querySelectorAll("[data-i]").forEach(b => b.onclick = () => confirmWho(cls, names[b.dataset.i]));
  document.getElementById("back").onclick = pickClass;
}

function staffName() {
  show(`<h2>Staff · your name</h2>
    <input class="field" id="nm" autocomplete="name" placeholder="First name and surname" maxlength="40">
    <button class="btn" id="ok" disabled>Next</button>
    <button class="link" id="back">Back</button>`, { small: true });
  const nm = document.getElementById("nm"), ok = document.getElementById("ok");
  nm.oninput = () => ok.disabled = nm.value.trim().length < 3;
  ok.onclick = () => confirmWho(STAFF, nm.value.trim().replace(/\s+/g, " "));
  document.getElementById("back").onclick = pickClass;
  nm.focus();
}

function confirmWho(cls, name) {
  show(`<span class="chip">${esc(school.short || school.name)} · ${esc(cls)}</span><h1>${esc(name)}</h1>
    <p class="notice">Is this you? You can climb only once today, and this phone can't be used again today.</p>
    <button class="btn" id="yes">Yes, start the timer</button>
    <button class="btn ghost" id="no">No, go back</button>`, { small: true });
  document.getElementById("no").onclick = cls === STAFF ? staffName : () => pickName(cls);
  document.getElementById("yes").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Starting…";
    try {
      const id = await api.startPlay(date, school.id, cls, name);
      const s = { id, date, school: school.id, cls, name, answers: [], done: false, qi: 0 };
      markPlayed(date);
      saveLocal(s);
      question(s);
    } catch (err) {
      console.error(err);
      const msg = err.code === "taken" ? `<strong>${esc(name)}</strong> has already climbed today.`
        : err.code === "device" ? "This phone has already been used for today's climb, or the climb is closed."
        : "Something went wrong. Check your internet and try again.";
      show(`<h2>Can't start</h2><p class="notice">${msg}</p><button class="btn ghost" id="b">Back</button>`, { small: true });
      document.getElementById("b").onclick = () => location.reload();
    }
  };
}

// ---------------------------------------------------------------- questions
function resume(s) {
  // Reloading in the middle of a question counts as running out of time on it.
  if (s.inQ === s.qi && !s.answers[s.qi]) return submit(s, "", SECONDS_PER_QUESTION, -1);
  question(s);
}

function question(s) {
  const qi = s.qi, q = day.questions[qi];
  s.inQ = qi; saveLocal(s);
  show(`<div class="qtop"><div class="steps">${Array.from({ length: QUESTIONS_PER_DAY }, (_, i) => `<i class="${i < qi ? "done" : i === qi ? "now" : ""}"></i>`).join("")}</div>
      <div class="timer" id="tm">${SECONDS_PER_QUESTION}</div></div>
    <div class="bar"><i id="bar"></i></div>
    <div class="muted">Question ${qi + 1} of ${QUESTIONS_PER_DAY} · ${esc(day.subject)}</div>
    <div class="qtext">${esc(q.q)}</div>
    <input class="field" id="ans" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" placeholder="Type a rare answer" maxlength="60">
    <div class="tryagain" id="msg" hidden></div>
    <button class="btn" id="send">Lock in answer</button>`, { small: true, climb: qi / QUESTIONS_PER_DAY });
  const start = performance.now(), total = SECONDS_PER_QUESTION * 1000;
  const $tm = document.getElementById("tm"), $bar = document.getElementById("bar"), $ans = document.getElementById("ans");
  const $msg = document.getElementById("msg"), $send = document.getElementById("send");
  const tries = [];
  let done = false, busy = false;
  const secs = () => Math.round((performance.now() - start) / 100) / 10;
  const finish = (text, ci, close = false) => { if (done) return; done = true; submit(s, text, secs(), ci, tries, close); };
  // Wrong answers can be changed until the timer runs out; only a valid answer (or time up) locks in.
  const attempt = async () => {
    if (done || busy) return;
    const text = $ans.value.trim();
    if (!text) return $ans.focus();
    busy = true; $send.disabled = true;
    const { ci, close } = await matchAnswerInfo(q, day.salt, text);
    busy = false; $send.disabled = false;
    if (done) return;
    if (ci >= 0) return finish(text, ci, close);
    if (tries.length < 8) tries.push(text.slice(0, 40));
    $msg.hidden = false;
    $msg.textContent = `"${text}" isn't on our map. Try another answer!`;
    $ans.select(); $ans.focus();
  };
  const loop = () => {
    const left = Math.max(0, total - (performance.now() - start));
    $tm.textContent = Math.ceil(left / 1000);
    $tm.classList.toggle("low", left < 5000);
    $bar.style.transform = `scaleX(${left / total})`;
    if (left <= 0) {
      const text = $ans.value.trim();
      if (!text) return finish("", -1);
      return matchAnswerInfo(q, day.salt, text).then(({ ci, close }) => { if (ci < 0 && text !== tries[tries.length - 1] && tries.length < 8) tries.push(text.slice(0, 40)); finish(text, ci, close); });
    }
    timers.push(requestAnimationFrame(loop));
  };
  loop();
  $send.onclick = attempt;
  $ans.addEventListener("keydown", e => { if (e.key === "Enter") attempt(); });
  $ans.addEventListener("input", () => { $msg.hidden = true; });
  $ans.focus();
}

async function submit(s, text, secs, ci = -1, tries = [], close = false) {
  const qi = s.qi;
  clearTimers();
  const ans = { t: text.slice(0, 60), ci, s: secs };
  if (tries.length) ans.x = tries.filter(t => t !== ans.t);
  s.answers[qi] = ans; s.qi = qi + 1; s.done = s.qi >= QUESTIONS_PER_DAY; s.inQ = -1;
  saveLocal(s);
  show(`<div class="flash ${ci >= 0 ? "ok" : "no"}">${ci >= 0 ? (close ? "Close enough ✓" : "On the trail ✓") : "Time's up"}</div>
    <p class="muted" style="text-align:center">${ci >= 0 ? (close ? "A small spelling slip, but we know what you meant – it counts! The correct spelling is shown in your results at lunch." : "That answer counts. Its height is revealed at lunch.") : "Not on our list this time. Don't worry – teachers check every typed answer, and if yours was right it will still count!"}</p>`, { small: true, climb: s.qi / QUESTIONS_PER_DAY });
  let saved = false;
  for (let tries2 = 0; tries2 < 3 && !saved; tries2++) {
    try { await api.saveAnswer({ ...s, date: s.date || date, school: s.school || "rpi" }, qi, ans, s.answers, s.done); saved = true; }
    catch (e) { console.error(e); await new Promise(r => setTimeout(r, 800 * (tries2 + 1))); }
  }
  // weak signal: remember what didn't arrive and keep trying in the background until lunch
  if (!saved) { s.unsaved = [...new Set([...(s.unsaved || []), qi])]; saveLocal(s); }
  timers.push(setTimeout(() => s.done ? waiting(s) : question(s), close ? 2200 : 1100));
}

// ---------------------------------------------------------------- after
function answerList(s, scored, key) {
  return `<ul class="answers">${day.questions.map((q, qi) => {
    const a = s.answers[qi], r = scored?.rows[qi];
    const shown = a?.t ? esc(a.t) : "<span class='muted'>no answer</span>";
    if (!r) return `<li><span class="q">${esc(q.q)}</span><span class="a">${shown}</span><span class="pts">${a && a.ci >= 0 ? "✓" : "✗"}</span></li>`;
    const t = r.tier, canon = a && a.ci >= 0 && key?.answers?.[qi]?.[a.ci];
    const why = t.id === "miss" ? (a?.t ? "Not on our list (yet)" : "No answer")
      : t.id === "eagle" ? "Nobody else thought of it!" : `${r.count} climbers gave this answer`;
    return `<li class="t-${t.id}"><span class="q">${esc(q.q)}</span><span class="a">${shown}${canon && norm(canon) !== norm(a.t) ? ` <span class="muted">(${esc(canon)})</span>` : ""}</span>
      <span class="pts">+${t.points}</span><span class="why"><span class="badge">${tierIcon(t.id)} ${t.name}</span> · ${why}</span></li>`;
  }).join("")}</ul>`;
}

function waiting(s) {
  show(`<span class="chip coral">Climb finished</span><h1>${esc(s.name)}</h1>
    <p>Your answers are in. How high you climbed depends on what everyone else says, so the heights are revealed at <strong>${esc(hhmm(day.revealAt))}</strong> on the TV and here.</p>
    <div class="notice" id="unsaved" ${s.unsaved?.length ? "" : "hidden"}><strong>Weak connection:</strong> some answers haven't reached the school yet. Keep this page open with internet on – it keeps trying until ${esc(hhmm(day.revealAt))}.</div>
    <div class="total"><span class="sub">Reveal in</span><span class="big" id="cd">–</span></div>
    ${answerList(s)}
    ${s.answers.some(a => a?.t && a.ci < 0) ? `<p class="muted">✗ means the answer isn't on our list yet. Our lists can't have everything, so teachers check every typed answer before the results – correct ones get their points.</p>` : ""}`, { climb: 1 });
  const tick = () => {
    const left = day.revealAt - now();
    const el = document.getElementById("cd"); if (el) el.textContent = countdown(left);
    if (left <= 0) { clearTimers(); resultsOut(s); }
  };
  tick(); timers.push(setInterval(tick, 1000));
  if (s.unsaved?.length) { resend(s); timers.push(setInterval(() => resend(s), 10000)); }
}

// send answers that didn't reach the school because of a bad connection (allowed until answers close)
let resending = false;
async function resend(s) {
  if (resending || !s.unsaved?.length || now() >= day.revealAt) return;
  resending = true;
  const box = document.getElementById("unsaved");
  try {
    for (const qi of [...s.unsaved]) {
      await api.saveAnswer({ ...s, date: s.date || date, school: s.school || "rpi" }, qi, s.answers[qi], s.answers, s.done);
      s.unsaved = s.unsaved.filter(x => x !== qi); saveLocal(s);
    }
  } catch (e) { console.error(e); }
  resending = false;
  if (box) box.hidden = !s.unsaved.length;
}

// the moment the results come out: a big button, a buzz and a tab title, for everyone who played
function resultsOut(s) {
  show(`<div class="out"><span class="chip coral">${esc(hhmm(day.revealAt))}</span>
    <h1>Results are out! 🏔️</h1>
    <p>Everyone's answers are in. Time to find out how rare yours were – and how high you climbed.</p>
    <button class="btn" id="see">See how high I climbed</button>
    <p class="muted">The class ranking is on the TV too.</p></div>`, { climb: 1 });
  try { document.title = "🏔️ Results are out! · RP Summit"; } catch {}
  buzz([120, 80, 120, 80, 300]);
  document.getElementById("see").onclick = () => { document.title = "RP Summit"; results(s); };
}

async function results(s) {
  show(`<p class="muted">Measuring your climb…</p>`, { small: true });
  let boards = null, key = null, counts = null;
  for (let i = 0; i < 4 && !counts; i++) {
    try {
      [boards, key] = await Promise.all([api.getBoards(date), api.getKey(date)]);
      const merged = mergeCounts(boards);
      if (Object.keys(merged.n).length) counts = merged;
    } catch (e) { console.error(e); }
    if (!counts) await new Promise(r => setTimeout(r, 3000));
  }
  if (!counts) return show(`<h2>Results aren't ready yet</h2><p class="muted">Try again in a minute.</p>
    <button class="btn" onclick="location.reload()">Refresh</button>`, { small: true });

  const players = rankPlayers(boards, counts);
  const myKey = boardKey(s.cls, s.name), mySchool = s.school || "rpi";
  const mine = players.find(p => p.school === mySchool && p.key === myKey);
  // the results board is the official record: answers accepted later by a teacher count here too
  if (mine) {
    s = { ...s, answers: (s.answers || []).map((a, qi) => a && mine.answers[qi] ? { ...a, ci: mine.answers[qi].ci } : a) };
    saveLocal(s);
  }
  const sc = scorePlay(s, counts);
  const sch = schools.find(x => x.id === mySchool);
  let pct = null, schoolRank = null, inSchool = [];
  if (mine && players.length > 1) {
    pct = Math.round(players.filter(p => p.total < mine.total).length / (players.length - 1) * 100);
    inSchool = players.filter(p => p.school === mySchool);
    schoolRank = inSchool.indexOf(mine) + 1;
  }
  const eagles = sc.rows.filter(r => r.tier.id === "eagle").length;
  const rec = recordResult(date, sc.metres, eagles);
  const st = streak(date);
  const SEEN = `rps-revealed-${date}`;
  let seen = false; try { seen = localStorage.getItem(SEEN) === "1"; } catch {}

  // answer cards start face down
  const cards = day.questions.map((q, qi) => {
    const a = s.answers[qi], r = sc.rows[qi], t = r.tier;
    const canon = a && a.ci >= 0 && key?.answers?.[qi]?.[a.ci];
    const why = t.id === "miss" ? (a?.t ? "Not on our list (yet)" : "No answer")
      : t.id === "eagle" ? "Nobody else thought of it!" : `${r.count} climbers gave this answer`;
    return `<li class="card t-${t.id}" data-q="${qi}"><span class="q">${esc(q.q)}</span>
      <span class="a">${a?.t ? esc(a.t) : "<span class='muted'>no answer</span>"}${canon && norm(canon) !== norm(a.t) ? ` <span class="muted">(${esc(canon)})</span>` : ""}</span>
      <span class="pts"><span class="hidden-pts">?</span><span class="shown-pts">+${t.points}</span></span>
      <span class="why"><span class="badge">${tierIcon(t.id)} ${t.name}</span> · ${why}</span></li>`;
  }).join("");
  const multi = new Set(players.map(p => p.school)).size > 1;
  const lm = landmark(sc.metres);
  show(`<span class="chip">${esc(sch?.short || "")}${sch ? " · " : ""}${esc(s.cls)} · ${esc(day.subject)}</span><h1>${esc(s.name)}</h1>
    <div class="stage" id="stage">${mountainsSVG(0, "", "xMidYMax meet")}
      <div class="stagetxt"><span class="sub">You reached</span><span class="big" id="metres">0 m</span></div></div>
    <ul class="answers reveal" id="cards">${cards}</ul>
    ${s.answers.some(a => a?.t && a.ci < 0) ? `<p class="muted">"Off the trail" answers weren't on our list. Teachers keep checking them – if yours was right, it gets added and your metres go up. Open this page again later to see.</p>` : ""}
    <div class="revealbar" id="rbar"><button class="btn" id="next">Reveal answer 1</button><button class="link" id="all">Show all at once</button></div>
    <div id="after" class="after" hidden>
      <div class="total"><span class="sub">${sc.metres >= TOP_METRES ? "The top of Maglić, the highest peak in Bosnia and Herzegovina" : lm ? `Higher than ${lm.name} (${fmtM(lm.m)})` : "Keep climbing – Igman is at 1,502 m"}</span>
        <span class="big">${fmtM(sc.metres)}</span><span class="sub">${sc.total} points${eagles ? ` · ${eagles} Eagle${eagles > 1 ? "s" : ""}` : ""}</span></div>
      ${mine && players.length > 1 ? `<div class="standing">
        <div class="rankbig">#${mine.rank}<span> of ${players.length} climbers</span></div>
        <p>You climbed higher than <strong>${pct}%</strong> of players today.${multi ? `<br>#${schoolRank} of ${inSchool.length} at ${esc(sch?.short || sch?.name || "")}.` : ""}</p>
        ${histogram(players.map(p => p.metres), mine.metres)}</div>` : !mine && players.length && s.done ? `<div class="standing"><p><strong>You're not in today's ranking.</strong> ${s.unsaved?.length
          ? "Your phone lost its connection, so some answers never reached the school before the results came out. Your heights here are still real – just not counted for your class today. Tomorrow, stay on the page until it says your answers are in."
          : "Your answers didn't reach the school's results – probably a connection problem. Show this screen to your teacher."}</p></div>` : ""}
      <div class="streak">${st > 1 ? `<b>🔥 ${st} school days in a row!</b> Come back tomorrow to keep it going.` : "🔥 Day 1 of your streak – climb again tomorrow!"}
        ${rec.newBest ? `<br><b class="best">New personal best!</b>` : rec.best ? `<br>Your best: ${fmtM(rec.best)}` : ""}</div>
      <button class="btn" id="share">Share my climb</button>
      <div id="sharebox"></div>
      ${brk ? `<button class="btn ghost" id="semester">See the ${esc(brk.title || "semester")} leaderboard</button>` : ""}
      <button class="link" id="replay">Replay my climb</button>
      <p class="muted">Class ranking and top climbers are on the TV. New subject tomorrow!</p>
    </div>`, { small: true });

  const $m = document.getElementById("metres"), marker = document.querySelector("#stage .climber");
  const moveTo = (fromM, toM, ms) => tween(fromM, toM, ms, v => {
    $m.textContent = fmtM(Math.round(v));
    const p = trailPos(Math.min(1, v / TOP_METRES));
    marker?.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
  });
  const lis = [...document.querySelectorAll("#cards .card")];
  const pointsTo = i => sc.rows.slice(0, i + 1).reduce((a, r) => a + r.tier.points, 0);
  let shown = -1;
  const finish = (instant) => {
    document.getElementById("rbar").hidden = true;
    const after = document.getElementById("after");
    after.hidden = false;
    document.body.dataset.screen = "calm";
    if (!instant) { after.classList.add("rise"); if (eagles || rec.newBest || sc.metres >= TOP_METRES) setTimeout(() => confetti(), 300); }
    try { localStorage.setItem(SEEN, "1"); } catch {}
  };
  const revealOne = () => {
    if (shown >= lis.length - 1) return;
    shown++;
    const li = lis[shown], tier = sc.rows[shown].tier;
    li.classList.add("open");
    if (tier.id === "eagle") { li.classList.add("eagle-pop"); buzz([60, 40, 90]); } else if (tier.points >= 65) buzz(30);
    moveTo(metres(pointsTo(shown - 1)), metres(pointsTo(shown)), 900);
    li.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
    const btn = document.getElementById("next");
    if (shown < lis.length - 1) btn.textContent = `Reveal answer ${shown + 2}`;
    else { btn.disabled = true; setTimeout(() => finish(false), 1000); }
  };
  const showAll = (instant) => {
    lis.forEach(li => li.classList.add("open"));
    shown = lis.length - 1;
    moveTo(instant ? sc.metres : 0, sc.metres, instant ? 0 : 1200);
    finish(instant);
  };
  document.getElementById("next").onclick = revealOne;
  lis.forEach((li, i) => li.onclick = () => { if (i === shown + 1) revealOne(); });
  document.getElementById("all").onclick = () => showAll(false);
  const sem = document.getElementById("semester"); if (sem) sem.onclick = () => breakView(true);
  document.getElementById("replay").onclick = () => { try { localStorage.removeItem(SEEN); } catch {} results(s); };
  document.getElementById("share").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Making your picture…";
    const canvas = await shareCard({
      name: s.name, school: sch?.short || sch?.name || "", cls: s.cls, subject: day.subject,
      dateLabel: niceDate(date).split(" ").slice(1).join(" "), metres: sc.metres, points: sc.total,
      rank: mine?.rank, of: players.length, pct, tiers: sc.rows.map(r => r.tier)
    });
    const res = await sharePicture(canvas, `rp-summit-${date}.png`, `I climbed ${fmtM(sc.metres)} on RP Summit today!`);
    e.target.disabled = false; e.target.textContent = "Share my climb";
    if (typeof res === "string" && res.startsWith("blob:")) {
      document.getElementById("sharebox").innerHTML = `<img class="sharepic" src="${res}" alt="Your RP Summit result picture">
        <p class="muted">Press and hold the picture to save it, or <a href="${res}" download="rp-summit-${date}.png">download it</a>.</p>`;
    }
  };
  if (seen) showAll(true);
}

// ---------------------------------------------------------------- winter break
// Days without a climb until the new semester: the final standings of the semester and what's coming next.
function whoAmI() {
  let best = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!/^rps-play-\d{4}-\d\d-\d\d$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k));
      if (v?.name && (!best || k > best.k)) best = { k, name: v.name, cls: v.cls, school: v.school || "rpi" };
    }
  } catch {}
  return best;
}
function breakView(back = false) {
  const b = brk, multi = schools.length > 1;
  const short = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
  const who = whoAmI();
  const mine = who && b.players.find(p => p.s === who.school && p.k === who.cls && p.n === who.name);
  const mySchool = mine?.s || who?.school || (() => { try { return localStorage.getItem(SCHOOL_LS); } catch { return null; } })() || schools[0]?.id;
  const left = daysUntil(b, date);
  const row = (pos, main, sub, m, cls = "") => `<li class="${cls}"><span class="pos">${pos}</span><span class="who"><b>${main}</b>${sub ? `<small>${sub}</small>` : ""}</span><span class="m">${m}</span></li>`;
  const classList = sid => {
    const list = b.classes.filter(c => c.s === sid);
    return list.length ? `<ol class="board">${list.map((c, i) => row(i + 1, esc(c.k), `${c.d} day${c.d > 1 ? "s" : ""} · ${c.n} climbs${c.w ? ` · ${c.w} day win${c.w > 1 ? "s" : ""}` : ""}`, fmtM(c.m), mine && c.k === mine.k && c.s === mine.s ? "me" : "")).join("")}</ol>` : `<p class="muted">No climbs.</p>`;
  };
  show(`<span class="chip">Winter break · back on ${esc(niceDate(b.until).replace(/^\w+ /, ""))}</span>
    <h1>${esc(b.title || "Semester")} final standings</h1>
    <p class="muted">${b.days.length} game days (${esc(rangeLine(b))}), ${b.climbs.toLocaleString("en-US")} climbs by ${b.players.length} climbers. Metres add up over every climb.</p>
    ${mine ? `<div class="total"><span class="sub">${esc(mine.n)} · ${esc(short(mine.s))} ${esc(mine.k)}</span><span class="big">#${mine.r} <small style="font-size:.45em">of ${b.players.length}</small></span>
      <span class="sub">${fmtM(mine.m)} in ${mine.d} climb${mine.d > 1 ? "s" : ""}${mine.e ? ` · ${mine.e} Eagle${mine.e > 1 ? "s" : ""}` : ""} · best day ${fmtM(mine.b)}</span></div>` : ""}
    <h2>Top climbers</h2>
    <ol class="board">${b.players.slice(0, 10).map(p => row(p.r, esc(p.n), `${multi ? esc(short(p.s)) + " " : ""}${esc(p.k)} · ${p.d} climb${p.d > 1 ? "s" : ""}${p.e ? ` · ${p.e} 🦅` : ""}`, fmtM(p.m), mine === p ? "me" : "")).join("")}</ol>
    <h2>Classes</h2>
    ${multi ? `<div class="tabs" id="tabs">${schools.filter(x => b.classes.some(c => c.s === x.id)).map(x => `<button data-s="${esc(x.id)}" class="${x.id === mySchool ? "on" : ""}">${esc(x.short || x.name)}</button>`).join("")}</div>` : ""}
    <div id="cls">${classList(mySchool)}</div>
    <p class="muted" style="margin-top:-6px">Each day, a class's average height is added to its total.</p>
    ${multi && b.schools.length > 1 ? `<h2>School vs school</h2><ol class="board">${b.schools.map((x, i) => row(i + 1, esc(short(x.s)), `${x.n} climbs${x.w ? ` · ${x.w} day win${x.w > 1 ? "s" : ""}` : ""}`, fmtM(x.avg))).join("")}</ol>
      <p class="muted" style="margin-top:-6px">Average height of all climbs.</p>` : ""}
    <section class="teaser">
      <span class="chip coral">Coming ${esc(niceDate(b.until).replace(/^\w+ /, ""))}</span>
      <h2>RP Summit is getting a big update</h2>
      <p>${left ? `<b>${left}</b> day${left > 1 ? "s" : ""} to go. ` : ""}A new semester, new subjects – and a lot more to climb for:</p>
      <ul>${TEASER.map(([i, t, d]) => `<li><span class="ico">${i}</span><span><b>${esc(t)}</b>${esc(d)}</span></li>`).join("")}</ul>
      <p class="muted">Everyone starts the new season at 0 m. Rest well and come back ready to climb!</p>
    </section>
    ${back ? `<button class="link" id="bk">Back to my results</button>` : ""}`);
  document.querySelectorAll("#tabs [data-s]").forEach(btn => btn.onclick = () => {
    document.querySelectorAll("#tabs button").forEach(x => x.classList.toggle("on", x === btn));
    document.getElementById("cls").innerHTML = classList(btn.dataset.s);
  });
  const bk = document.getElementById("bk"); if (bk) bk.onclick = () => results(loadLocal());
}

// How everyone's heights spread out, with "you" marked: a little mountain of bars.
function histogram(values, mine) {
  const bins = 12, w = 100 / bins, counts = new Array(bins).fill(0);
  const bin = v => Math.min(bins - 1, Math.floor(v / TOP_METRES * bins));
  values.forEach(v => counts[bin(v)]++);
  const max = Math.max(...counts), me = bin(mine);
  return `<svg class="hist" viewBox="0 0 100 46" preserveAspectRatio="none" role="img" aria-label="Heights of all climbers today; your bar is highlighted">
    ${counts.map((c, i) => `<rect x="${(i * w + 0.6).toFixed(2)}" y="${(40 - c / max * 36).toFixed(2)}" width="${(w - 1.2).toFixed(2)}" height="${(c / max * 36 + 0.01).toFixed(2)}" class="${i === me ? "me" : ""}"/>`).join("")}
    <line x1="0" y1="40.3" x2="100" y2="40.3"/>
  </svg>
  <div class="histlab"><span>0 m</span><span>orange bar = you</span><span>${fmtM(TOP_METRES)}</span></div>`;
}

boot();
