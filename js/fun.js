// Little extras: confetti, number tweens, streaks and the shareable result card.
// Nothing here talks to Firebase: streaks and personal bests live on the student's own phone.
import { TOP_METRES, LANDMARKS, TIERS, MISS } from "./config.js";
import { fmtM } from "./common.js";

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- animation helpers ----------
export function tween(from, to, ms, step, done) {
  if (calm || ms <= 0) { step(to); done?.(); return; }
  const t0 = performance.now();
  const ease = x => 1 - Math.pow(1 - x, 3);
  const f = now => {
    const p = Math.min(1, (now - t0) / ms);
    step(from + (to - from) * ease(p));
    if (p < 1) requestAnimationFrame(f); else done?.();
  };
  requestAnimationFrame(f);
}
export const sleep = ms => new Promise(r => setTimeout(r, calm ? 0 : ms));
export const buzz = pattern => { try { navigator.vibrate?.(pattern); } catch {} };

// Position of the climber on the trail of mountainsSVG (0 = valley, 1 = summit).
export const trailPos = f => ({ x: 60 + f * 520, y: 300 - f * 225 });

export function confetti(ms = 3500, count = 160) {
  if (calm) return;
  const c = document.createElement("canvas");
  c.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9999";
  document.body.appendChild(c);
  const dpr = Math.min(2, devicePixelRatio || 1);
  const W = c.width = innerWidth * dpr, H = c.height = innerHeight * dpr;
  const g = c.getContext("2d");
  const colors = ["#e8604c", "#f2b84b", "#0f4c5c", "#5d98a3", "#ffffff", "#a9cdd2"];
  const ps = Array.from({ length: count }, () => ({
    x: Math.random() * W, y: -Math.random() * H * 0.5, s: (6 + Math.random() * 8) * dpr,
    vx: (Math.random() - 0.5) * 3 * dpr, vy: (2 + Math.random() * 4) * dpr,
    r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: colors[Math.floor(Math.random() * colors.length)]
  }));
  const t0 = performance.now();
  const frame = now => {
    const age = now - t0;
    g.clearRect(0, 0, W, H);
    g.globalAlpha = age > ms - 800 ? Math.max(0, (ms - age) / 800) : 1;
    for (const p of ps) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.04 * dpr; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c;
      g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore();
    }
    if (age < ms) requestAnimationFrame(frame); else c.remove();
  };
  requestAnimationFrame(frame);
}

// ---------- streaks and personal best (saved on this phone) ----------
const SK = "rps-stats";
const load = () => { try { return { days: [], best: 0, bestDate: null, eagles: 0, counted: {}, ...JSON.parse(localStorage.getItem(SK) || "{}") }; } catch { return { days: [], best: 0, eagles: 0, counted: {} }; } };
const save = s => { try { localStorage.setItem(SK, JSON.stringify(s)); } catch {} };
const pad = n => String(n).padStart(2, "0");
const fmtD = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const prevSchoolDay = d => { const x = new Date(d); do x.setDate(x.getDate() - 1); while (x.getDay() === 0 || x.getDay() === 6); return x; };

export function markPlayed(date) {
  const s = load();
  if (!s.days.includes(date)) s.days = [...s.days, date].slice(-250);
  save(s);
}
// School days (Mon–Fri) in a row with a climb, counting back from today (or from yesterday if today isn't played yet).
export function streak(today) {
  const s = load(), set = new Set(s.days);
  const [y, m, d] = today.split("-").map(Number);
  let cur = new Date(y, m - 1, d);
  if (!set.has(fmtD(cur))) cur = prevSchoolDay(cur);
  let n = 0;
  while (set.has(fmtD(cur))) { n++; cur = prevSchoolDay(cur); }
  return n;
}
export function myStats() { const s = load(); return { best: s.best || 0, bestDate: s.bestDate, eagles: s.eagles || 0, played: s.days.length }; }
// Called once results are known. Returns what's new today.
export function recordResult(date, metres, eagles) {
  const s = load();
  if (!s.days.includes(date)) s.days.push(date);
  const prevBest = s.best || 0;
  const newBest = metres > prevBest && s.days.length > 1;
  if (metres > prevBest) { s.best = metres; s.bestDate = date; }
  if (!s.counted?.[date]) { s.counted = { ...(s.counted || {}), [date]: 1 }; s.eagles = (s.eagles || 0) + eagles; }
  save(s);
  return { newBest, best: s.best, eaglesTotal: s.eagles };
}

// ---------- shareable result card (1080×1350 picture) ----------
const TIER_COLORS = { eagle: "#b7791f", summit: "#e8604c", peak: "#8a4fbf", ridge: "#1d6b7c", forest: "#1f8a5b", valley: "#6b7c82", miss: "#c2412f" };
const PATHS = {
  m3: "M0 230 L90 150 L150 190 L250 95 L330 160 L420 110 L520 170 L610 120 L700 175 L800 140 L800 320 L0 320Z",
  m2: "M0 260 L120 175 L200 225 L300 140 L380 200 L470 150 L560 215 L660 165 L800 230 L800 320 L0 320Z",
  m1: "M0 300 L60 300 L330 110 L580 75 L720 210 L800 250 L800 320 L0 320Z",
  snow: "M520 84 L580 75 L622 116 L600 108 L585 122 L566 104 L545 116Z"
};

export async function shareCard({ name, school, cls, subject, dateLabel, metres, points, rank, of, pct, tiers }) {
  try { await Promise.all([document.fonts.load('700 100px "Barlow Condensed"'), document.fonts.load('600 40px "Barlow"')]); } catch {}
  const W = 1080, H = 1350, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#cfe6e8"); sky.addColorStop(0.6, "#eef5f4"); sky.addColorStop(1, "#eef5f4");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // mountains along the bottom
  const k = W / 800, top = H - 320 * k;
  g.save(); g.translate(0, top); g.scale(k, k);
  g.fillStyle = "#e8604c"; g.beginPath(); g.arc(640, 92, 46, 0, Math.PI * 2); g.fill();
  [["m3", "#5d98a3"], ["m2", "#1d6b7c"], ["m1", "#0f4c5c"], ["snow", "#ffffff"]].forEach(([p, col]) => { g.fillStyle = col; g.fill(new Path2D(PATHS[p])); });
  const f = Math.min(1, metres / TOP_METRES), pos = trailPos(f);
  g.fillStyle = "#e8604c"; g.strokeStyle = "#fff"; g.lineWidth = 4;
  g.beginPath(); g.arc(pos.x, pos.y, 11, 0, Math.PI * 2); g.fill(); g.stroke();
  g.restore();

  const cond = (size, weight = 700) => `${weight} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  const body = (size, weight = 600) => `${weight} ${size}px "Barlow", system-ui, sans-serif`;
  const fit = (text, font, size, max) => { let s = size; do { g.font = font(s); s -= 2; } while (g.measureText(text).width > max && s > 20); };
  g.textBaseline = "alphabetic";
  g.fillStyle = "#0f4c5c"; g.font = cond(64); g.fillText("RP Summit", 72, 118);
  g.fillStyle = "#44575e"; g.font = body(30); g.textAlign = "right"; g.fillText("daily climb", W - 72, 112); g.textAlign = "left";
  // chip
  const chip = `${subject} · ${dateLabel}`;
  g.font = body(34, 700); const cw = g.measureText(chip).width + 56;
  g.fillStyle = "#e8604c"; g.beginPath(); g.roundRect(72, 160, cw, 62, 31); g.fill();
  g.fillStyle = "#fff"; g.fillText(chip, 100, 203);
  // name and team
  g.fillStyle = "#07161c"; fit(name, s => cond(s), 96, W - 144); g.fillText(name, 72, 330);
  g.fillStyle = "#44575e"; g.font = body(38); g.fillText(`${school} · ${cls}`, 72, 390);
  // height
  g.fillStyle = "#e8604c"; fit(fmtM(metres), s => cond(s), 230, W - 144); g.fillText(fmtM(metres), 66, 600);
  const lm = [...LANDMARKS].reverse().find(l => metres >= l.m);
  g.fillStyle = "#0f4c5c"; g.font = body(40);
  g.fillText(metres >= TOP_METRES ? "The top of Maglić!" : lm ? `Higher than ${lm.name}` : `${points} points`, 72, 668);
  if (rank) { g.font = body(40, 700); g.fillText(`#${rank} of ${of} climbers${pct != null ? ` · higher than ${pct}%` : ""}`, 72, 728); }
  // five answers as badges
  const n = tiers.length, gap = 18, bw = (W - 144 - gap * (n - 1)) / n;
  tiers.forEach((t, i) => {
    const x = 72 + i * (bw + gap), y = 772;
    g.fillStyle = "#ffffff"; g.beginPath(); g.roundRect(x, y, bw, 120, 20); g.fill();
    g.fillStyle = TIER_COLORS[t.id] || "#6b7c82"; g.beginPath(); g.roundRect(x, y, bw, 16, [20, 20, 0, 0]); g.fill();
    g.textAlign = "center"; g.font = cond(44); g.fillText(t.id === "miss" ? "–" : `+${t.points}`, x + bw / 2, y + 72);
    g.font = body(24, 700); g.fillText(t.id === "miss" ? "Miss" : t.name, x + bw / 2, y + 104); g.textAlign = "left";
  });
  g.fillStyle = "#ffffff"; g.font = body(30); g.textAlign = "center";
  g.fillText("Can you climb higher? tariksulic-rps.github.io/rps-daily-challenge", W / 2, H - 46); g.textAlign = "left";
  return c;
}

// Share the picture (phone share sheet), or fall back to showing it with a download link.
export async function sharePicture(canvas, fileName, text) {
  const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
  const file = new File([blob], fileName, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return "shared"; }
    catch (e) { if (e.name === "AbortError") return "cancelled"; }
  }
  return URL.createObjectURL(blob);
}
