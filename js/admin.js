import { CLASSES, ROSTER_FILE_FIRST_NUMBER, QUESTIONS_PER_DAY, DEFAULT_TIMES } from "./config.js";
import { now, dateStr, at, esc, buildMatcher, niceDate, scorePlay, fmtM } from "./common.js";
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
    <section class="card" id="days"></section>
    <section class="card" id="rosters"></section>
    <section class="card" id="settings"></section>
    <section class="card" id="admins"></section>`;
  document.getElementById("out").onclick = async () => { await api.signOut(); location.reload(); };
  todayCard(); daysCard(); rostersCard(); settingsCard(); adminsCard();
}

async function todayCard() {
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Today · ${niceDate(today)}</h2><p class="muted">Loading…</p>`;
  const [day, plays, counts, key] = await Promise.all([api.getDay(today), api.listPlays(today).catch(() => []), api.getCounts(today), api.getKey(today)]);
  if (!day) { el.innerHTML = `<h2>Today · ${niceDate(today)}</h2><p>No questions for today.</p>`; return; }
  const revealed = now() >= day.revealAt;
  plays.sort((a, b) => a.cls.localeCompare(b.cls) || a.name.localeCompare(b.name));
  el.innerHTML = `<h2>Today · ${niceDate(today)} · ${esc(day.subject)}</h2>
    <p>${plays.length} climbers. ${revealed ? "Results are showing." : "Answers close at " + esc(settings.revealTime) + "."}</p>
    <div class="row"><button class="sbtn light" id="rf">Refresh</button></div>
    <div class="scroll"><table><thead><tr><th>Class</th><th>Name</th>${day.questions.map((q, i) => `<th>Q${i + 1}</th>`).join("")}<th>Height</th><th></th></tr></thead><tbody>
    ${plays.map((p, i) => {
      const s = counts ? scorePlay(p, counts) : null;
      return `<tr><td>${esc(p.cls)}</td><td>${esc(p.name)}${p.done ? "" : " <span class='pill'>not finished</span>"}</td>
      ${day.questions.map((q, qi) => { const a = p.answers?.[qi]; return `<td>${a ? (a.ci >= 0 ? "✓ " : "✗ ") + esc(a.t || "–") : ""}</td>`; }).join("")}
      <td>${s ? fmtM(s.metres) : ""}</td><td><button class="sbtn light" data-r="${i}">Let play again</button></td></tr>`;
    }).join("")}</tbody></table></div>
    <details><summary>Questions and answer lists for today</summary>${day.questions.map((q, qi) => `<p><strong>${esc(q.q)}</strong><br><span class="log">${esc((key?.answers?.[qi] || []).join(", "))}</span></p>`).join("")}</details>`;
  document.getElementById("rf").onclick = todayCard;
  el.querySelectorAll("[data-r]").forEach(b => b.onclick = async () => {
    const p = plays[b.dataset.r];
    b.textContent = "Click again to confirm"; b.classList.add("coral");
    b.onclick = async () => { b.disabled = true; await api.resetPlay(p); todayCard(); };
  });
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
        const key = { answers: Object.fromEntries(d.questions.map((q, i) => [i, q.answers.map(a => a.split("|")[0].trim())])) };
        const day = { subject: d.subject, salt, questions, openAt: at(date, settings.openTime), revealAt: at(date, settings.revealTime) };
        const keep = await api.countsExist(date);
        await api.importDay(date, day, key, keep);
        log.textContent += keep ? "saved (kept answers already given)\n" : "saved\n";
      }
      log.textContent += "Done.";
      daysCard(log.textContent); todayCard();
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
