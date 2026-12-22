import { ROSTER_FILE_FIRST_NUMBER, QUESTIONS_PER_DAY, DEFAULT_TIMES, teamsOf, STAFF } from "./config.js";
import { now, dateStr, at, esc, norm, buildMatcher, matchAnswer, niceDate, scorePlay, fmtM, mergeCounts, teamAverages, rankPlayers, withGoal } from "./common.js";
import { api, MOCK, boardKey } from "./backend.js";
import { DEFAULT_SEASON, emptySeason, addDay, rankSeasonPlayers, rankSeasonClasses, currentStreak, BADGES } from "./season.js";

const $app = document.getElementById("app");
const today = dateStr();
let me, settings, schools = [], joinCode = "", sizes = {};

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
  try { joinCode = await api.ensureJoinCode(); } catch (e) { console.error(e); }
  await countClasses().catch(console.error);
  $app.innerHTML = head(`<a class="sbtn light" href="./?c=${encodeURIComponent(joinCode)}${MOCK ? "&mock=1" : ""}" target="_blank">Phone page</a>
      <a class="sbtn light" href="tv.html?code=${encodeURIComponent(joinCode)}${MOCK ? "&mock=1" : ""}" target="_blank">TV page</a>
      <button class="sbtn light" id="out">Sign out</button>`) + `
    <section class="card" id="today"></section>
    <section class="card" id="season"></section>
    <section class="card" id="suggest"></section>
    <section class="card" id="test"></section>
    <section class="card" id="days"></section>
    <section class="card" id="rosters"></section>
    <section class="card" id="names"></section>
    <section class="card" id="schools"></section>
    <section class="card" id="settings"></section>
    <section class="card" id="reminders"></section>
    <section class="card" id="admins"></section>`;
  document.getElementById("out").onclick = async () => { await api.signOut(); location.reload(); };
  dayCard(today); seasonCard(true); suggestCard(); testCard(); daysCard(); rostersCard(); namesCard(); schoolsCard(); settingsCard(); remindersCard(); adminsCard();
}

// How many students each class has (for the class goal), kept in one public record without names
async function countClasses() {
  const old = await api.getSizes(), map = {};
  await Promise.all(schools.flatMap(s => s.classes.map(async c => { const n = (await api.getRoster(s.id, c)).length; if (n) map[`${s.id}|${c}`] = n; })));
  sizes = map;
  const flat = m => JSON.stringify(Object.entries(m).sort());
  if (flat(old) !== flat(map)) await api.saveSizes(map);
}

// ---------------------------------------------------------------- names and school code
function namesCard() {
  const el = document.getElementById("names"), base = location.href.replace(/admin\.html.*$/, "");
  el.innerHTML = `<h2>Names and school code</h2>
    <p>School code: <strong style="font-size:1.4em;letter-spacing:.08em">${esc(joinCode)}</strong><br>
      Phones and TVs need it once before they can see any student names. The TV's QR code includes it, so most students never type it. Tell it only to people from school.</p>
    <div class="row"><button class="sbtn light" id="ncode">New school code</button><span class="log" id="nlog"></span></div>
    <details id="nlist"><summary>Whose phone is it? Find a student's code or release a name</summary><p class="muted">Loading…</p></details>`;
  document.getElementById("ncode").onclick = e => {
    e.target.textContent = "Click again: TVs then need the new code"; e.target.classList.add("coral");
    e.target.onclick = async () => { e.target.disabled = true; joinCode = await api.changeJoinCode(); namesCard(); schoolsCard(); document.getElementById("nlog").textContent = "New code saved. Phones that are already in stay in. Update the TV links (Schools section)."; };
  };
  const box = document.getElementById("nlist");
  box.ontoggle = async () => {
    if (!box.open || box.dataset.ready) return; box.dataset.ready = 1;
    const list = (await api.listNames()).sort((a, b) => a.school.localeCompare(b.school) || a.cls.localeCompare(b.cls) || a.name.localeCompare(b.name));
    const sname = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
    box.innerHTML = `<summary>Whose phone is it? Find a student's code or release a name (${list.length})</summary>
      <p class="muted">Forgot the code or got a new phone? Give the student their code. Somebody took the wrong name? Release it, and the right student can choose it again. Season points stay with the name.</p>
      <label>Search <input type="text" id="nq" placeholder="Name or class"></label><div class="scroll"><table><tbody id="nrows"></tbody></table></div>`;
    const draw = () => {
      const q = norm(document.getElementById("nq").value);
      const hit = list.filter(c => !c.gone && norm(c.name + c.cls).includes(q)).slice(0, 60);
      document.getElementById("nrows").innerHTML = hit.map(c => `<tr><td>${esc(c.name)}</td><td>${esc(sname(c.school))} ${esc(c.cls)}</td><td>Code <b>${esc(c.pin)}</b></td><td><button class="sbtn light" data-id="${esc(c.id)}">Release name</button></td></tr>`).join("") || `<tr><td>Nobody found.</td></tr>`;
      box.querySelectorAll("[data-id]").forEach(b => b.onclick = () => {
        b.textContent = "Click again to release"; b.classList.add("coral");
        b.onclick = async () => { b.disabled = true; const c = list.find(x => x.id === b.dataset.id); await api.releaseName(c); c.gone = true; draw(); };
      });
    };
    document.getElementById("nq").oninput = draw; draw();
  };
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
  const ranking = schools.map(sc => ({ sc, list: withGoal(teamAverages(flat.filter(p => p.school === sc.id), p => p.cls), sc.id, sizes) })).filter(x => x.list.length);
  const schoolRank = teamAverages(flat, p => p.school);

  el.innerHTML = `<h2>Results and answers</h2>
    <div class="row">${pick}<button class="sbtn light" id="dref">Refresh</button>
      <button class="sbtn light" id="edit">Edit questions and accepted answers</button>
      <button class="sbtn light" id="xday">Download this day (Excel)</button><button class="sbtn light" id="xweek">Download this week (Excel)</button></div>
    <p><strong>${esc(day.subject)}</strong>${day.test ? " <span class='pill'>test round</span>" : ""} · ${plays.length} climbers ·
      ${revealed ? "results are out" : "answers close at " + new Date(day.revealAt).toTimeString().slice(0, 5)}</p>
    ${multi ? `<p>Schools: ${schoolRank.map((x, i) => `<span class="pill">${i + 1}. ${esc(sname(x.key))} ${fmtM(x.avg)} (${x.n})</span>`).join(" ")}</p>` : ""}
    ${ranking.map(r => `<p>${esc(r.sc.short || r.sc.name)} classes: ${r.list.map((x, i) => `<span class="pill">${i + 1}. ${esc(x.key)} ${fmtM(x.avg)} (${x.n})${x.goal ? " ★" : ""}</span>`).join(" ")}</p>`).join("")}
    ${ranking.some(r => r.list.some(x => x.goal)) ? `<p class="muted">★ class goal reached (70% of the class climbed): +100 m included.</p>` : ""}
    ${(() => { const m = boardGaps(plays, boards, day); return m.length ? `<div class="notice" id="gaps"><strong>${m.length} ${m.length === 1 ? "climber is" : "climbers are"} missing or out of date in the results</strong>
      (${m.slice(0, 6).map(p => esc(p.name)).join(", ")}${m.length > 6 ? "…" : ""}). Their phones show no ranking and the TV leaves them out.
      <div class="row"><button class="sbtn" id="repair">Repair the results</button></div></div>` : ""; })()}
    <div id="turn"></div>
    <div id="ratings"></div>
    <div id="rej"></div>
    <div id="flags"></div>
    <details ${plays.length ? "" : "open"}><summary>All climbers (${plays.length})</summary>
    <div class="scroll"><table><thead><tr><th>School</th><th>Class</th><th>Name</th>${day.questions.map((q, i) => `<th>Q${i + 1}</th>`).join("")}<th>Height</th><th></th></tr></thead><tbody>
    ${scored.map((p, i) => `<tr><td>${esc(sname(p.school))}</td><td>${esc(p.cls)}</td><td>${esc(p.name)}${p.done ? "" : " <span class='pill'>not finished</span>"}</td>
      ${day.questions.map((q, qi) => { const a = p.answers?.[qi]; return `<td>${a ? (a.ci >= 0 ? "✓ " : "✗ ") + esc(a.t || "–") + (a.x?.length ? `<br><span class="log">tried: ${esc(a.x.join(", "))}</span>` : "") : ""}</td>`; }).join("")}
      <td>${p.sc ? fmtM(p.sc.metres) : ""}</td><td><button class="sbtn light" data-r="${i}">Let play again</button></td></tr>`).join("")}
    </tbody></table></div></details>`;
  document.getElementById("dsel").onchange = e => dayCard(e.target.value);
  document.getElementById("dref").onclick = () => dayCard(date);
  document.getElementById("edit").onclick = () => editor(date, day, full, key?.fact || "");
  el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => {
    const p = scored[b.dataset.r];
    b.textContent = "Click again to confirm"; b.classList.add("coral");
    b.onclick = async () => {
      b.disabled = true;
      let msg = `${p.name} (${p.cls}) can climb again today. Ask them to close the game and open it again.`;
      if (now() >= day.revealAt) msg = `${p.name}'s climb was deleted, but answers are closed for this day, so they can't climb again.`;
      try { await api.resetPlay(p); } catch (e) { console.error(e); msg = `That didn't work (${e.code || e.message}). Try again.`; }
      await dayCard(date);
      document.querySelector("#today h2").insertAdjacentHTML("afterend", `<p class="notice" id="resetmsg">${esc(msg)}</p>`);
    };
  });
  const rep = document.getElementById("repair");
  if (rep) rep.onclick = async () => {
    rep.disabled = true; rep.textContent = "Repairing…";
    await applyLists(date, day, day.questions.map(q => q.q), full);
    dayCard(date);
  };
  document.getElementById("xday").onclick = e => exportDays([date], e.target);
  document.getElementById("xweek").onclick = e => exportDays(weekOf(date, days), e.target);
  turnout(plays);
  ratingsLine(date);
  flags(day, plays, counts);
  await rejected(date, day, full, plays, key);
}

// ---------------------------------------------------------------- who played (turnout per class)
async function turnout(plays) {
  const box = document.getElementById("turn"); if (!box) return;
  const parts = await Promise.all(schools.map(async sc => ({ sc, rows: await Promise.all(teamsOf(sc).map(async cls => {
    const names = await api.getRoster(sc.id, cls).catch(() => []);
    const done = new Set(plays.filter(p => (p.school || "rpi") === sc.id && p.cls === cls).map(p => norm(p.name)));
    return { cls, names, played: done.size, missing: names.filter(n => !done.has(norm(n))) };
  })) })));
  const pct = r => r.names.length ? Math.round(r.played / r.names.length * 100) : 0;
  box.innerHTML = `<details><summary>Who played (${plays.length})</summary>
    <p class="muted">Each class's turnout. Open a class to see who hasn't played yet – handy for class teachers before lunch.</p>
    ${parts.map(({ sc, rows }) => `<p><strong>${esc(sc.short || sc.name)}</strong></p>
      ${rows.filter(r => r.names.length || r.played).map(r => `<details class="turn"><summary>
        <span style="display:inline-block;min-width:4.2em;font-weight:600">${esc(r.cls)}</span>
        <span style="display:inline-block;width:110px;height:10px;background:#e3ecee;border-radius:5px;vertical-align:middle;overflow:hidden"><span style="display:block;height:100%;width:${pct(r)}%;background:${pct(r) >= 60 ? "#1f8a5b" : pct(r) >= 30 ? "#e0a526" : "#e8604c"}"></span></span>
        ${r.played} of ${r.names.length} played (${pct(r)}%)</summary>
        <p class="muted">${r.missing.length ? `Not played yet: ${r.missing.map(esc).join(", ")}` : "Everyone has played!"}</p></details>`).join("")}`).join("")}
  </details>`;
}

// ---------------------------------------------------------------- worth a look (possible cheating)
function flags(day, plays, counts) {
  const box = document.getElementById("flags"); if (!box) return;
  const out = [];
  const who = p => `${esc(p.name)} (${esc(p.cls)}${schools.length > 1 ? ", " + esc((schools.find(s => s.id === (p.school || "rpi"))?.short) || p.school) : ""})`;
  // 1. long right answers typed impossibly fast (1 second or less for 6+ letters)
  for (const p of plays) {
    const fast = (p.answers || []).filter(a => a && a.ci >= 0 && typeof a.s === "number" && a.s <= 1 && norm(a.t).length >= 6);
    if (fast.length >= 2) out.push({ who: who(p), why: `${fast.length} long right answers in about a second (${fast.map(a => esc(a.t)).join(", ")})` });
  }
  // 2. two players with (almost) the same answers, including rare ones
  const used = day.questions.map(() => new Map());
  for (const p of plays) (p.answers || []).forEach((a, qi) => { if (a?.t && a.ci >= 0) { const n = norm(a.t); used[qi].set(n, (used[qi].get(n) || 0) + 1); } });
  for (let i = 0; i < plays.length; i++) for (let j = i + 1; j < plays.length; j++) {
    const A = plays[i].answers || [], B = plays[j].answers || [];
    let same = 0, rare = 0;
    day.questions.forEach((q, qi) => {
      const a = A[qi], b = B[qi];
      if (a?.t && b?.t && a.ci >= 0 && norm(a.t) === norm(b.t)) { same++; { const c = used[qi].get(norm(a.t)); if (c <= 3 && c <= plays.length * 0.05) rare++; } }
    });
    if (rare >= 2 && same >= 3)
      out.push({ who: `${who(plays[i])} and ${who(plays[j])}`, why: `${same} of ${QUESTIONS_PER_DAY} answers the same${rare ? `, ${rare} of them rare` : ""}` });
  }
  box.innerHTML = out.length ? `<details><summary>Worth a look (${out.length})</summary>
    <p class="muted">Not proof of cheating – just patterns worth checking: long answers typed in about a second, or two players who share several rare answers (given by 3 players or fewer). "Let play again" in the climbers list resets a player.</p>
    <div class="scroll"><table><tbody>${out.map(f => `<tr><td>${f.who}</td><td>${f.why}</td></tr>`).join("")}</tbody></table></div></details>` : "";
}

// ---------------------------------------------------------------- Excel download
// school days (with questions) in the same Monday–Friday week as date
function weekOf(date, days) {
  const d = new Date(date + "T12:00:00"); const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const fri = new Date(mon); fri.setDate(mon.getDate() + 4);
  const a = dateStr(mon), b = dateStr(fri);
  return days.map(x => x.date).filter(x => x >= a && x <= b).sort();
}
async function exportDays(dates, btn) {
  if (!window.XLSX) return alert("The spreadsheet tool didn't load. Refresh the page and try again.");
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const wb = XLSX.utils.book_new();
    const sname = id => { const x = schools.find(s => s.id === (id || "rpi")); return x ? (x.short || x.name) : id; };
    const week = new Map();
    for (const date of dates) {
      const [day, plays, boards, key] = await Promise.all([api.getDay(date), api.listPlays(date).catch(() => []), api.getBoards(date), api.getKey(date)]);
      if (!day) continue;
      const counts = mergeCounts(boards);
      const rows = plays.map(p => {
        const sc = scorePlay(p, counts);
        return { p, sc };
      }).sort((a, b) => b.sc.total - a.sc.total);
      const sheet = [["Rank", "School", "Class", "Name", ...day.questions.flatMap((q, i) => [`Q${i + 1} answer`, `Q${i + 1} points`]), "Points", "Metres"]];
      rows.forEach(({ p, sc }, i) => {
        sheet.push([i + 1, sname(p.school), p.cls, p.name, ...day.questions.flatMap((q, qi) => [p.answers?.[qi]?.t || "", sc.rows[qi]?.tier.points ?? 0]), sc.total, sc.metres]);
        const k = (p.school || "rpi") + "|" + p.cls + "|" + p.name;
        const w = week.get(k) || { school: sname(p.school), cls: p.cls, name: p.name, days: 0, metres: 0, best: 0 };
        w.days++; w.metres += sc.metres; w.best = Math.max(w.best, sc.metres); week.set(k, w);
      });
      const ws = XLSX.utils.aoa_to_sheet(sheet);
      ws["!cols"] = sheet[0].map((h, i) => ({ wch: i === 3 ? 24 : /answer/.test(h) ? 16 : 8 }));
      XLSX.utils.book_append_sheet(wb, ws, `${date.slice(5)} ${day.subject}`.replace(/[\/?*[\]:]/g, " ").slice(0, 31));
      const flat = rows.map(({ p, sc }) => ({ school: p.school || "rpi", cls: p.cls, metres: sc.metres }));
      const cl = [["School", "Class", "Players", "Average metres"]];
      schools.forEach(sc => withGoal(teamAverages(flat.filter(x => x.school === sc.id), x => x.cls), sc.id, sizes).forEach(x => cl.push([sc.short || sc.name, x.key, x.n, x.avg])));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cl), `${date.slice(5)} classes`.slice(0, 31));
    }
    if (dates.length > 1) {
      const tot = [["School", "Class", "Name", "Days played", "Total metres", "Best day"]];
      [...week.values()].sort((a, b) => b.metres - a.metres).forEach(w => tot.push([w.school, w.cls, w.name, w.days, w.metres, w.best]));
      const ws = XLSX.utils.aoa_to_sheet(tot); ws["!cols"] = [{ wch: 12 }, { wch: 7 }, { wch: 24 }, { wch: 11 }, { wch: 12 }, { wch: 9 }];
      XLSX.utils.book_append_sheet(wb, ws, "Week total");
      wb.SheetNames.unshift(wb.SheetNames.pop());
    }
    if (!wb.SheetNames.length) { btn.textContent = "No results to download"; return; }
    XLSX.writeFile(wb, dates.length > 1 ? `RP Summit week ${dates[0]} to ${dates[dates.length - 1]}.xlsx` : `RP Summit ${dates[0]}.xlsx`);
    btn.textContent = old;
  } catch (e) { console.error(e); btn.textContent = "Download failed – try again"; }
  finally { btn.disabled = false; }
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

const openRej = new Set();   // questions you opened stay open after Accept
async function rejected(date, day, full, plays, key) {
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
  // answers marked "Not an answer" are kept out of the list (they still score nothing)
  const dismissed = Object.fromEntries(day.questions.map((q, qi) => [qi, [...(key?.dismissed?.[qi] || [])]]));
  const hidden = [];
  groups.forEach((g, qi) => { for (const n of [...g.keys()]) if (dismissed[qi].includes(n)) { hidden.push({ qi, n, ...g.get(n) }); g.delete(n); } });
  const saveHidden = async () => { await api.saveDismissed(date, dismissed); await dayCard(date); };
  const hiddenBox = hidden.length ? `<details><summary class="muted">Hidden as "not an answer" (${hidden.length})</summary>
    <div class="scroll"><table><tbody>${hidden.map((h, i) => `<tr><td>Q${h.qi + 1}</td><td>${esc(h.text)}</td><td>${h.who} ${h.who === 1 ? "player" : "players"}</td>
    <td><button class="sbtn light" data-unhide="${i}">Show again</button></td></tr>`).join("")}</tbody></table></div></details>` : "";
  const wireHidden = () => box.querySelectorAll("[data-unhide]").forEach(b => b.onclick = async () => {
    const h = hidden[b.dataset.unhide]; dismissed[h.qi] = dismissed[h.qi].filter(x => x !== h.n); b.disabled = true; await saveHidden();
  });
  const total = groups.reduce((a, g) => a + g.size, 0);
  if (!total) { box.innerHTML = (plays.length ? `<p class="muted">No rejected answers on this day.</p>` : "") + hiddenBox; wireHidden(); return; }
  const live = now() < day.revealAt;
  box.innerHTML = `<h3>Answers that were not accepted (${total})</h3>
    <p class="muted">Click a question to open its list. Most common first. Accept one and every player who typed it gets the points, also after the results are out. The closest existing answer is already picked in the list when there is one. "Not an answer" just hides jokes and nonsense from this list.</p>
    ${live ? `<p class="notice">Students are still playing. Accepting now works, but it's safest after ${new Date(day.revealAt).toTimeString().slice(0, 5)}, when answers close.</p>` : ""}
    ${groups.map((g, qi) => g.size ? `<details class="rejq" data-qi="${qi}" ${openRej.has(qi) ? "open" : ""} style="border:1px solid #d5e1e3;border-radius:10px;padding:8px 12px;margin:8px 0">
      <summary style="cursor:pointer"><strong>Q${qi + 1}. ${esc(day.questions[qi].q)}</strong> <span class="muted">· ${g.size} not accepted, ${[...g.values()].reduce((a, r) => a + r.who, 0)} times</span></summary>
      <div class="scroll"><table><tbody>${[...g.values()].sort((a, b) => b.who - a.who).map((r, i) => `<tr>
        <td>${esc(r.text)}</td><td>${r.who} ${r.who === 1 ? "player" : "players"}</td>
        <td><select data-q="${qi}" data-i="${i}">${(() => { const c = closest(r.text, full[qi]); return `<option value="-1">as a new answer</option>${full[qi].map((l, li) => `<option value="${li}" ${li === c ? "selected" : ""}>as a spelling of: ${esc(canonOf(l))}</option>`).join("")}`; })()}</select></td>
        <td><button class="sbtn" data-acc="${qi}|${i}">Accept</button></td>
        <td><button class="sbtn light" data-nope="${qi}|${i}">Not an answer</button></td></tr>`).join("")}</tbody></table></div></details>` : "").join("")}
    ${hiddenBox}`;
  wireHidden();
  box.querySelectorAll(".rejq").forEach(d => d.ontoggle = () => d.open ? openRej.add(+d.dataset.qi) : openRej.delete(+d.dataset.qi));
  box.querySelectorAll("[data-nope]").forEach(b => b.onclick = async () => {
    const [qi, i] = b.dataset.nope.split("|").map(Number);
    const row = [...groups[qi].entries()].sort((a, b) => b[1].who - a[1].who)[i];
    dismissed[qi].push(row[0]); b.disabled = true; b.textContent = "Hiding…";
    await saveHidden();
  });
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

function editor(date, day, full, fact = "") {
  const el = document.getElementById("today");
  el.innerHTML = `<h2>Edit ${esc(niceDate(date))} · ${esc(day.subject)}</h2>
    <p class="muted">One accepted answer per line. Put other spellings on the same line after <code>|</code>, for example <code>JavaScript|JS</code>. The first spelling is the one shown on the TV.
    Capitals, accents, spaces, "the", plurals and small typos are already forgiven.</p>
    ${full.some(l => l.some(x => x.includes("|"))) ? "" : `<p class="notice">This day was saved before other spellings were kept. Upload the questions file again first (Questions section), so spellings like <code>JS</code> aren't lost.</p>`}
    <div class="row"><button class="sbtn light" id="eopen">Open all</button><button class="sbtn light" id="eclose">Close all</button></div>
    ${day.questions.map((q, qi) => `<details class="qbox" style="border:1px solid #d5e1e3;border-radius:10px;padding:8px 12px;margin:8px 0">
      <summary style="cursor:pointer;font-weight:600">Question ${qi + 1}: ${esc(q.q)} <span class="muted" style="font-weight:400">· ${full[qi].length} answers</span></summary>
      <label>Question text<input type="text" data-qt="${qi}" value="${esc(q.q)}"></label>
      <label>Question by <span class="muted" style="font-weight:400">(optional: a student's name and class, shown on the TV and phones, for example "Amina H., 3B")</span><input type="text" data-qb="${qi}" value="${esc(q.by || "")}" maxlength="60"></label>
      <label>Accepted answers (${full[qi].length})<textarea data-qa="${qi}" rows="12" style="width:100%;font:15px/1.4 monospace">${esc(full[qi].join("\n"))}</textarea></label></details>`).join("")}
    <label>Did you know? <span class="muted" style="font-weight:400">(one short fact, shown on phones and the TV after the results)</span><textarea id="efact" rows="3" maxlength="400" style="width:100%;font:inherit">${esc(fact)}</textarea></label>
    <div class="row"><button class="sbtn coral" id="esave">Save</button><button class="sbtn light" id="ecancel">Cancel</button></div><p class="log" id="elog"></p>`;
  document.getElementById("ecancel").onclick = () => dayCard(date);
  document.getElementById("eopen").onclick = () => el.querySelectorAll(".qbox").forEach(d => d.open = true);
  document.getElementById("eclose").onclick = () => el.querySelectorAll(".qbox").forEach(d => d.open = false);
  document.getElementById("esave").onclick = async e => {
    e.target.disabled = true; document.getElementById("elog").textContent = "Saving and re-checking every player's answers…";
    const texts = day.questions.map((q, qi) => el.querySelector(`[data-qt="${qi}"]`).value.trim() || q.q);
    const nl = day.questions.map((q, qi) => el.querySelector(`[data-qa="${qi}"]`).value.split("\n").map(x => x.trim()).filter(Boolean));
    const bys = day.questions.map((q, qi) => el.querySelector(`[data-qb="${qi}"]`).value.trim());
    const f = document.getElementById("efact").value.trim();
    if (f !== fact) await api.saveFact(date, f);
    await applyLists(date, day, texts, nl, bys);
    dayCard(date);
  };
}

// players whose answers are missing from (or differ from) their school's results board, or whose counts are off
function boardGaps(plays, boards, day) {
  const sh = Object.fromEntries((boards?.shards || []).map(x => [x.school, x]));
  if (!(boards?.shards || []).length) return [];
  const gaps = plays.filter(p => {
    if (!(p.answers || []).length) return false;
    const e = sh[p.school || "rpi"]?.b?.[boardKey(p.cls, p.name)];
    return !e || p.answers.some((a, qi) => a && (e.a || [])[qi] !== a.ci);
  });
  if (gaps.length) return gaps;
  // answer counts per question should match the number of players who answered it
  for (const sc of Object.keys(sh)) for (let qi = 0; qi < day.questions.length; qi++) {
    const want = plays.filter(p => (p.school || "rpi") === sc && p.answers?.[qi]).length;
    if ((sh[sc].n?.[qi] || 0) !== want) return plays.filter(p => (p.school || "rpi") === sc && p.answers?.[qi]).slice(0, 1).map(p => ({ ...p, name: `answer counts for Q${qi + 1}` }));
  }
  return [];
}

// Save new answer lists, re-check every player's answers (including their rejected tries) and recount rarity.
async function applyLists(date, day, texts, full, bys = null) {
  const questions = [];
  for (let qi = 0; qi < full.length; qi++) {
    const by = (bys ? bys[qi] : day.questions[qi]?.by) || "";
    questions.push({ q: texts[qi], ...(by ? { by } : {}), ...(await buildMatcher(full[qi], day.salt)) });
  }
  const key = { answers: Object.fromEntries(full.map((l, i) => [i, l.map(canonOf)])), full: Object.fromEntries(full.map((l, i) => [i, l])) };
  // students may finish while this runs: redo the work until the list of answers stops changing
  const sig = ps => ps.map(p => p.id + ":" + (p.answers || []).map(a => a ? a.t + (a.x || []).length : "-").join(",")).sort().join("|");
  let plays = await api.listPlays(date).catch(() => []), res;
  for (let round = 0; round < 4; round++) {
    res = await rebuild(plays, questions, day);
    const again = await api.listPlays(date).catch(() => plays);
    if (sig(again) === sig(plays)) break;
    plays = again;
  }
  const { changed, shards, legacy, hasLegacy } = res;
  const oldCounter = (await api.getBoards(date)).legacy;
  await api.saveAnswerLists(date, questions, key, changed, { shards, legacy: oldCounter ? legacy : null });
  // answers changed on a day of the season: the season totals change too
  if (seasonMeta && date >= seasonMeta.from && date <= seasonMeta.to && now() >= day.revealAt) buildSeason().then(() => seasonCard()).catch(console.error);
}

async function rebuild(plays, questions, day) {
  const changed = [], shards = {}, legacy = { n: {}, c: {} };
  let hasLegacy = false;
  for (const p of plays) {
    // plays saved by the old version of the game have no school: they are RP International's
    if (!p.school) hasLegacy = true;
    const sh = (shards[p.school || "rpi"] ||= { n: {}, c: {}, b: {} });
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
    if (answers.length) sh.b[boardKey(p.cls, p.name)] = { n: p.name, k: p.cls, a: answers.map(x => x ? x.ci : -1), t: Math.round(answers.reduce((s, x) => s + (x?.s || 0), 0) * 10) / 10 };
  }
  return { changed, shards, legacy, hasLegacy };
}

// ---------------------------------------------------------------- season leaderboard
// The season record adds up every revealed day between the season's dates. It is rebuilt from the scoreboards
// (one small record per school per day), so it always matches the daily results, also after accepted answers.
let seasonMeta = null, seasonBusy = null;
async function buildSeason() {
  if (seasonBusy) return seasonBusy;
  seasonBusy = (async () => {
    seasonMeta ||= { ...DEFAULT_SEASON, ...(await api.getSeasonMeta() || {}) };
    const days = (await api.listDays()).filter(d => !d.test && d.date >= seasonMeta.from && d.date <= seasonMeta.to && now() >= d.revealAt)
      .sort((a, b) => a.date.localeCompare(b.date));
    const boards = await Promise.all(days.map(d => api.getBoards(d.date)));
    const season = emptySeason(seasonMeta);
    days.forEach((d, i) => addDay(season, d.date, rankPlayers(boards[i], mergeCounts(boards[i])), sizes));
    await api.saveSeason(season);
    return season;
  })();
  try { return await seasonBusy; } finally { seasonBusy = null; }
}

async function seasonCard(auto = false) {
  const el = document.getElementById("season"); if (!el) return;
  seasonMeta ||= { ...DEFAULT_SEASON, ...(await api.getSeasonMeta() || {}) };
  let season = await api.getSeason(seasonMeta.id);
  // keep it up to date by itself: rebuild when a revealed day of the season is missing
  if (auto) {
    const want = (await api.listDays()).filter(d => !d.test && d.date >= seasonMeta.from && d.date <= seasonMeta.to && now() >= d.revealAt).map(d => d.date).sort();
    if (want.join() !== (season?.days || []).join()) {
      el.innerHTML = `<h2>Season leaderboard</h2><p class="muted">Adding up the season…</p>`;
      try { season = await buildSeason(); } catch (e) { console.error(e); }
    }
  }
  const sname = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
  const players = rankSeasonPlayers(season), multi = schools.length > 1;
  const upd = season?.updatedAt ? new Date(typeof season.updatedAt === "number" ? season.updatedAt : season.updatedAt.toMillis?.() || 0) : null;
  const badgeCount = Object.fromEntries(BADGES.map(b => [b.id, players.filter(p => p.g?.[b.id]).length]));
  el.innerHTML = `<h2>Season leaderboard</h2>
    <p>Points add up over the season: every climb's metres, streaks (school days with a climb in a row) and badges. Phones and the TV show it at lunch.
      It updates by itself when you open this page and when you accept answers.</p>
    <div class="row">
      <label>Season name<input type="text" id="sn" value="${esc(seasonMeta.name)}" size="16"></label>
      <label>From<input type="date" id="sf" value="${esc(seasonMeta.from)}"></label>
      <label>To<input type="date" id="st" value="${esc(seasonMeta.to)}"></label>
      <button class="sbtn" id="ssv">Save season dates</button><button class="sbtn light" id="sup">Update now</button></div>
    ${Object.keys(season?.ch || {}).length ? `<div class="row"><label>Week <select id="cwk">${Object.entries(season.ch).sort((a, b) => b[0].localeCompare(a[0])).map(([mon, c]) => `<option value="${mon}">${esc(niceDate(mon))} (${c.days} climb${c.days > 1 ? "s" : ""})</option>`).join("")}</select></label><button class="sbtn" id="cprint">Print certificates</button></div>` : ""}
    <p class="log" id="slg">${season?.days?.length ? `${season.days.length} days counted (${esc(niceDate(season.days[0]))} – ${esc(niceDate(season.days[season.days.length - 1]))})${upd ? ` · updated ${upd.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}` : ""}` : `No days counted yet. The season starts on ${esc(niceDate(seasonMeta.from))}.`}</p>
    ${players.length ? `<div class="row" style="align-items:flex-start">
      <div style="flex:1 1 320px"><h3>Top climbers</h3><table><tbody>${players.slice(0, 15).map(p => `<tr><td>${p.rank}</td><td>${esc(p.n)}</td><td style="white-space:nowrap">${multi ? esc(sname(p.s)) + " " : ""}${esc(p.k)}</td><td style="white-space:nowrap">${fmtM(p.m)}</td><td>${p.d} climbs · ${p.e} Eagles${currentStreak(season, p) > 1 ? ` · 🔥${currentStreak(season, p)}` : ""}</td></tr>`).join("")}</tbody></table></div>
      <div style="flex:1 1 260px"><h3>Classes</h3><table><tbody>${rankSeasonClasses(season).slice(0, 20).map(c => `<tr><td>${c.rank}</td><td>${multi ? esc(sname(c.s)) + " " : ""}${esc(c.k)}</td><td>${fmtM(c.m)}</td><td>${c.w} day wins</td></tr>`).join("")}</tbody></table></div></div>
      <p>Badges: ${BADGES.map(b => `<span class="pill">${b.icon} ${esc(b.name)}: ${badgeCount[b.id]}</span>`).join(" ")}</p>` : ""}`;
  const cp = document.getElementById("cprint");
  if (cp) cp.onclick = () => certificates(season, document.getElementById("cwk").value);
  document.getElementById("ssv").onclick = async () => {
    const m = { name: document.getElementById("sn").value.trim() || DEFAULT_SEASON.name, from: document.getElementById("sf").value, to: document.getElementById("st").value };
    if (!m.from || !m.to || m.from > m.to) return (document.getElementById("slg").textContent = "Check the dates: From must be before To.");
    m.id = norm(m.name) || DEFAULT_SEASON.id;
    seasonMeta = m;
    await api.saveSeasonMeta(m);
    document.getElementById("slg").textContent = "Saved. Adding up the season…";
    await buildSeason(); seasonCard();
  };
  document.getElementById("sup").onclick = async e => {
    e.target.disabled = true; document.getElementById("slg").textContent = "Adding up the season…";
    await buildSeason(); seasonCard();
  };
}

// Certificates for the champions of a week: one A4 page for the class and one for the climber, for each school
function certificates(season, mon) {
  const ch = season.ch[mon], pages = [];
  for (const s of schools) {
    const c = ch.c[s.id], p = ch.p[s.id];
    if (c) pages.push({ t: "Class of the week", who: `Class ${c.k}`, s: s.name, m: c.m });
    if (p) pages.push({ t: "Climber of the week", who: p.n, s: `${p.k} · ${s.name}`, m: p.m });
  }
  const w = window.open("", "_blank");
  if (!w) return alert("Allow pop-ups for this page, then try again.");
  const base = location.href.replace(/admin\.html.*$/, ""), nice = d => niceDate(d).split(" ").slice(1).join(" ");
  w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>RP Summit certificates ${mon}</title><base href="${esc(base)}">
    <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;700;800&display=swap" rel="stylesheet"><style>
    @page { size: A4 landscape; margin: 0 } * { box-sizing: border-box } body { margin: 0; font: 500 16px/1.5 Montserrat, Arial, sans-serif; color: #0e5058; background: #ddd; -webkit-print-color-adjust: exact; print-color-adjust: exact }
    section { position: relative; width: 297mm; height: 209.5mm; background: #fff; overflow: hidden; break-after: page; padding: 16mm 20mm; margin: 0 auto 6mm } @media print { section { margin: 0 } .bar { display: none } }
    .bar { text-align: center; padding: 12px } .bar button { font: 700 16px Montserrat, Arial; padding: 12px 24px; background: #0e5058; color: #fff; border: 0; border-radius: 6px }
    .top { display: flex; justify-content: space-between; align-items: center } .top img { height: 17mm } .top b { display: flex; align-items: center; gap: 3mm; font-size: 7mm; font-weight: 800 } .top b img { height: 13mm }
    h1 { font-size: 11mm; font-weight: 700; margin: 17mm 0 0; color: #287079 } .who { font-size: 21mm; font-weight: 800; line-height: 1.08; letter-spacing: -.02em; margin: 3mm 0 0; max-width: 235mm; overflow-wrap: anywhere } .who.long { font-size: 15mm }
    .s { font-size: 5.6mm; margin: 4mm 0 0 } .m { font-size: 6.4mm; font-weight: 700; margin: 5mm 0 0 }
    .sign { position: absolute; left: 20mm; bottom: 32mm; width: 70mm; border-top: .4mm solid #0e5058; padding-top: 2mm; font-size: 4mm; z-index: 1 }
    svg { position: absolute; left: 0; bottom: 0; width: 100%; height: 72mm }</style></head><body><div class="bar"><button onclick="print()">Print</button></div>
    ${pages.map(x => `<section><svg viewBox="0 0 1123 272" preserveAspectRatio="none" aria-hidden="true"><path fill="#daf0ee" d="M430 272 L720 120 L800 160 L960 50 L1123 150 V272Z"/><path fill="#0e5058" d="M0 272 V170 L260 190 L560 205 L760 130 L900 36 L985 96 L1123 200 V272Z"/><path fill="#fff" stroke="#0e5058" d="M842 75 L900 36 L950 71 L925 88 L902 70 L880 92Z"/><path stroke="#0e5058" stroke-width="4" d="M900 40 V0"/><path fill="#eb5e42" d="M902 0 L946 11 L902 22Z"/></svg>
      <div class="top"><img src="icons/school-logo.png" alt="Richmond Park Schools Sarajevo"><b><img src="icons/icon-192.png" alt="">RP Summit</b></div>
      <h1>${esc(x.t)}</h1><p class="who ${x.who.length > 18 ? "long" : ""}">${esc(x.who)}</p><p class="s">${esc(x.s)}</p>
      <p class="m">${fmtM(x.m)} climbed, ${esc(nice(mon))} – ${esc(nice(ch.last))}</p><div class="sign">Signature</div></section>`).join("")}</body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- question ratings (one tap on the phones after lunch)
async function ratingsLine(date) {
  const box = document.getElementById("ratings"); if (!box) return;
  let list = [];
  try { list = await api.listRatings(date); } catch (e) { console.error(e); }
  if (!list.length) return (box.innerHTML = "");
  const n = v => list.filter(r => r.v === v).length;
  const pc = v => Math.round(n(v) / list.length * 100);
  box.innerHTML = `<p>Students rated the questions (${list.length}): <span class="pill">Too easy ${n("easy")} (${pc("easy")}%)</span>
    <span class="pill">Just right ${n("right")} (${pc("right")}%)</span> <span class="pill">Too hard ${n("hard")} (${pc("hard")}%)</span></p>`;
}

// ---------------------------------------------------------------- questions suggested by students
async function suggestCard(showUsed = false) {
  const el = document.getElementById("suggest"); if (!el) return;
  let list = [];
  try { list = (await api.listSuggestions()).sort((a, b) => (b.at || 0) - (a.at || 0)); } catch (e) { console.error(e); }
  const sname = id => { const x = schools.find(s => s.id === id); return x ? (x.short || x.name) : id; };
  const open = list.filter(x => !x.used), used = list.filter(x => x.used);
  const shown = showUsed ? list : open;
  el.innerHTML = `<h2>Suggested questions (${open.length} new)</h2>
    <p>Students send these from their phone after lunch (up to 3 a day). Pick the good ones for a student-made day: in the questions file add
      <code>"by": "Name, class"</code> to a question, or fill in "Question by" under Edit. Their name then shows on the TV and phones.</p>
    ${shown.length ? `<div class="scroll"><table><thead><tr><th>From</th><th>Subject</th><th>Question</th><th>Answers</th><th></th></tr></thead><tbody>
    ${shown.map((x, i) => `<tr style="${x.used ? "opacity:.55" : ""}"><td>${esc(x.name)}<br><span class="muted">${esc(sname(x.school))} ${esc(x.cls)}${x.at ? " · " + esc(new Date(x.at).toLocaleDateString("en-GB")) : ""}</span></td>
      <td>${esc(x.subject)}</td><td>${esc(x.q)}</td><td><span class="log">${esc(String(x.answers || "").split("\n").filter(Boolean).slice(0, 40).join(", "))}</span></td>
      <td><div class="row"><button class="sbtn light" data-cp="${i}">Copy for questions file</button>
        <button class="sbtn light" data-use="${i}">${x.used ? "Not used" : "Mark as used"}</button><button class="sbtn light" data-del="${i}">Delete</button></div></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="muted">${showUsed ? "No suggestions yet." : "No new suggestions."}</p>`}
    ${used.length ? `<div class="row"><button class="sbtn light" id="sgall">${showUsed ? "Hide used ones" : `Show used ones (${used.length})`}</button></div>` : ""}
    <p class="log" id="sglog"></p>`;
  const all = document.getElementById("sgall"); if (all) all.onclick = () => suggestCard(!showUsed);
  el.querySelectorAll("[data-cp]").forEach(b => b.onclick = async () => {
    const x = shown[b.dataset.cp];
    const answers = String(x.answers || "").split("\n").map(a => a.trim()).filter(Boolean);
    const json = JSON.stringify({ q: x.q, by: `${x.name}, ${x.cls}`, answers });
    try { await navigator.clipboard.writeText(json); document.getElementById("sglog").textContent = "Copied. Paste it into a day's \"questions\" list in the questions file, and check the answers first."; }
    catch { document.getElementById("sglog").textContent = json; }
  });
  el.querySelectorAll("[data-use]").forEach(b => b.onclick = async () => { const x = shown[b.dataset.use]; await api.updateSuggestion(x.id, { used: !x.used }); suggestCard(showUsed); });
  el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    b.textContent = "Click again to delete"; b.classList.add("coral");
    b.onclick = async () => { await api.deleteSuggestion(shown[b.dataset.del].id); suggestCard(showUsed); };
  });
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
// the next 10 weekdays: which have questions, which don't
function upcoming(days) {
  const have = new Map(days.map(d => [d.date, d]));
  const list = []; const d = new Date(today + "T12:00:00");
  while (list.length < 10) { if (d.getDay() % 6) list.push(dateStr(d)); d.setDate(d.getDate() + 1); }
  const missing = list.filter(x => !have.has(x));
  return `<div class="${missing.some(x => list.indexOf(x) < 3) ? "notice" : ""}" style="margin:10px 0">
    <strong>Next school days:</strong> ${list.map(x => have.has(x) ? `<span class="pill">✓ ${esc(niceDate(x).replace(/ \d{4}$/, ""))} · ${esc(have.get(x).subject)}${have.get(x).fact ? "" : " (no fact)"}</span>`
      : `<span class="pill" style="background:#fde3de;color:#9a2f1f">✗ ${esc(niceDate(x).replace(/ \d{4}$/, ""))} · no questions</span>`).join(" ")}
    ${missing.length ? `<br><span class="muted">Days marked ✗ have no questions yet – ignore holidays.</span>` : ""}</div>`;
}
async function daysCard(msg = "") {
  const el = document.getElementById("days");
  const days = (await api.listDays()).sort((a, b) => a.date.localeCompare(b.date));
  el.innerHTML = `<h2>Questions</h2>
    <p>Upload a questions file (.json). Each day has a subject and ${QUESTIONS_PER_DAY} questions; each answer line can list other spellings after a <code>|</code>. Add a <code>"fact"</code> to each day for "Did you know?".</p>
    <div class="row"><input type="file" id="qf" accept=".json,application/json"></div>
    ${upcoming(days)}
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
        for (const q of d.questions) questions.push({ q: q.q, ...(q.by ? { by: String(q.by).slice(0, 60) } : {}), ...(await buildMatcher(q.answers, salt)) });
        const key = { answers: Object.fromEntries(d.questions.map((q, i) => [i, q.answers.map(a => a.split("|")[0].trim())])), full: Object.fromEntries(d.questions.map((q, i) => [i, q.answers])), ...(d.fact ? { fact: String(d.fact).slice(0, 400) } : {}) };
        const day = { subject: d.subject, fact: !!d.fact, salt, questions, openAt: at(date, settings.openTime), revealAt: at(date, settings.revealTime) };
        await api.importDay(date, day, key);
        const already = await api.listPlays(date).catch(() => []);
        if (already.length) await applyLists(date, day, d.questions.map(q => q.q), d.questions.map(q => q.answers), d.questions.map(q => q.by ? String(q.by).slice(0, 60) : ""));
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
      await countClasses();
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
    await countClasses();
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
      <td class="log">TV app URL:<br><code>${esc(base)}tv.html?school=${esc(s.id)}&amp;code=${esc(joinCode)}</code><br>Phone link:<br><code>${esc(base)}?s=${esc(s.id)}&amp;c=${esc(joinCode)}</code></td>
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

// Phone reminders are sent by a small Google Apps Script (notifications/ in the game's repo); this card only shows and pauses it.
async function remindersCard() {
  const el = document.getElementById("reminders");
  const [info, n] = await Promise.all([api.getPushInfo(), api.countPush().catch(() => "?")]);
  if (!info?.key) { el.innerHTML = `<h2>Phone reminders</h2><p>Not set up yet. Run <code>setup</code> in the reminders script (Google Apps Script) first. Until then, students don't see the switch.</p>`; return; }
  const h = new Date().getHours(), quiet = Date.now() - (info.checkedAt || 0) > 30 * 60000 && h >= 6 && h < 21;
  el.innerHTML = `<h2>Phone reminders</h2>
    <p><strong>${n}</strong> ${n === 1 ? "phone has" : "phones have"} reminders on. They get a message when the climb opens, one hour before it closes (only those who haven't played) and when the results are out (only those who played).</p>
    ${info.paused ? `<p class="notice">Paused: no reminders are sent.</p>` : quiet ? `<p class="notice">The reminders script hasn't checked in for a while. Open it in Google Apps Script and run <code>setup</code> again.</p>` : ""}
    <p class="muted">Last sent: ${esc(info.last || "nothing yet")}</p>
    <div class="row"><button class="sbtn ${info.paused ? "" : "light"}" id="ppause">${info.paused ? "Send reminders again" : "Pause reminders"}</button></div>`;
  document.getElementById("ppause").onclick = async e => { e.target.disabled = true; await api.pausePush(!info.paused); remindersCard(); };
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
