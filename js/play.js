import { CLASSES, STAFF, SECONDS_PER_QUESTION, QUESTIONS_PER_DAY, TIERS, TOP_METRES } from "./config.js";
import { now, dateStr, hhmm, norm, countdown, esc, matchAnswer, scorePlay, landmark, fmtM, mountainsSVG, tierIcon } from "./common.js";
import { api } from "./backend.js";

const $screen = document.getElementById("screen");
const $hero = document.getElementById("hero");
const brand = $hero.innerHTML;
const date = dateStr();
const LS = `rps-play-${date}${new URLSearchParams(location.search).get("dev") || ""}`; // dev: test players in one browser
let settings, day, me = null, timers = [];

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
  $screen.innerHTML = html;
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- start
async function boot() {
  try {
    me = await api.init();
    settings = await api.getSettings();
    day = await api.getDay(date);
  } catch (e) {
    console.error(e);
    return show(`<h1>Can't reach the mountain</h1><p class="muted">Check your internet connection and try again.</p>
      <button class="btn" onclick="location.reload()">Try again</button>`);
  }
  route();
}

function route() {
  const t = now();
  const local = loadLocal();
  if (!day) return show(`<span class="chip">No climb today</span><h1>The trail is closed</h1>
    <p class="muted">There is a new climb every school day. See you tomorrow!</p>`);
  if (day.locked || t < day.openAt) return show(`<span class="chip">Opens at ${esc(settings.openTime)}</span><h1>Not open yet</h1>
    <p class="muted">Today's climb opens at ${esc(settings.openTime)}. Scan the QR code on the TV again then.</p>`);

  if (local?.id) {
    if (!local.done && t < day.revealAt + 120000) return resume(local);
    if (t >= day.revealAt) return results(local);
    return waiting(local);
  }
  if (t >= day.revealAt) return show(`<span class="chip coral">Results are on the TV</span><h1>Today's climb is closed</h1>
    <p class="muted">Answers were open until ${esc(hhmm(day.revealAt))}. Come back tomorrow for a new subject.</p>`);
  home();
}

function home() {
  show(`<span class="chip">Today · ${esc(day.subject)}</span>
    <h1>How rare is your answer?</h1>
    <ul class="rules">
      <li><b>${QUESTIONS_PER_DAY}</b><span>questions about <strong>${esc(day.subject)}</strong>, each with many right answers</span></li>
      <li><b>${SECONDS_PER_QUESTION}s</b><span>to type each answer</span></li>
      <li><b>↑</b><span>The fewer people who think of your answer, the higher you climb</span></li>
    </ul>
    <button class="btn" id="go">Start climbing</button>
    <p class="muted">One climb per person and per phone. Results on the TV at ${esc(hhmm(day.revealAt))}.</p>`);
  document.getElementById("go").onclick = pickClass;
}

// ---------------------------------------------------------------- who are you
function pickClass() {
  show(`<h2>Your class</h2>
    <div class="grid-classes">${CLASSES.map(c => `<button data-c="${c}">${c}</button>`).join("")}
      <button class="staff" data-c="${STAFF}">Staff</button></div>
    <button class="link" id="back">Back</button>`, { small: true });
  $screen.querySelectorAll("[data-c]").forEach(b => b.onclick = () => b.dataset.c === STAFF ? staffName() : pickName(b.dataset.c));
  document.getElementById("back").onclick = home;
}

async function pickName(cls) {
  show(`<h2>${cls} · find your name</h2><p class="muted">Loading…</p>`, { small: true });
  let names = [], taken = new Set();
  try {
    const [r, locks] = await Promise.all([api.getRoster(cls), api.listLocks(date, cls)]);
    names = r; locks.forEach(l => taken.add(l.name));
  } catch (e) { console.error(e); }
  if (!names.length) return show(`<h2>${cls}</h2><p class="notice">This class list hasn't been added yet. Ask your ICT teacher.</p>
    <button class="link" id="back">Back</button>`, { small: true }), (document.getElementById("back").onclick = pickClass);
  show(`<h2>${cls} · find your name</h2>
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
  show(`<span class="chip">${esc(cls)}</span><h1>${esc(name)}</h1>
    <p class="notice">Is this you? You can climb only once today, and this phone can't be used again today.</p>
    <button class="btn" id="yes">Yes, start the timer</button>
    <button class="btn ghost" id="no">No, go back</button>`, { small: true });
  document.getElementById("no").onclick = cls === STAFF ? staffName : () => pickName(cls);
  document.getElementById("yes").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "Starting…";
    try {
      const id = await api.startPlay(date, cls, name);
      const s = { id, cls, name, answers: [], done: false, qi: 0 };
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
  const finish = (text, ci) => { if (done) return; done = true; submit(s, text, secs(), ci, tries); };
  // Wrong answers can be changed until the timer runs out; only a valid answer (or time up) locks in.
  const attempt = async () => {
    if (done || busy) return;
    const text = $ans.value.trim();
    if (!text) return $ans.focus();
    busy = true; $send.disabled = true;
    const ci = await matchAnswer(q, day.salt, text);
    busy = false; $send.disabled = false;
    if (done) return;
    if (ci >= 0) return finish(text, ci);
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
      return matchAnswer(q, day.salt, text).then(ci => { if (ci < 0 && text !== tries[tries.length - 1] && tries.length < 8) tries.push(text.slice(0, 40)); finish(text, ci); });
    }
    timers.push(requestAnimationFrame(loop));
  };
  loop();
  $send.onclick = attempt;
  $ans.addEventListener("keydown", e => { if (e.key === "Enter") attempt(); });
  $ans.addEventListener("input", () => { $msg.hidden = true; });
  $ans.focus();
}

async function submit(s, text, secs, ci = -1, tries = []) {
  const qi = s.qi;
  clearTimers();
  const ans = { t: text.slice(0, 60), ci, s: secs };
  if (tries.length) ans.x = tries.filter(t => t !== ans.t);
  s.answers[qi] = ans; s.qi = qi + 1; s.done = s.qi >= QUESTIONS_PER_DAY; s.inQ = -1;
  saveLocal(s);
  show(`<div class="flash ${ci >= 0 ? "ok" : "no"}">${ci >= 0 ? "On the trail ✓" : "Time's up"}</div>
    <p class="muted" style="text-align:center">${ci >= 0 ? "That answer counts. Its height is revealed at lunch." : "No answer on our map this time – no metres for this one."}</p>`, { small: true, climb: s.qi / QUESTIONS_PER_DAY });
  for (let tries2 = 0; tries2 < 3; tries2++) {
    try { await api.saveAnswer(s.id, date, qi, ans, s.answers, s.done); break; }
    catch (e) { console.error(e); await new Promise(r => setTimeout(r, 800 * (tries2 + 1))); }
  }
  timers.push(setTimeout(() => s.done ? waiting(s) : question(s), 1100));
}

// ---------------------------------------------------------------- after
function answerList(s, scored, key) {
  return `<ul class="answers">${day.questions.map((q, qi) => {
    const a = s.answers[qi], r = scored?.rows[qi];
    const shown = a?.t ? esc(a.t) : "<span class='muted'>no answer</span>";
    if (!r) return `<li><span class="q">${esc(q.q)}</span><span class="a">${shown}</span><span class="pts">${a && a.ci >= 0 ? "✓" : "✗"}</span></li>`;
    const t = r.tier, canon = a && a.ci >= 0 && key?.answers?.[qi]?.[a.ci];
    const why = t.id === "miss" ? (a?.t ? "Not on the answer list" : "No answer")
      : t.id === "eagle" ? "Nobody else thought of it!" : `${r.count} climbers gave this answer`;
    return `<li class="t-${t.id}"><span class="q">${esc(q.q)}</span><span class="a">${shown}${canon && norm(canon) !== norm(a.t) ? ` <span class="muted">(${esc(canon)})</span>` : ""}</span>
      <span class="pts">+${t.points}</span><span class="why"><span class="badge">${tierIcon(t.id)} ${t.name}</span> · ${why}</span></li>`;
  }).join("")}</ul>`;
}

function waiting(s) {
  show(`<span class="chip coral">Climb finished</span><h1>${esc(s.name)}</h1>
    <p>Your answers are in. How high you climbed depends on what everyone else says, so the heights are revealed at <strong>${esc(hhmm(day.revealAt))}</strong> on the TV and here.</p>
    <div class="total"><span class="sub">Reveal in</span><span class="big" id="cd">–</span></div>
    ${answerList(s)}`, { climb: 1 });
  const tick = () => {
    const left = day.revealAt - now();
    const el = document.getElementById("cd"); if (el) el.textContent = countdown(left);
    if (left <= 0) { clearTimers(); setTimeout(() => results(s), 4000); }
  };
  tick(); timers.push(setInterval(tick, 1000));
}

async function results(s) {
  show(`<p class="muted">Measuring your climb…</p>`, { small: true });
  let counts = null, key = null;
  for (let i = 0; i < 4 && !counts; i++) {
    try { [counts, key] = await Promise.all([api.getCounts(date), api.getKey(date)]); } catch (e) { console.error(e); }
    if (!counts) await new Promise(r => setTimeout(r, 3000));
  }
  if (!counts) return show(`<h2>Results aren't ready yet</h2><p class="muted">Try again in a minute.</p>
    <button class="btn" onclick="location.reload()">Refresh</button>`, { small: true });
  const sc = scorePlay(s, counts);
  const lm = landmark(sc.metres);
  show(`<span class="chip">${esc(s.cls)} · ${esc(day.subject)}</span><h1>${esc(s.name)}</h1>
    <div class="total"><span class="sub">You reached</span><span class="big">${fmtM(sc.metres)}</span>
      <span class="sub">${sc.metres >= TOP_METRES ? "The top of Maglić, the highest peak in Bosnia and Herzegovina" : lm ? `Higher than ${lm.name} (${fmtM(lm.m)})` : "Keep climbing – Igman is at 1,502 m"} · ${sc.total} points</span></div>
    ${answerList(s, sc, key)}
    <p class="muted">Class ranking and top climbers are on the TV. New subject tomorrow!</p>`, { climb: Math.min(1, sc.metres / TOP_METRES) });
}

boot();
