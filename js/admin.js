import { ROSTER_FILE_FIRST_NUMBER, QUESTIONS_PER_DAY, DEFAULT_TIMES } from "./config.js";
import { now, dateStr, at, esc, norm, buildMatcher, matchAnswer, niceDate, scorePlay, fmtM, mergeCounts, teamAverages } from "./common.js";
import { api, MOCK, boardKey } from "./backend.js";

const $app = document.getElementById("app");
const today = dateStr();
let me, settings, schools = [];

const head = right => `<header><h1>RP Summit · admin${MOCK ? " <span class='pill'>test mode</span>" : ""}</h1><div class="row">${right || ""}</div></header>`;
const randSalt = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");

async function boot() {
  try { me = await api.init({ anonymous: false }); }
  catch (e) { $app.innerHTML = head() + `<p class="notice">Can't load Firebase: ${esc(e.message)}</p>`; return; }
  if (!me || me.anonymous) return signInView();
  if (await api.isAdmin()) return dashboard();
  if (!(await api.ownerExists())) return claimView();
  $app.innerHTML = head(`<button class="sbtn light" id="out">Sign out</button>`) + `<div class="card"><h2>Not an admin yet</h2>
    <p>Signed in as ${esc(me.email)}. Ask the owner to add this user id on their admin page:</p><p><code>${esc(me.uid)}</code></p></div>`;
  document.getElementById("out").onclick = async () => { await api.signOut(); location.reload(); };
}

function signInView() {
  $app.innerHTML = head() + `<div class="card"><h2>Sign in</h2><p>Use your school Google account.</p>
    <div class="row"><button class="sbtn coral" id="in">Sign in with Google</button></div><p class="log" id="err"></p></div>`;
  document.getElementById("in").onclick = async () => {
    try { me = await api.signIn(); boot(); }
    catch (e) { document.getElementById("err").textContent = e.message; }
  };
}

function claimView() {
  $app.innerHTML = head() + `<div class="card"><h2>Set up the game</h2>
    <p>Nobody owns this game yet. Signed in as <strong>${esc(me.email)}</strong>. Claim it to become the admin (you can add other teachers later).</p>
    <div class="row"><button class="sbtn coral" id="claim">Make me the owner</button></div><p class="log" id="err"></p></div>`;
  document.getElementById("claim").onclick = async () => {
    try { await api.claimOwner(); dashboard(); }
    catch (e) { document.getElementById("err").textContent = e.message; }
  };
}

// ---------------------------------------------------------------- dashboard
async function dashboard() {
  [settings, schools] = await Promise.all([api.getSettings(), api.getSchools()]);
  $app.innerHTML = head(`<a class="sbtn light" href="./${MOCK ? "?mock=1" : ""}" target="_blank">Phone page</a>
      <a class="sbtn light" href="tv.html${MOCK ? "?mock=1" : ""}" target="_blank">TV page</a>
      <button class="sbtn light" id="out">Sign out</button>`) + `
    <section class="card" id="today"></section>
    <section class="card" id="test"></section>
    <section class="card" id="days"></section>
    <section class="card" id="rosters"></section>
    <section class="card" id="schools"></section>
    <section class="card" id="settings"></section>
    <section class="card" id="admins"></section>`;
  document.getElementById("out").onclick = async () => { await api.signOut(); location.reload(); };
  dayCard(today); testCard(); daysCard(); rostersCard(); schoolsCard(); settingsCard(); adminsCard();
}

// ---------------------------------------------------------------- one day (today or history)
let viewDate = today;
const canonOf = line => line.split("|")[0].trim();

async function dayCard(date = viewDate) {
  viewDate = date;
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Results and answers</h2><p class="muted">Loading…</p>`;
  const days = (await api.listDays()).sort((a, b) => b.date.localeCompare(a.date));
  const [day, plays, boards, key] = await Promise.all([api.getDay(date), api.listPlays(date).catch(() => []), api.getBoards(date), api.getKey(date)]);
  const counts = mergeCounts(boards);
  const sname = id => { const x = schools.find(s => s.id === (id || "rpi")); return x ? (x.short || x.name) : id; };
  const pick = `<label>Day <select id="dsel">${days.map(d => `<option value="${d.date}" ${d.date === date ? "selected" : ""}>${esc(niceDate(d.date))} · ${esc(d.subject)}${d.date === today ? " (today)" : ""}</option>`).join("")}
      ${days.some(d => d.date === date) ? "" : `<option selected value="${date}">${esc(niceDate(date))} (today)</option>`}</select></label>`;
  if (!day) {
    el.innerHTML = `<h2>Results and answers</h2><div class="row">${pick}</div><p>No climb on this day.</p>`;
    document.getElementById("dsel").onchange = e => dayCard(e.target.value);
    return;
  }
  const full = lists(day, key);
  const revealed = now() >= day.revealAt;
  const scored = plays.map(p => ({ ...p, sc: counts ? scorePlay(p, counts) : null }));
  scored.sort((a, b) => (b.sc?.total || 0) - (a.sc?.total || 0) || a.cls.localeCompare(b.cls));
  const flat = scored.filter(p => p.sc).map(p => ({ ...p, school: p.school || "rpi", metres: p.sc.metres }));
  const multi = new Set(flat.map(p => p.school)).size > 1;
  const ranking = schools.map(sc => ({ sc, list: teamAverages(flat.filter(p => p.school === sc.id), p => p.cls) })).filter(x => x.list.length);
  const schoolRank = teamAverages(flat, p => p.school);

  el.innerHTML = `<h2>Results and answers</h2>
    <div class="row">${pick}<button class="sbtn light" id="dref">Refresh</button>
      <button class="sbtn light" id="edit">Edit questions and accepted answers</button></div>
    <p><strong>${esc(day.subject)}</strong>${day.test ? " <span class='pill'>test round</span>" : ""} · ${plays.length} climbers ·
      ${revealed ? "results are out" : "answers close at " + new Date(day.revealAt).toTimeString().slice(0, 5)}</p>
    ${multi ? `<p>Schools: ${schoolRank.map((x, i) => `<span class="pill">${i + 1}. ${esc(sname(x.key))} ${fmtM(x.avg)} (${x.n})</span>`).join(" ")}</p>` : ""}
    ${ranking.map(r => `<p>${esc(r.sc.short || r.sc.name)} classes: ${r.list.map((x, i) => `<span class="pill">${i + 1}. ${esc(x.key)} ${fmtM(x.avg)} (${x.n})</span>`).join(" ")}</p>`).join("")}
    <div id="rej"></div>
    <details ${plays.length ? "" : "open"}><summary>All climbers (${plays.length})</summary>
    <div class="scroll"><table><thead><tr><th>School</th><th>Class</th><th>Name</th>${day.questions.map((q, i) => `<th>Q${i + 1}</th>`).join("")}<th>Height</th><th></th></tr></thead><tbody>
    ${scored.map((p, i) => `<tr><td>${esc(sname(p.school))}</td><td>${esc(p.cls)}</td><td>${esc(p.name)}${p.done ? "" : " <span class='pill'>not finished</span>"}</td>
      ${day.questions.map((q, qi) => { const a = p.answers?.[qi]; return `<td>${a ? (a.ci >= 0 ? "✓ " : "✗ ") + esc(a.t || "–") + (a.x?.length ? `<br><span class="log">tried: ${esc(a.x.join(", "))}</span>` : "") : ""}</td>`; }).join("")}
      <td>${p.sc ? fmtM(p.sc.metres) : ""}</td><td><button class="sbtn light" data-r="${i}">Let play again</button></td></tr>`).join("")}
    </tbody></table></div></details>`;
  document.getElementById("dsel").onchange = e => dayCard(e.target.value);
  document.getElementById("dref").onclick = () => dayCard(date);
  document.getElementById("edit").onclick = () => editor(date, day, full);
  el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => {
    const p = scored[b.dataset.r];
    b.textContent = "Click again to confirm"; b.classList.add("coral");
    b.onclick = async () => { b.disabled = true; await api.resetPlay(p); dayCard(date); };
  });
  await rejected(date, day, full, plays);
}

// the full answer lines (with other spellings) for each question
function lists(day, key) {
  return day.questions.map((q, qi) => (key?.full?.[qi] || key?.answers?.[qi] || []).slice());
}

// Answers students typed that were not accepted, so you can accept them with one click.
// how many single-letter changes turn a into b (for "closest answer" suggestions)
function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
function closest(text, lines) {
  const n = norm(text); let best = -1, bd = Infinity;
  lines.forEach((l, i) => l.split("|").forEach(x => { const d = lev(n, norm(x)); if (d < bd) { bd = d; best = i; } }));
  return bd <= Math.max(2, Math.floor(n.length / 3)) ? best : -1;
}

async function rejected(date, day, full, plays) {
  const box = document.getElementById("rej");
  box.innerHTML = `<p class="muted">Checking the answers that were not accepted…</p>`;
  const groups = day.questions.map(() => new Map());
  const accepted = new Map();   // answers that match the list now are left out
  const ok = async (qi, n, t) => {
    const k = qi + "|" + n;
    if (!accepted.has(k)) accepted.set(k, (await matchAnswer(day.questions[qi], day.salt, t)) >= 0);
    return accepted.get(k);
  };
  for (const p of plays) for (const [qi, a] of (p.answers || []).entries()) {
    if (!a) continue;
    const seen = new Set();
    for (const t of [...(a.ci < 0 && a.t ? [a.t] : []), ...(a.x || [])]) {
      const n = norm(t); if (!n || seen.has(n)) continue; seen.add(n);
      if (await ok(qi, n, t)) continue;
      const g = groups[qi].get(n) || { text: t, who: 0 }; g.who++; groups[qi].set(n, g);
    }
  }
  const total = groups.reduce((a, g) => a + g.size, 0);
  if (!total) { box.innerHTML = plays.length ? `<p class="muted">No rejected answers on this day.</p>` : ""; return; }
  const live = now() < day.revealAt;
  box.innerHTML = `<h3>Answers that were not accepted (${total})</h3>
    <p class="muted">Accept one and every player who typed it gets the points, also after the results are out. The closest existing answer is already picked in the list when there is one.</p>
    ${live ? `<p class="notice">Students are still playing. Accepting now works, but it's safest after ${new Date(day.revealAt).toTimeString().slice(0, 5)}, when answers close.</p>` : ""}
    ${groups.map((g, qi) => g.size ? `<p><strong>Q${qi + 1}. ${esc(day.questions[qi].q)}</strong></p>
      <div class="scroll"><table><tbody>${[...g.values()].sort((a, b) => b.who - a.who).map((r, i) => `<tr>
        <td>${esc(r.text)}</td><td>${r.who} ${r.who === 1 ? "player" : "players"}</td>
        <td><select data-q="${qi}" data-i="${i}">${(() => { const c = closest(r.text, full[qi]); return `<option value="-1">as a new answer</option>${full[qi].map((l, li) => `<option value="${li}" ${li === c ? "selected" : ""}>as a spelling of: ${esc(canonOf(l))}</option>`).join("")}`; })()}</select></td>
        <td><button class="sbtn" data-acc="${qi}|${i}">Accept</button></td></tr>`).join("")}</tbody></table></div>` : "").join("")}`;
  box.querySelectorAll("[data-acc]").forEach(b => b.onclick = async () => {
    const [qi, i] = b.dataset.acc.split("|").map(Number);
    const row = [...groups[qi].values()].sort((a, b) => b.who - a.who)[i];
    const target = Number(box.querySelector(`select[data-q="${qi}"][data-i="${i}"]`).value);
    const nl = full.map(x => x.slice());
    if (target < 0) nl[qi].push(row.text.trim()); else nl[qi][target] += "|" + row.text.trim();
    b.disabled = true; b.textContent = "Saving…";
    await applyLists(date, day, day.questions.map(q => q.q), nl);
    await dayCard(date);
    const note = document.createElement("p"); note.className = "notice";
    note.textContent = `Accepted "${row.text.trim()}"${target < 0 ? " as a new answer" : ` as a spelling of ${canonOf(full[qi][target])}`}. Everyone who typed it now has the points.`;
    document.getElementById("rej")?.prepend(note);
  });
}

function editor(date, day, full) {
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Edit ${esc(niceDate(date))} · ${esc(day.subject)}</h2>
    <p class="muted">One accepted answer per line. Put other spellings on the same line after <code>|</code>, for example <code>JavaScript|JS</code>. The first spelling is the one shown on the TV.
    Capitals, accents, spaces, "the", plurals and small typos are already forgiven.</p>
    ${full.some(l => l.some(x => x.includes("|"))) ? "" : `<p class="notice">This day was saved before other spellings were kept. Upload the questions file again first (Questions section), so spellings like <code>JS</code> aren't lost.</p>`}
    <div class="row"><button class="sbtn light" id="eopen">Open all</button><button class="sbtn light" id="eclose">Close all</button></div>
    ${day.questions.map((q, qi) => `<details class="qbox" style="border:1px solid #d5e1e3;border-radius:10px;padding:8px 12px;margin:8px 0">
      <summary style="cursor:pointer;font-weight:600">Question ${qi + 1}: ${esc(q.q)} <span class="muted" style="font-weight:400">· ${full[qi].length} answers</span></summary>
      <label>Question text<input type="text" data-qt="${qi}" value="${esc(q.q)}"></label>
      <label>Accepted answers (${full[qi].length})<textarea data-qa="${qi}" rows="12" style="width:100%;font:15px/1.4 monospace">${esc(full[qi].join("\n"))}</textarea></label></details>`).join("")}
    <div class="row"><button class="sbtn coral" id="esave">Save</button><button class="sbtn light" id="ecancel">Cancel</button></div><p class="log" id="elog"></p>`;
  document.getElementById("ecancel").onclick = () => dayCard(date);
  document.getElementById("eopen").onclick = () => el.querySelectorAll(".qbox").forEach(d => d.open = true);
  document.getElementById("eclose").onclick = () => el.querySelectorAll(".qbox").forEach(d => d.open = false);
  document.getElementById("esave").onclick = async e => {
    e.target.disabled = true; document.getElementById("elog").textContent = "Saving and re-checking every player's answers…";
    const texts = day.questions.map((q, qi) => el.querySelector(`[data-qt="${qi}"]`).value.trim() || q.q);
    const nl = day.questions.map((q, qi) => el.querySelector(`[data-qa="${qi}"]`).value.split("\n").map(x => x.trim()).filter(Boolean));
    await applyLists(date, day, texts, nl);
    dayCard(date);
  };
}

// Save new answer lists, re-check every player's answers (including their rejected tries) and recount rarity.
async function applyLists(date, day, texts, full) {
  const questions = [];
  for (let qi = 0; qi < full.length; qi++) questions.push({ q: texts[qi], ...(await buildMatcher(full[qi], day.salt)) });
  const key = { answers: Object.fromEntries(full.map((l, i) => [i, l.map(canonOf)])), full: Object.fromEntries(full.map((l, i) => [i, l])) };
  const plays = await api.listPlays(date).catch(() => []);
  const changed = [], shards = {}, legacy = { n: {}, c: {} };
  let hasLegacy = false;
  for (const p of plays) {
    const sh = p.school ? (shards[p.school] ||= { n: {}, c: {}, b: {} }) : (hasLegacy = true, legacy);
    const { n, c } = sh;
    let dirty = false;
    const answers = [];
    for (let qi = 0; qi < (p.answers || []).length; qi++) {
      const a = p.answers[qi];
      if (!a) { answers.push(a); continue; }
      let best = { ...a, ci: -1 };
      for (const t of [a.t, ...(a.x || [])].filter(Boolean)) {
        const ci = await matchAnswer(questions[qi], day.salt, t);
        if (ci >= 0) { best = { ...a, t, ci }; break; }
      }
      if (best.ci !== a.ci || best.t !== a.t) dirty = true;
      answers.push(best);
      n[qi] = (n[qi] || 0) + 1;
      if (best.ci >= 0) { c[qi] ||= {}; c[qi][best.ci] = (c[qi][best.ci] || 0) + 1; }
    }
    if (dirty) changed.push({ id: p.id, answers });
    if (p.school && answers.length) sh.b[boardKey(p.cls, p.name)] = { n: p.name, k: p.cls, a: answers.map(x => x ? x.ci : -1), t: Math.round(answers.reduce((s, x) => s + (x?.s || 0), 0) * 10) / 10 };
  }
  await api.saveAnswerLists(date, questions, key, changed, { shards, legacy: hasLegacy ? legacy : null });
}

// ---------------------------------------------------------------- test round
async function testCard() {
  const el = document.getElementById("test");
  const day = await api.getDay(today);
  if (day && !day.test) {
    el.innerHTML = `<h2>Test round</h2><p>Today already has a real climb (${esc(day.subject)}), so a test round can't run today. Use the practice version instead: it works only in your own browser and doesn't touch real data.</p>
      <div class="row"><a class="sbtn light" href="admin.html?mock=1" target="_blank">Open practice admin</a></div>`;
    return;
  }
  if (day?.test) {
    el.innerHTML = `<h2>Test round</h2><p>A test round is running: <strong>${esc(day.subject)}</strong>, results at ${new Date(day.revealAt).toTimeString().slice(0, 5)}. Play it on any phone with the normal link or QR code.</p>
      <div class="row"><button class="sbtn coral" id="tend">End the test and delete its answers</button></div>`;
    document.getElementById("tend").onclick = async e => {
      e.target.disabled = true;
      for (const p of await api.listPlays(today)) await api.resetPlay(p);
      await api.deleteDay(today); testCard(); dayCard(today); daysCard();
    };
    return;
  }
  const days = (await api.listDays()).filter(d => !d.test).sort((a, b) => a.date.localeCompare(b.date));
  el.innerHTML = `<h2>Test round</h2>
    <p>Try the whole game for real (phones, TV and results) on a day without a climb. It uses the questions of the day you choose, and you can delete it afterwards.</p>
    <div class="row"><label>Questions from<select id="tsrc">${days.map(d => `<option value="${d.date}">${esc(niceDate(d.date))} · ${esc(d.subject)}</option>`).join("")}</select></label>
      <label>Results after<select id="tmin">${[2, 3, 5, 10, 15, 30].map(m => `<option ${m === 5 ? "selected" : ""} value="${m}">${m} minutes</option>`).join("")}</select></label>
      <button class="sbtn coral" id="tgo">Start test round now</button></div>`;
  document.getElementById("tgo").onclick = async e => {
    e.target.disabled = true;
    const src = document.getElementById("tsrc").value, mins = Number(document.getElementById("tmin").value);
    const [sd, sk] = await Promise.all([api.getDay(src), api.getKey(src)]);
    const t = now();
    await api.importDay(today, { subject: "Test · " + sd.subject, salt: sd.salt, questions: sd.questions, openAt: t - 60000, revealAt: t + mins * 60000, test: true },
      { answers: sk.answers, full: sk.full || sk.answers });
    testCard(); dayCard(today);
  };
}

// ---------------------------------------------------------------- questions
async function daysCard(msg = "") {
  const el = document.getElementById("days");
  const days = (await api.listDays()).sort((a, b) => a.date.localeCompare(b.date));
  el.innerHTML = `<h2>Questions</h2>
    <p>Upload a questions file (.json). Each day has a subject and ${QUESTIONS_PER_DAY} questions; each answer line can list other spellings after a <code>|</code>.</p>
    <div class="row"><input type="file" id="qf" accept=".json,application/json"></div>
    <div id="qprev">${msg ? `<p class="log" id="qdone">${esc(msg)}</p>` : ""}</div>
    <div class="scroll"><table><thead><tr><th>Date</th><th>Subject</th><th>Questions</th><th>Times</th><th></th></tr></thead><tbody>
    ${days.map(d => `<tr><td>${esc(niceDate(d.date))}<br><span class="muted">${d.date}</span></td><td>${esc(d.subject)}</td>
      <td>${d.questions.map(q => esc(q.q)).join("<br>")}</td>
      <td>${new Date(d.openAt).toTimeString().slice(0, 5)}–${new Date(d.revealAt).toTimeString().slice(0, 5)}</td>
      <td>${d.date >= today ? `<button class="sbtn light" data-del="${d.date}">Delete</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="5">No days yet.</td></tr>`}
    </tbody></table></div>`;
  el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    b.textContent = "Click again to delete"; b.classList.add("coral");
    b.onclick = async () => { await api.deleteDay(b.dataset.del); daysCard(); };
  });
  document.getElementById("qf").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { return (document.getElementById("qprev").innerHTML = `<p class="notice">That file isn't valid JSON.</p>`); }
    const list = Object.entries(data.days || {}).sort();
    const bad = list.filter(([, d]) => !d.subject || (d.questions || []).length !== QUESTIONS_PER_DAY);
    document.getElementById("qprev").innerHTML = `<p>${list.length} days found${bad.length ? `; <strong>${bad.length} skipped</strong> (need a subject and ${QUESTIONS_PER_DAY} questions)` : ""}:
      ${list.map(([d, x]) => `${esc(d)} ${esc(x.subject)}`).join(", ")}</p>
      <div class="row"><button class="sbtn coral" id="qsave">Save these days</button></div><p class="log" id="qlog"></p>`;
    document.getElementById("qsave").onclick = async ev => {
      ev.target.disabled = true;
      const log = document.getElementById("qlog");
      for (const [date, d] of list) {
        if (bad.some(([b]) => b === date)) continue;
        log.textContent += `${date} ${d.subject}… `;
        const salt = randSalt();
        const questions = [];
        for (const q of d.questions) questions.push({ q: q.q, ...(await buildMatcher(q.answers, salt)) });
        const key = { answers: Object.fromEntries(d.questions.map((q, i) => [i, q.answers.map(a => a.split("|")[0].trim())])), full: Object.fromEntries(d.questions.map((q, i) => [i, q.answers])) };
        const day = { subject: d.subject, salt, questions, openAt: at(date, settings.openTime), revealAt: at(date, settings.revealTime) };
        await api.importDay(date, day, key);
        const already = await api.listPlays(date).catch(() => []);
        if (already.length) await applyLists(date, day, d.questions.map(q => q.q), d.questions.map(q => q.answers));
        log.textContent += already.length ? `saved (re-checked ${already.length} players' answers)\n` : "saved\n";
      }
      log.textContent += "Done.";
      daysCard(log.textContent); dayCard(viewDate);
    };
  };
}

// ---------------------------------------------------------------- class lists
let rosterSchool = null;
async function rostersCard() {
  const el = document.getElementById("rosters");
  rosterSchool = schools.find(s => s.id === rosterSchool?.id) || schools[0];
  const sch = rosterSchool;
  const sizes = await Promise.all(sch.classes.map(async c => [c, (await api.getRoster(sch.id, c)).length]));
  el.innerHTML = `<h2>Class lists</h2>
    <div class="row"><label>School <select id="rsch">${schools.map(s => `<option value="${esc(s.id)}" ${s.id === sch.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label></div>
    <p>Click a class to see, change, add or remove names (one per line). Students see the names exactly as written here.</p>
    <div class="row">${sizes.map(([c, n]) => `<button class="sbtn ${n ? "light" : "coral"}" data-cls="${esc(c)}">${esc(c)} · ${n}</button>`).join("")}</div>
    <div id="redit"></div>
    <details><summary>Upload spreadsheets instead</summary>
      <p>Choose one or more files (.xlsx, .xls or .csv), one file per class, with the names in a column called "Name" or in the first column${sch.id === "rpi" ? ` (report_${ROSTER_FILE_FIRST_NUMBER}.xlsx is 1A, report_${ROSTER_FILE_FIRST_NUMBER + 1}.xlsx is 1B, and so on)` : ""}. Uploading a class again replaces its list.</p>
      <div class="row"><input type="file" id="rf" multiple accept=".xlsx,.xls,.csv"></div><div id="rprev"></div></details>`;
  document.getElementById("rsch").onchange = e => { rosterSchool = schools.find(s => s.id === e.target.value); rostersCard(); };
  el.querySelectorAll("[data-cls]").forEach(b => b.onclick = () => rosterEditor(sch, b.dataset.cls));
  document.getElementById("rf").onchange = async e => {
    const found = [];
    const prev = document.getElementById("rprev");
    prev.innerHTML = `<p class="muted">Reading ${e.target.files.length} file(s)…</p>`;
    try { for (const f of e.target.files) {
      const m = f.name.match(/report_(\d+)/i);
      const guess = m && sch.id === "rpi" ? sch.classes[Number(m[1]) - ROSTER_FILE_FIRST_NUMBER] : sch.classes.find(c => new RegExp(`(^|[^A-Z0-9])${c}([^A-Z0-9]|$)`, "i").test(f.name));
      const wb = /\.csv$/i.test(f.name) ? window.XLSX.read(await f.text(), { type: "string" }) : window.XLSX.read(await f.arrayBuffer());
      const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      const hdr = (rows[0] || []).map(x => String(x || "").toLowerCase());
      let col = hdr.findIndex(h => h === "name" || h === "ime" || h.includes("name") || h.includes("ime i prezime") || h.includes("učenik") || h.includes("ucenik"));
      const hasHeader = col >= 0;
      if (col < 0) col = hdr.length >= 3 && sch.id === "rpi" ? 2 : 0;
      const names = rows.slice(hasHeader || sch.id === "rpi" ? 1 : 0).map(r => String(r[col] ?? "").trim().replace(/\s+/g, " ")).filter(x => x && !/^\d+$/.test(x));
      found.push({ file: f.name, cls: guess || "", names });
    } } catch (err) {
      console.error(err);
      prev.innerHTML = `<p class="notice">Couldn't read that file (${esc(err.message)}). Save it as .xlsx in Excel and try again, or paste the names instead.</p>`;
      return;
    }
    if (!found.some(x => x.names.length)) { prev.innerHTML = `<p class="notice">No names found. The names must be in a column with the heading "Name" (or in the first column).</p>`; return; }
    prev.innerHTML = `<p><strong>Check the class for each file, then click Save.</strong></p><table><thead><tr><th>File</th><th>Class</th><th>Students</th></tr></thead><tbody>
      ${found.map((x, i) => `<tr><td>${esc(x.file)}</td><td><select data-i="${i}">${["", ...sch.classes].map(c => `<option ${c === x.cls ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></td>
      <td>${x.names.length}: ${esc(x.names.slice(0, 3).join(", "))}…</td></tr>`).join("")}</tbody></table>
      <div class="row"><button class="sbtn coral" id="rsave">Save these class lists</button></div><p class="log" id="rlog"></p>`;
    document.querySelectorAll("#rprev select").forEach(s => s.onchange = () => found[s.dataset.i].cls = s.value);
    document.getElementById("rsave").onclick = async ev => {
      ev.target.disabled = true;
      for (const x of found) if (x.cls && x.names.length) { await api.saveRoster(sch.id, x.cls, x.names); document.getElementById("rlog").textContent += `${x.cls}: ${x.names.length} saved\n`; }
      rostersCard();
    };
  };
}

async function rosterEditor(sch, cls) {
  const box = document.getElementById("redit");
  const names = await api.getRoster(sch.id, cls);
  box.innerHTML = `<h3>${esc(sch.short || sch.name)} · ${esc(cls)}</h3>
    <label>Names, one per line (you can paste a column from a spreadsheet)
      <textarea id="rnames" rows="14" style="width:100%;font:15px/1.5 inherit">${esc(names.join("\n"))}</textarea></label>
    <div class="row"><button class="sbtn coral" id="rok">Save ${esc(cls)}</button><button class="sbtn light" id="rno">Close</button><span class="log" id="rcount"></span></div>`;
  const ta = document.getElementById("rnames"), cnt = document.getElementById("rcount");
  const clean = () => [...new Set(ta.value.split("\n").map(x => x.trim().replace(/\s+/g, " ")).filter(Boolean))];
  const upd = () => cnt.textContent = `${clean().length} names`;
  ta.oninput = upd; upd();
  document.getElementById("rno").onclick = () => box.innerHTML = "";
  document.getElementById("rok").onclick = async e => {
    e.target.disabled = true;
    await api.saveRoster(sch.id, cls, clean());
    await rostersCard();
    rosterEditor(sch, cls);
  };
  ta.focus();
}

// ---------------------------------------------------------------- schools
function schoolsCard() {
  const el = document.getElementById("schools");
  const base = location.href.replace(/admin\.html.*$/, "");
  el.innerHTML = `<h2>Schools</h2>
    <p>Each school has its own classes, class lists, Staff team and TV link. Everyone answers the same questions, and rarity counts all schools together.</p>
    <div class="scroll"><table><thead><tr><th>School</th><th>Short name (TV)</th><th>Classes (comma separated)</th><th>Links</th><th></th></tr></thead><tbody>
    ${schools.map((s, i) => `<tr><td><input type="text" data-f="name" data-i="${i}" value="${esc(s.name)}" size="34"><br><span class="log">id: ${esc(s.id)}</span></td>
      <td><input type="text" data-f="short" data-i="${i}" value="${esc(s.short || "")}" size="16"></td>
      <td><input type="text" data-f="classes" data-i="${i}" value="${esc(s.classes.join(", "))}" size="30"></td>
      <td class="log">TV app URL:<br><code>${esc(base)}tv.html?school=${esc(s.id)}</code><br>Phone link:<br><code>${esc(base)}?s=${esc(s.id)}</code></td>
      <td>${schools.length > 1 ? `<button class="sbtn light" data-rm="${i}">Remove</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>
    <div class="row"><button class="sbtn" id="ssch">Save schools</button><button class="sbtn light" id="addsch">Add a school</button></div>
    <p class="log" id="schlog"></p>`;
  const read = () => schools.map((s, i) => ({
    ...s,
    name: el.querySelector(`[data-f="name"][data-i="${i}"]`).value.trim() || s.name,
    short: el.querySelector(`[data-f="short"][data-i="${i}"]`).value.trim(),
    classes: [...new Set(el.querySelector(`[data-f="classes"][data-i="${i}"]`).value.split(",").map(x => x.trim().toUpperCase()).filter(Boolean))]
  }));
  document.getElementById("ssch").onclick = async () => {
    schools = read();
    await api.saveSchools(schools);
    schoolsCard(); rostersCard();
    document.getElementById("schlog").textContent = "Saved.";
  };
  document.getElementById("addsch").onclick = () => {
    schools = read();
    const name = "New school";
    let id = "s" + (schools.length + 1); while (schools.some(s => s.id === id)) id += "x";
    schools.push({ id, name, short: "", classes: ["1A", "1B"] });
    schoolsCard();
    document.getElementById("schlog").textContent = "Fill in the new school and click Save schools.";
  };
  el.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => {
    b.textContent = "Click again to remove"; b.classList.add("coral");
    b.onclick = async () => { schools = read().filter((s, i) => i !== Number(b.dataset.rm)); await api.saveSchools(schools); schoolsCard(); rostersCard(); };
  });
}

// ---------------------------------------------------------------- settings
function settingsCard() {
  const el = document.getElementById("settings");
  el.innerHTML = `<h2>Times</h2>
    <div class="row">
      <label>Phones can play from<input type="time" id="t1" value="${settings.openTime}"></label>
      <label>Answers close and results show<input type="time" id="t2" value="${settings.revealTime}"></label>
      <label>TV results take over until<input type="time" id="t3" value="${settings.endTime}"></label>
    </div>
    <div class="row"><button class="sbtn" id="ssave">Save times</button></div>
    <p class="log" id="slog">The TV app uses its own copy of the takeover times (config.js in school-tv-display).</p>`;
  document.getElementById("ssave").onclick = async () => {
    settings = { openTime: document.getElementById("t1").value || DEFAULT_TIMES.openTime, revealTime: document.getElementById("t2").value || DEFAULT_TIMES.revealTime, endTime: document.getElementById("t3").value || DEFAULT_TIMES.endTime };
    await api.saveSettings(settings);
    const days = (await api.listDays()).filter(d => d.date >= today);
    for (const d of days) await api.updateTimes(d.date, at(d.date, settings.openTime), at(d.date, settings.revealTime));
    document.getElementById("slog").textContent = `Saved. ${days.length} upcoming days updated.`;
    daysCard();
  };
}

function adminsCard() {
  const el = document.getElementById("admins");
  el.innerHTML = `<h2>Other admins</h2>
    <p>Your user id: <code>${esc(me.uid)}</code>. A colleague signs in here first, then sends you the id shown on their screen.</p>
    <div class="row"><input type="text" id="au" placeholder="Their user id" size="34"><input type="text" id="an" placeholder="Their name (note)"><button class="sbtn" id="aadd">Add admin</button></div>
    <p class="log" id="alog"></p>`;
  document.getElementById("aadd").onclick = async () => {
    const uid = document.getElementById("au").value.trim(); if (!uid) return;
    await api.addAdmin(uid, document.getElementById("an").value.trim());
    document.getElementById("alog").textContent = "Added.";
  };
}

boot();
