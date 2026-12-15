import { CLASSES, ROSTER_FILE_FIRST_NUMBER, QUESTIONS_PER_DAY, DEFAULT_TIMES } from "./config.js";
import { now, dateStr, at, esc, norm, buildMatcher, matchAnswer, niceDate, scorePlay, fmtM } from "./common.js";
import { api, MOCK } from "./backend.js";

const $app = document.getElementById("app");
const today = dateStr();
let me, settings;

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
  settings = await api.getSettings();
  $app.innerHTML = head(`<a class="sbtn light" href="./${MOCK ? "?mock=1" : ""}" target="_blank">Phone page</a>
      <a class="sbtn light" href="tv.html${MOCK ? "?mock=1" : ""}" target="_blank">TV page</a>
      <button class="sbtn light" id="out">Sign out</button>`) + `
    <section class="card" id="today"></section>
    <section class="card" id="test"></section>
    <section class="card" id="days"></section>
    <section class="card" id="rosters"></section>
    <section class="card" id="settings"></section>
    <section class="card" id="admins"></section>`;
  document.getElementById("out").onclick = async () => { await api.signOut(); location.reload(); };
  dayCard(today); testCard(); daysCard(); rostersCard(); settingsCard(); adminsCard();
}

// ---------------------------------------------------------------- one day (today or history)
let viewDate = today;
const canonOf = line => line.split("|")[0].trim();

async function dayCard(date = viewDate) {
  viewDate = date;
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Results and answers</h2><p class="muted">Loading…</p>`;
  const days = (await api.listDays()).sort((a, b) => b.date.localeCompare(a.date));
  const [day, plays, counts, key] = await Promise.all([api.getDay(date), api.listPlays(date).catch(() => []), api.getCounts(date), api.getKey(date)]);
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
  const byClass = {};
  scored.forEach(p => { (byClass[p.cls] ||= []).push(p.sc?.metres || 0); });
  const ranking = Object.entries(byClass).map(([c, m]) => [c, Math.round(m.reduce((a, b) => a + b, 0) / m.length), m.length]).sort((a, b) => b[1] - a[1]);

  el.innerHTML = `<h2>Results and answers</h2>
    <div class="row">${pick}<button class="sbtn light" id="rf">Refresh</button>
      <button class="sbtn light" id="edit">Edit questions and accepted answers</button></div>
    <p><strong>${esc(day.subject)}</strong>${day.test ? " <span class='pill'>test round</span>" : ""} · ${plays.length} climbers ·
      ${revealed ? "results are out" : "answers close at " + new Date(day.revealAt).toTimeString().slice(0, 5)}</p>
    ${ranking.length ? `<p>Class ranking: ${ranking.map(([c, m, n], i) => `<span class="pill">${i + 1}. ${esc(c)} ${fmtM(m)} (${n})</span>`).join(" ")}</p>` : ""}
    <div id="rej"></div>
    <details ${plays.length ? "" : "open"}><summary>All climbers (${plays.length})</summary>
    <div class="scroll"><table><thead><tr><th>Class</th><th>Name</th>${day.questions.map((q, i) => `<th>Q${i + 1}</th>`).join("")}<th>Height</th><th></th></tr></thead><tbody>
    ${scored.map((p, i) => `<tr><td>${esc(p.cls)}</td><td>${esc(p.name)}${p.done ? "" : " <span class='pill'>not finished</span>"}</td>
      ${day.questions.map((q, qi) => { const a = p.answers?.[qi]; return `<td>${a ? (a.ci >= 0 ? "✓ " : "✗ ") + esc(a.t || "–") + (a.x?.length ? `<br><span class="log">tried: ${esc(a.x.join(", "))}</span>` : "") : ""}</td>`; }).join("")}
      <td>${p.sc ? fmtM(p.sc.metres) : ""}</td><td><button class="sbtn light" data-r="${i}">Let play again</button></td></tr>`).join("")}
    </tbody></table></div></details>`;
  document.getElementById("dsel").onchange = e => dayCard(e.target.value);
  document.getElementById("rf").onclick = () => dayCard(date);
  document.getElementById("edit").onclick = () => editor(date, day, full);
  el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => {
    const p = scored[b.dataset.r];
    b.textContent = "Click again to confirm"; b.classList.add("coral");
    b.onclick = async () => { b.disabled = true; await api.resetPlay(p); dayCard(date); };
  });
  rejected(date, day, full, plays);
}

// the full answer lines (with other spellings) for each question
function lists(day, key) {
  return day.questions.map((q, qi) => (key?.full?.[qi] || key?.answers?.[qi] || []).slice());
}

// Answers students typed that were not accepted, so you can accept them with one click.
function rejected(date, day, full, plays) {
  const box = document.getElementById("rej");
  const groups = day.questions.map(() => new Map());
  plays.forEach(p => (p.answers || []).forEach((a, qi) => {
    if (!a) return;
    const seen = new Set();
    [...(a.ci < 0 && a.t ? [a.t] : []), ...(a.x || [])].forEach(t => {
      const n = norm(t); if (!n || seen.has(n)) return; seen.add(n);
      const g = groups[qi].get(n) || { text: t, who: 0 }; g.who++; groups[qi].set(n, g);
    });
  }));
  const total = groups.reduce((a, g) => a + g.size, 0);
  if (!total) { box.innerHTML = plays.length ? `<p class="muted">No rejected answers on this day.</p>` : ""; return; }
  box.innerHTML = `<h3>Answers that were not accepted (${total})</h3>
    <p class="muted">Accept one and every player who typed it gets the points, also after the results are out.</p>
    ${groups.map((g, qi) => g.size ? `<p><strong>Q${qi + 1}. ${esc(day.questions[qi].q)}</strong></p>
      <div class="scroll"><table><tbody>${[...g.values()].sort((a, b) => b.who - a.who).map((r, i) => `<tr>
        <td>${esc(r.text)}</td><td>${r.who} ${r.who === 1 ? "player" : "players"}</td>
        <td><select data-q="${qi}" data-i="${i}"><option value="-1">as a new answer</option>${full[qi].map((l, li) => `<option value="${li}">as a spelling of: ${esc(canonOf(l))}</option>`).join("")}</select></td>
        <td><button class="sbtn" data-acc="${qi}|${i}">Accept</button></td></tr>`).join("")}</tbody></table></div>` : "").join("")}`;
  box.querySelectorAll("[data-acc]").forEach(b => b.onclick = async () => {
    const [qi, i] = b.dataset.acc.split("|").map(Number);
    const row = [...groups[qi].values()].sort((a, b) => b.who - a.who)[i];
    const target = Number(box.querySelector(`select[data-q="${qi}"][data-i="${i}"]`).value);
    const nl = full.map(x => x.slice());
    if (target < 0) nl[qi].push(row.text.trim()); else nl[qi][target] += "|" + row.text.trim();
    b.disabled = true; b.textContent = "Saving…";
    await applyLists(date, day, day.questions.map(q => q.q), nl);
    dayCard(date);
  });
}

function editor(date, day, full) {
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Edit ${esc(niceDate(date))} · ${esc(day.subject)}</h2>
    <p class="muted">One accepted answer per line. Put other spellings on the same line after <code>|</code>, for example <code>JavaScript|JS</code>. The first spelling is the one shown on the TV.
    Capitals, accents, spaces, "the", plurals and small typos are already forgiven.</p>
    ${full.some(l => l.some(x => x.includes("|"))) ? "" : `<p class="notice">This day was saved before other spellings were kept. Upload the questions file again first (Questions section), so spellings like <code>JS</code> aren't lost.</p>`}
    ${day.questions.map((q, qi) => `<label>Question ${qi + 1}<input type="text" data-qt="${qi}" value="${esc(q.q)}"></label>
      <label>Accepted answers (${full[qi].length})<textarea data-qa="${qi}" rows="8" style="width:100%;font:15px/1.4 monospace">${esc(full[qi].join("\n"))}</textarea></label>`).join("")}
    <div class="row"><button class="sbtn coral" id="esave">Save</button><button class="sbtn light" id="ecancel">Cancel</button></div><p class="log" id="elog"></p>`;
  document.getElementById("ecancel").onclick = () => dayCard(date);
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
  const changed = [], n = {}, c = {};
  for (const p of plays) {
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
  }
  await api.saveAnswerLists(date, questions, key, changed, plays.length ? { n, c } : null);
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
      { answers: sk.answers, full: sk.full || sk.answers }, false);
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
        const keep = await api.countsExist(date);
        await api.importDay(date, day, key, keep);
        log.textContent += keep ? "saved (kept answers already given)\n" : "saved\n";
      }
      log.textContent += "Done.";
      daysCard(log.textContent); dayCard(viewDate);
    };
  };
}

// ---------------------------------------------------------------- class lists
async function rostersCard() {
  const el = document.getElementById("rosters");
  const sizes = await Promise.all(CLASSES.map(async c => [c, (await api.getRoster(c)).length]));
  el.innerHTML = `<h2>Class lists</h2>
    <p>Upload the class list spreadsheets (report_${ROSTER_FILE_FIRST_NUMBER}.xlsx is ${CLASSES[0]}, report_${ROSTER_FILE_FIRST_NUMBER + 1}.xlsx is ${CLASSES[1]}, and so on). Uploading a class again replaces its list.</p>
    <div class="row"><input type="file" id="rf" multiple accept=".xlsx,.xls,.csv"></div><div id="rprev"></div>
    <p>${sizes.map(([c, n]) => `<span class="pill">${c}: ${n}</span>`).join(" ")}</p>`;
  document.getElementById("rf").onchange = async e => {
    const found = [];
    for (const f of e.target.files) {
      const m = f.name.match(/report_(\d+)/i);
      const guess = m ? CLASSES[Number(m[1]) - ROSTER_FILE_FIRST_NUMBER] : CLASSES.find(c => f.name.toUpperCase().includes(c));
      const wb = /\.csv$/i.test(f.name) ? window.XLSX.read(await f.text(), { type: "string" }) : window.XLSX.read(await f.arrayBuffer());
      const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      const hdr = (rows[0] || []).map(x => String(x || "").toLowerCase());
      let col = hdr.findIndex(h => h === "name" || h === "ime" || h.includes("name"));
      if (col < 0) col = hdr.length >= 3 ? 2 : 0;
      const names = rows.slice(1).map(r => String(r[col] || "").trim().replace(/\s+/g, " ")).filter(Boolean);
      found.push({ file: f.name, cls: guess || "", names });
    }
    document.getElementById("rprev").innerHTML = `<table><thead><tr><th>File</th><th>Class</th><th>Students</th></tr></thead><tbody>
      ${found.map((x, i) => `<tr><td>${esc(x.file)}</td><td><select data-i="${i}">${["", ...CLASSES].map(c => `<option ${c === x.cls ? "selected" : ""}>${c}</option>`).join("")}</select></td>
      <td>${x.names.length}: ${esc(x.names.slice(0, 3).join(", "))}…</td></tr>`).join("")}</tbody></table>
      <div class="row"><button class="sbtn coral" id="rsave">Save class lists</button></div><p class="log" id="rlog"></p>`;
    document.querySelectorAll("#rprev select").forEach(s => s.onchange = () => found[s.dataset.i].cls = s.value);
    document.getElementById("rsave").onclick = async ev => {
      ev.target.disabled = true;
      for (const x of found) if (x.cls && x.names.length) { await api.saveRoster(x.cls, x.names); document.getElementById("rlog").textContent += `${x.cls}: ${x.names.length} saved\n`; }
      rostersCard();
    };
  };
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
