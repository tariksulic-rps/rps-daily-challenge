import { TEAMS, STAFF, PLAY_URL } from "./config.js";
import { now, dateStr, hhmm, at, esc, scorePlay, fmtM, mountainsSVG, niceDate } from "./common.js";
import { api } from "./backend.js";

const $tv = document.getElementById("tv");
const date = dateStr();
let settings, day, mode = "", rosterSize = {}, stopLocks = null, rotate = null, refresh = null;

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
    settings = await api.getSettings();
    day = await api.getDay(date);
  } catch (e) {
    console.error(e);
    center("RP Summit", "Can't reach the game right now.");
    return setTimeout(() => location.reload(), 120000);
  }
  if (!day) return center("RP Summit", "No climb today. See you on the next school day!");
  if (day.locked) { center("RP Summit", `Today's climb opens at ${settings.openTime}.`); return setTimeout(() => location.reload(), 60000); }
  try { await Promise.all(TEAMS.filter(t => t !== STAFF).map(async t => rosterSize[t] = (await api.getRoster(t)).length)); } catch {}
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
  q.addData(`${PLAY_URL}?d=${date}`);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function playView() {
  $tv.className = "play";
  $tv.innerHTML = `
    <section class="left">
      <div class="name">RP Summit</div>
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
    </section>`;
  status("play");
  stopLocks = api.watchLocks(date, locks => {
    if (!locks) return;
    document.getElementById("total").textContent = locks.length;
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
  let plays, counts, key;
  try { [plays, counts, key] = await Promise.all([api.listPlays(date), api.getCounts(date), api.getKey(date)]); }
  catch (e) { console.error(e); }
  if (!plays || !counts) { center("RP Summit", "Counting the answers…", "reveal"); return setTimeout(revealView, 15000); }

  const scored = plays.filter(p => (p.answers || []).length).map(p => {
    const s = scorePlay(p, counts);
    return { ...p, ...s, secs: (p.answers || []).reduce((a, x) => a + (x?.s || 20), 0) };
  });
  const classes = TEAMS.map(t => {
    const list = scored.filter(p => p.cls === t);
    return { t, n: list.length, avg: list.length ? Math.round(list.reduce((a, p) => a + p.metres, 0) / list.length) : 0 };
  }).sort((a, b) => b.avg - a.avg || b.n - a.n);
  const maxAvg = Math.max(1, ...classes.map(c => c.avg));
  const top = [...scored].sort((a, b) => b.total - a.total || a.secs - b.secs).slice(0, 10);

  const highlights = day.questions.map((q, qi) => {
    const c = Object.entries(counts.c?.[qi] || {}).filter(([, n]) => n > 0).map(([ci, n]) => ({ name: key?.answers?.[qi]?.[ci] || "?", n }));
    const total = counts.n?.[qi] || 0;
    c.sort((a, b) => b.n - a.n);
    const eagles = c.filter(x => x.n === 1).map(x => x.name);
    return { q: q.q, common: c[0], total, eagles: eagles.slice(0, 4), moreEagles: Math.max(0, eagles.length - 4), rarest: c.length > 1 ? c[c.length - 1] : null };
  });

  const ranking = `<div class="col"><h2>Class ranking</h2>${classes.map((c, i) => `
    <div class="rank brow"><span class="pos">${i + 1}</span><span>${c.t}</span><span class="track"><span class="fill" style="display:block;width:${Math.round(c.avg / maxAvg * 100)}%"></span></span><span class="m">${c.n ? fmtM(c.avg) : "–"}</span></div>`).join("")}
    <div class="lbl">Average height of each class's climbers</div></div>`;
  const topList = `<div class="col fade"><h2>Top climbers</h2>${top.length ? top.map((p, i) => `
    <div class="top"><span class="pos">${i + 1}</span><span class="who">${esc(p.name)}</span><span class="cl">${esc(p.cls)}</span><span class="m">${fmtM(p.metres)}</span></div>`).join("") : "<p>No climbers today.</p>"}</div>`;
  const rare = `<div class="col fade"><h2>Rarest answers</h2>${highlights.map(h => `
    <div class="qh"><span class="qq">${esc(h.q)}</span>
      ${h.common ? `<div class="line"><span class="tag">Most common</span><b>${esc(h.common.name)}</b><span class="lbl">${Math.round(h.common.n / Math.max(1, h.total) * 100)}%</span></div>` : ""}
      <div class="line">${h.eagles.length ? `<span class="tag e">Eagle</span>${h.eagles.map(e => `<b>${esc(e)}</b>`).join(" · ")}${h.moreEagles ? ` <span class="lbl">+${h.moreEagles} more</span>` : ""}`
        : h.rarest ? `<span class="tag">Rarest</span><b>${esc(h.rarest.name)}</b>` : `<span class="lbl">No answers</span>`}</div></div>`).join("")}</div>`;

  $tv.className = "reveal";
  $tv.innerHTML = `<header><h1>Today's summit · <span>${esc(day.subject)}</span></h1><span class="lbl">${scored.length} climbers · ${niceDate(date)}</span></header>
    <div class="cols">${ranking}<div id="swap" style="display:contents"></div></div>`;
  status("reveal");
  let flip = false;
  const swap = () => { const el = document.getElementById("swap"); if (el) el.innerHTML = (flip = !flip) ? topList : rare; };
  swap();
  clearInterval(rotate); rotate = setInterval(swap, 15000);
  // Refresh only during the lunch takeover (every 5 minutes): each refresh reads every player's record,
  // so refreshing all afternoon would use up the free daily Firebase reads.
  clearTimeout(refresh);
  if (now() < at(date, settings.endTime || "13:25")) refresh = setTimeout(revealView, 5 * 60000);
}

// a fresh start every night
setInterval(() => { if (dateStr() !== date) location.reload(); }, 60000);
boot();
