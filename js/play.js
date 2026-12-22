import { CLASS_GOAL, STAFF, SECONDS_PER_QUESTION, QUESTIONS_PER_DAY, TIERS, TOP_METRES } from "./config.js";
import { now, dateStr, at, hhmm, norm, niceDate, metres, countdown, esc, matchAnswer, matchAnswerInfo, scorePlay, landmark, fmtM, mountainsSVG, tierIcon, mergeCounts, rankPlayers, goalNeeds, classSize } from "./common.js";
import { api, boardKey, claimId, cleanCode } from "./backend.js";
import { loadSeason, withToday, inSeason, rankSeasonPlayers, rankSeasonClasses, currentStreak, saverActive, playerId, badgeChip, BADGES } from "./season.js";
import { tween, trailPos, confetti, buzz, calm, markPlayed, streak, myStats, recordResult, shareCard, sharePicture } from "./fun.js";

const $screen = document.getElementById("screen");
const $hero = document.getElementById("hero");
const brand = $hero.innerHTML;
const date = dateStr();
const LS = `rps-play-${date}${new URLSearchParams(location.search).get("dev") || ""}`; // dev: test players in one browser
let settings, day, me = null, timers = [];

// Who this phone belongs to: { id, uid, school, cls, name, pin }. Kept on the phone and checked by the database rules.
const ME_LS = "rps-me", MEMBER_LS = "rps-member";
let who = null, member = false;
const setWho = w => { who = w; try { w ? localStorage.setItem(ME_LS, JSON.stringify(w)) : localStorage.removeItem(ME_LS); } catch {} };
const lastMe = () => who;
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
    [settings, day, schools] = await Promise.all([api.getSettings(), api.getDay(date), api.getSchools()]);
  } catch (e) {
    console.error(e);
    return show(`<h1>Can't reach the mountain</h1><p class="muted">Check your internet connection and try again.</p>
      <button class="btn" onclick="location.reload()">Try again</button>`);
  }
  await whoAmI();
  await forgetIfReset();
  route();
  window.rpsReady = true; document.dispatchEvent(new Event("rps-ready"));   // app.js may now show the reminders switch
}

// The school code from the QR code (?c=), and the name this phone has. Both are remembered.
async function whoAmI() {
  const url = new URL(location.href), code = url.searchParams.get("c"), app = url.searchParams.get("me");
  const known = k => { try { return localStorage.getItem(k); } catch { return null; } };
  member = known(MEMBER_LS) === me.uid;
  try {
    if (!member) member = !!(await api.membership());
    if (!member && code) member = await api.join(code);
    if (member) localStorage.setItem(MEMBER_LS, me.uid);
  } catch (e) { console.error(e); }
  try { const w = JSON.parse(known(ME_LS)); if (w?.uid === me.uid && w.pin) who = w; } catch {}
  if (!who && member) try { const w = await api.myName(); if (w) setWho(w); } catch (e) { console.error(e); }
  if (!who && member && app) moving = app;
  // keep the code out of the address bar, so a shared link doesn't give it away
  if (code || app) { url.searchParams.delete("c"); url.searchParams.delete("me"); url.searchParams.delete("d"); history.replaceState(null, "", url); }
}
let moving = null;   // the name to bring into the freshly installed iPhone app

// Student names are only for people from school: ask for the school code once.
function needMember(next, back = route) {
  if (member) return next();
  show(`<h1>School code</h1><p>This game is only for our schools. Scan the QR code on the TV, or type the school code written next to it. You do this only once.</p>
    <input class="field pinfield" id="sc" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" placeholder="ABC234" aria-label="School code">
    <p class="notice" id="pmsg" hidden>That isn't the school code. Look at the TV again.</p>
    <button class="btn" id="ok">Continue</button><button class="link" id="back">Back</button>`, { small: true });
  const f = document.getElementById("sc"), ok = document.getElementById("ok"), msg = document.getElementById("pmsg");
  f.oninput = () => msg.hidden = true;
  document.getElementById("back").onclick = back;
  ok.onclick = async () => {
    ok.disabled = true;
    try { member = await api.join(cleanCode(f.value)); } catch (e) { console.error(e); }
    ok.disabled = false;
    if (!member) { msg.hidden = false; return f.focus(); }
    try { localStorage.setItem(MEMBER_LS, me.uid); } catch {}
    if (!who) try { const w = await api.myName(); if (w) setWho(w); } catch {}
    next();
  };
  f.focus();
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
  if (moving && !who) { const id = moving; return moveName(id, "", () => { moving = null; route(); }); }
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
  if (who && t >= day.revealAt) return elsewhere().then(ok => ok || closed());
  if (t >= day.revealAt) return closed();
  home();
  // climbed today on another phone? then there's nothing to start here
  if (who) api.hasPlayed(date, who.id).then(yes => { if (yes && document.getElementById("go")) already(); }).catch(() => {});
}
function closed() {
  show(`<span class="chip coral">Results are on the TV</span><h1>Today's climb is closed</h1>
    <p class="muted">Answers were open until ${esc(hhmm(day.revealAt))}. Come back tomorrow for a new subject.</p>
    <button class="btn ghost" id="seeseason">Season leaderboard</button>`);
  document.getElementById("seeseason").onclick = () => needMember(() => seasonView(null, null, route));
}

function streakLine() {
  const st = streak(date), my = myStats();
  if (!st && !my.best) return "";
  return `<p class="streak" id="localstreak">${st ? `<b>🔥 ${st} school day${st > 1 ? "s" : ""} in a row</b> – keep it going today!` : "Your streak starts again today!"}${my.best ? `<br>Your best climb: ${fmtM(my.best)}` : ""}</p>`;
}

function home() {
  show(`<span class="chip">Today · ${esc(day.subject)}</span>
    ${who ? `<p class="hello"><b>${esc(who.name)}</b> · ${esc(who.cls)}</p>` : ""}
    <h1>How rare is your answer?</h1>
    <ul class="rules">
      <li><b>${QUESTIONS_PER_DAY}</b><span>questions about <strong>${esc(day.subject)}</strong>, each with many right answers</span></li>
      <li><b>${SECONDS_PER_QUESTION}s</b><span>to type each answer</span></li>
      <li><b>↑</b><span>The fewer people who think of your answer, the higher you climb</span></li>
    </ul>
    ${streakLine()}
    <div id="seasonline"></div>
    <div id="classline"></div>
    <button class="btn" id="go">Start climbing</button>
    <p class="muted">One climb per person and per phone. Results on the TV at ${esc(hhmm(day.revealAt))}.</p>
    ${who ? `<p class="me"><button class="link" id="mycode">My code</button> <button class="link" id="notme">Not you?</button></p><p class="notice" id="meinfo" hidden></p>` : ""}`);
  document.getElementById("go").onclick = who ? start : () => needMember(chooseStart, home);
  if (who) {
    const info = document.getElementById("meinfo"), tell = html => { info.innerHTML = html; info.hidden = false; };
    document.getElementById("mycode").onclick = () => tell(`Your code is <b class="pin">${esc(who.pin)}</b>. It moves your name to a new phone. Don't share it.`);
    document.getElementById("notme").onclick = () => { tell(`This phone belongs to ${esc(who.name)}. If you have your own code, <button class="link inline" id="swap">bring your name here</button>. If you chose the wrong name, ask your ICT teacher to release it.`); document.getElementById("swap").onclick = chooseStart; };
  }
  if (member) { seasonLine(); classLine(who); }
}

// "3B: 9 of 23 have climbed. 8 more for the class bonus!"
async function classLine(w) {
  if (!w || w.cls === STAFF) return;
  try {
    const size = classSize(await api.getSizes(), w.school, w.cls); if (!size) return;
    const n = await api.countClass(date, w.school, w.cls), need = goalNeeds(n, size);
    const el = document.getElementById("classline"); if (!el) return;
    el.innerHTML = `<div class="classgoal"><div><b>${esc(w.cls)}</b> ${n} of ${size} have climbed today</div>
      <div class="track"><i style="width:${Math.min(100, Math.round(n / size * 100))}%"></i><u style="left:${CLASS_GOAL.share * 100}%"></u></div>
      <small>${need ? `${need} more ${need === 1 ? "climber" : "climbers"} and the whole class gets +${CLASS_GOAL.metres} m. Tell your friends!` : `Class goal reached: +${CLASS_GOAL.metres} m for ${esc(w.cls)}!`}</small></div>`;
  } catch (e) { console.warn(e); }
}

// "Season: #12 of 240 · 8,450 m · 🔥 6" for whoever last climbed on this phone
async function seasonLine() {
  if (!who) return;
  const season = await loadSeason(api);
  const el = document.getElementById("seasonline");
  if (!el || !season || !season.days.length) return;
  const ranked = rankSeasonPlayers(season), p = ranked.find(x => x.id === playerId(who.school, boardKey(who.cls, who.name)));
  if (!p) return;
  const st = currentStreak(season, p);
  el.innerHTML = `<div class="seasonmini"><span class="lbl">${esc(season.name)} · ${esc(p.n)}</span>
    <b>#${p.rank}</b> of ${ranked.length} · ${fmtM(p.m)}${st > 1 ? ` · 🔥 ${st} in a row` : ""}${Object.keys(p.g || {}).length ? ` · ${Object.keys(p.g).length} badge${Object.keys(p.g).length > 1 ? "s" : ""}` : ""}
    ${saverActive(season, p) && st > 1 ? `<br>You missed a day. Your streak saver keeps the streak if you climb today.` : ""}
    <button class="link inline" id="seeseason">Season leaderboard</button></div>`;
  document.getElementById("seeseason").onclick = () => seasonView(null, null, home);
  const ls = document.getElementById("localstreak"); if (ls) ls.hidden = true;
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

// First time: this phone takes the name and gets a 4-digit code. The code moves the name to another phone.
function confirmWho(cls, name) {
  const back = cls === STAFF ? staffName : () => pickName(cls);
  show(`<span class="chip">${esc(school.short || school.name)} · ${esc(cls)}</span><h1>${esc(name)}</h1>
    <p class="notice">Is this you? This phone will remember the name for the whole season, and nobody else can climb with it. Check it carefully.</p>
    <button class="btn" id="yes">Yes, this is me</button>
    <button class="btn ghost" id="no">No, go back</button>`, { small: true });
  document.getElementById("no").onclick = back;
  document.getElementById("yes").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "One moment…";
    try {
      setWho(await api.claimName(school.id, cls, name));
      pinView();
    } catch (err) {
      if (err.code === "taken") return moveName(claimId(school.id, cls, name), name, back);
      console.error(err);
      const msg = err.code === "phone" ? "This phone already belongs to another name. Ask your ICT teacher to release it."
        : "Something went wrong. Check your internet and try again.";
      show(`<h2>Can't use this name</h2><p class="notice">${msg}</p><button class="btn ghost" id="b">Back</button>`, { small: true });
      document.getElementById("b").onclick = home;
    }
  };
}
function pinView() {
  show(`<span class="chip">${esc(who.cls)}</span><h1>Your code is <span class="pin">${esc(who.pin)}</span></h1>
    <p>Take a screenshot. You need this code if you get a new phone, or when you install the app on an iPhone. Don't share it: with your code, somebody else could climb as you.</p>
    <button class="btn" id="next">Got it</button>`, { small: true });
  document.getElementById("next").onclick = start;
}
// The name already belongs to a phone: the code brings it here.
function moveName(id, name, back) {
  show(`<h1>${name ? esc(name) : "Welcome to the app"}</h1>
    <p>${name ? "This name is already used on another phone. If it's you, type your 4-digit code to move it here." : "Type your 4-digit code and this app will know who you are."}</p>
    <input class="field pinfield" id="pin" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="0000" aria-label="Your 4-digit code">
    <p class="notice" id="pmsg" hidden></p>
    <button class="btn" id="ok" disabled>${name ? "Move my name here" : "Continue"}</button>
    <p class="muted">Forgot your code? On your old phone, tap "My code" on the start screen. Or ask your ICT teacher.</p>
    <button class="link" id="back">${name ? "Back" : "Skip"}</button>`, { small: true });
  const pin = document.getElementById("pin"), ok = document.getElementById("ok"), msg = document.getElementById("pmsg");
  pin.oninput = () => { pin.value = pin.value.replace(/\D/g, ""); ok.disabled = pin.value.length !== 4; msg.hidden = true; };
  document.getElementById("back").onclick = back;
  ok.onclick = async () => {
    ok.disabled = true;
    let mine = null, text = "That code isn't right for this name. Check it and try again.";
    try { mine = await api.takeName(id, pin.value); } catch (e) { console.error(e); text = "Something went wrong. Check your internet and try again."; }
    if (!mine) { msg.textContent = text; msg.hidden = false; pin.value = ""; return pin.focus(); }
    setWho(mine);
    route();
  };
  pin.focus();
}

async function start() {
  show(`<p class="muted">Starting…</p>`, { small: true });
  try {
    const id = await api.startPlay(date, who.school, who.cls, who.name);
    const s = { id, date, school: who.school, cls: who.cls, name: who.name, answers: [], done: false, qi: 0 };
    markPlayed(date);
    saveLocal(s);
    question(s);
  } catch (err) {
    console.error(err);
    if (err.code === "taken") return already();
    // the name may have moved to another phone since the last visit
    const mine = err.code === "device" ? await api.myName().catch(() => who) : who;
    if (!mine) setWho(null);
    const msg = !mine ? "Your name has moved to another phone. Choose your name again and type your code to bring it back."
      : err.code === "device" ? "This phone has already been used for today's climb, or the climb is closed."
      : "Something went wrong. Check your internet and try again.";
    show(`<h2>Can't start</h2><p class="notice">${msg}</p><button class="btn ghost" id="b">Back</button>`, { small: true });
    document.getElementById("b").onclick = () => location.reload();
  }
}
// This student climbed today on another phone (or in the browser, before installing the app)
function already() {
  show(`<span class="chip coral">Climb finished</span><h1>${esc(who.name)}</h1>
    <p>You've already climbed today, on another phone or in the browser. Your results will be here at <strong>${esc(hhmm(day.revealAt))}</strong>.</p>
    <div class="total"><span class="sub">Reveal in</span><span class="big" id="cd">–</span></div>`, { climb: 1 });
  const tick = () => { const left = day.revealAt - now(); document.getElementById("cd").textContent = countdown(left); if (left <= 0) { clearTimers(); elsewhere(); } };
  tick(); timers.push(setInterval(tick, 1000));
}
async function elsewhere() {
  const p = await api.getPlay(date, who.id).catch(() => null);
  if (!p?.answers?.length) return false;
  const s = { id: `${date}_${who.id}`, date, school: who.school, cls: who.cls, name: who.name, answers: p.answers, done: true, qi: QUESTIONS_PER_DAY };
  saveLocal(s); resultsOut(s); return true;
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
    ${q.by ? `<div class="credit">Question by ${esc(q.by)}</div>` : ""}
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
    <div id="classline"></div>
    ${s.answers.some(a => a?.t && a.ci < 0) ? `<p class="muted">✗ means the answer isn't on our list yet. Our lists can't have everything, so teachers check every typed answer before the results – correct ones get their points.</p>` : ""}`, { climb: 1 });
  const tick = () => {
    const left = day.revealAt - now();
    const el = document.getElementById("cd"); if (el) el.textContent = countdown(left);
    if (left <= 0) { clearTimers(); resultsOut(s); }
  };
  tick(); timers.push(setInterval(tick, 1000));
  classLine(s); timers.push(setInterval(() => { if (!document.hidden) classLine(s); }, 5 * 60000));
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
      ${key?.fact ? `<div class="fact"><span class="lbl">Did you know?</span><p>${esc(key.fact)}</p></div>` : ""}
      <div class="total"><span class="sub">${sc.metres >= TOP_METRES ? "The top of Maglić, the highest peak in Bosnia and Herzegovina" : lm ? `Higher than ${lm.name} (${fmtM(lm.m)})` : "Keep climbing – Igman is at 1,502 m"}</span>
        <span class="big">${fmtM(sc.metres)}</span><span class="sub">${sc.total} points${eagles ? ` · ${eagles} Eagle${eagles > 1 ? "s" : ""}` : ""}</span></div>
      ${mine && players.length > 1 ? `<div class="standing">
        <div class="rankbig">#${mine.rank}<span> of ${players.length} climbers</span></div>
        <p>You climbed higher than <strong>${pct}%</strong> of players today.${multi ? `<br>#${schoolRank} of ${inSchool.length} at ${esc(sch?.short || sch?.name || "")}.` : ""}</p>
        ${histogram(players.map(p => p.metres), mine.metres)}</div>` : !mine && players.length && s.done ? `<div class="standing"><p><strong>You're not in today's ranking.</strong> ${s.unsaved?.length
          ? "Your phone lost its connection, so some answers never reached the school before the results came out. Your heights here are still real – just not counted for your class today. Tomorrow, stay on the page until it says your answers are in."
          : "Your answers didn't reach the school's results – probably a connection problem. Show this screen to your teacher."}</p></div>` : ""}
      <div class="streak" id="localstreak">${st > 1 ? `<b>🔥 ${st} school days in a row!</b> Come back tomorrow to keep it going.` : "🔥 Day 1 of your streak – climb again tomorrow!"}
        ${rec.newBest ? `<br><b class="best">New personal best!</b>` : rec.best ? `<br>Your best: ${fmtM(rec.best)}` : ""}</div>
      <div id="seasonbox"></div>
      ${rateBox()}
      <button class="btn" id="share">Share my climb</button>
      <div id="sharebox"></div>
      <button class="link" id="replay">Replay my climb</button>
      <p class="muted">Class ranking and top climbers are on the TV. New subject tomorrow!</p>
      <button class="btn ghost" id="suggest">Suggest a question</button>
    </div>`, { small: true });
  wireRate(mySchool);
  document.getElementById("suggest").onclick = () => suggestView({ school: mySchool, cls: s.cls, name: s.name }, () => results(s));
  seasonBox(players, mySchool, myKey, s);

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

// ---------------------------------------------------------------- season
async function seasonBox(players, mySchool, myKey, s) {
  const el = document.getElementById("seasonbox"); if (!el) return;
  const saved = await loadSeason(api);
  const season = withToday(saved, date, players);
  if (!season || !inSeason(season, date) || !season.days.length) return;
  const ranked = rankSeasonPlayers(season), p = ranked.find(x => x.id === playerId(mySchool, myKey));
  if (!p) return;
  const st = currentStreak(season, p);
  const earned = Object.entries(p.g || {}).sort((a, b) => b[1].localeCompare(a[1]));
  const fresh = earned.filter(([, d]) => d === date);
  el.innerHTML = `<div class="seasoncard">
    <div class="lbl">${esc(season.name)} · after ${season.days.length} day${season.days.length > 1 ? "s" : ""}</div>
    <div class="srow"><div><b>#${p.rank}</b><span>of ${ranked.length}</span></div><div><b>${fmtM(p.m)}</b><span>season total</span></div>
      <div><b>${st > 1 ? "🔥 " + st : st}</b><span>days in a row</span></div><div><b>${p.e}</b><span>Eagles</span></div></div>
    ${fresh.length ? `<p class="newbadge">New badge${fresh.length > 1 ? "s" : ""}! ${fresh.map(([id]) => badgeChip(id, true)).join(" ")}</p>` : ""}
    ${earned.length > fresh.length ? `<div class="badges">${earned.filter(([, d]) => d !== date).map(([id]) => badgeChip(id)).join(" ")}</div>` : ""}
    <p class="muted" style="margin:0">Best day: ${fmtM(p.b)} · ${p.d} climb${p.d > 1 ? "s" : ""} this season · best streak ${p.x}</p>
    <button class="link" id="seeseason">Season leaderboard and all badges</button></div>`;
  // the season (saved at school) replaces this phone's own streak count, which only knows this phone
  const ls = document.getElementById("localstreak"); if (ls) ls.hidden = true;
  document.getElementById("seeseason").onclick = () => seasonView(season, playerId(mySchool, myKey), () => results(s));
}

// The whole season: top climbers, classes and every badge.
async function seasonView(season, myId, back) {
  show(`<p class="muted">Loading the season…</p>`, { small: true });
  if (!season) {
    season = await loadSeason(api);
    if (season && day && now() >= day.revealAt && inSeason(season, date) && !season.days.includes(date)) {
      try { const boards = await api.getBoards(date); season = withToday(season, date, rankPlayers(boards, mergeCounts(boards))); } catch (e) { console.error(e); }
    }
  }
  if (!myId) { if (who) myId = playerId(who.school, boardKey(who.cls, who.name)); }
  const shortOf = id => { const x = schools.find(sc => sc.id === id); return x ? (x.short || x.name) : id; };
  const multi = schools.length > 1;
  if (!season || !season.days.length) {
    show(`<span class="chip">${esc(season?.name || "Season")}</span><h1>Season leaderboard</h1>
      <p class="muted">The season hasn't started yet${season ? ` – it starts on ${esc(niceDate(season.from))}` : ""}. Every climb adds up from then on.</p>
      <button class="btn ghost" id="back">Back</button>`, { small: true });
    return document.getElementById("back").onclick = back;
  }
  const ranked = rankSeasonPlayers(season), me = ranked.find(p => p.id === myId);
  const top = ranked.slice(0, 20);
  const mySchool = me?.s || lastMe()?.school || schools[0]?.id;
  const classes = rankSeasonClasses(season, mySchool);
  show(`<span class="chip">${esc(season.name)} · ${season.days.length} day${season.days.length > 1 ? "s" : ""}</span><h1>Season leaderboard</h1>
    ${me ? `<p class="notice">You: <b>#${me.rank}</b> of ${ranked.length} · ${fmtM(me.m)} · ${me.d} climb${me.d > 1 ? "s" : ""} · best streak ${me.x}</p>` : ""}
    <h2>Top climbers</h2>
    <ol class="slist">${top.map(p => `<li class="${p.id === myId ? "me" : ""}"><span class="pos">${p.rank}</span><span class="who">${esc(p.n)}<small>${multi ? esc(shortOf(p.s)) + " " : ""}${esc(p.k)} · ${p.d} climbs</small></span><span class="m">${fmtM(p.m)}</span></li>`).join("")}</ol>
    ${me && me.rank > 20 ? `<ol class="slist"><li class="me"><span class="pos">${me.rank}</span><span class="who">${esc(me.n)}<small>${esc(me.k)}</small></span><span class="m">${fmtM(me.m)}</span></li></ol>` : ""}
    <h2>Classes${multi ? " · " + esc(shortOf(mySchool)) : ""}</h2>
    <ol class="slist">${classes.map(c => `<li class="${me && c.k === me.k && c.s === me.s ? "me" : ""}"><span class="pos">${c.rank}</span><span class="who">${esc(c.k)}<small>${c.w ? `won ${c.w} day${c.w > 1 ? "s" : ""}` : `${c.d} days`}</small></span><span class="m">${fmtM(c.m)}</span></li>`).join("")}</ol>
    <p class="muted">A class's season height adds up its average height of every day, so small classes aren't disadvantaged. When ${CLASS_GOAL.share * 100}% of a class climbs, it gets +${CLASS_GOAL.metres} m that day.</p>
    <p class="muted">Streak saver: one missed day a month doesn't break your streak.</p>
    <h2>Badges</h2>
    <ul class="blist">${BADGES.map(b => `<li class="${me?.g?.[b.id] ? "got" : ""}"><i>${b.icon}</i><span><b>${esc(b.name)}</b><small>${esc(b.desc)}</small></span>${me?.g?.[b.id] ? "✓" : ""}</li>`).join("")}</ul>
    <button class="btn ghost" id="back">Back</button>`, { small: true });
  document.getElementById("back").onclick = back;
}

// ---------------------------------------------------------------- rating and suggestions
const RATE_LS = `rps-rated-${date}`;
function rateBox() {
  let done = null; try { done = localStorage.getItem(RATE_LS); } catch {}
  return `<div class="rate" id="rate"><span class="lbl">${done ? "Thanks for rating today's questions!" : "How were today's questions?"}</span>
    ${done ? "" : `<div class="rbtns"><button data-v="easy">Too easy</button><button data-v="right">Just right</button><button data-v="hard">Too hard</button></div>`}</div>`;
}
function wireRate(sch) {
  document.querySelectorAll("#rate [data-v]").forEach(b => b.onclick = async () => {
    document.querySelectorAll("#rate [data-v]").forEach(x => x.disabled = true);
    b.classList.add("on");
    try { await api.rateDay(date, sch, b.dataset.v); } catch (e) { console.error(e); }
    try { localStorage.setItem(RATE_LS, b.dataset.v); } catch {}
    document.querySelector("#rate .lbl").textContent = "Thanks for rating today's questions!";
  });
}
function suggestView(who, back) {
  show(`<span class="chip">Your question on the TV?</span><h1>Suggest a question</h1>
    <p class="muted">The best questions from students get their own day, with your name on the TV. Good questions have lots of right answers, like "Name a …".</p>
    <label class="flabel">Subject<input class="field" id="sg-sub" maxlength="40" placeholder="for example Biology"></label>
    <label class="flabel">Question<input class="field" id="sg-q" maxlength="140" placeholder="Name a …"></label>
    <label class="flabel">Right answers (as many as you can, one per line)<textarea class="field" id="sg-a" rows="6" maxlength="2000"></textarea></label>
    <p class="notice" id="sg-msg" hidden></p>
    <button class="btn" id="sg-send" disabled>Send to the teachers</button>
    <button class="btn ghost" id="back">Back</button>`, { small: true });
  const sub = document.getElementById("sg-sub"), q = document.getElementById("sg-q"), a = document.getElementById("sg-a"), send = document.getElementById("sg-send");
  const check = () => send.disabled = !(sub.value.trim() && q.value.trim().length >= 5 && a.value.trim());
  [sub, q, a].forEach(x => x.oninput = check);
  document.getElementById("back").onclick = back;
  send.onclick = async () => {
    send.disabled = true; send.textContent = "Sending…";
    const msg = document.getElementById("sg-msg");
    let ok = false;
    try { ok = await api.addSuggestion({ ...who, date, subject: sub.value.trim(), q: q.value.trim(), answers: a.value.trim() }); } catch (e) { console.error(e); }
    if (ok) {
      show(`<h1>Thank you!</h1><p>Your question is with the teachers. If it's chosen, your name will be on the TV that day.</p>
        <button class="btn" id="more">Suggest another</button><button class="btn ghost" id="back">Back</button>`, { small: true });
      document.getElementById("more").onclick = () => suggestView(who, back);
      document.getElementById("back").onclick = back;
    } else {
      msg.hidden = false;
      msg.textContent = "You can send up to 3 questions a day from this phone. Try again tomorrow!";
      send.textContent = "Send to the teachers";
    }
  };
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
