// RP Summit as a phone app: the install card, and a fresh start when a new day begins.
import { now, dateStr, esc } from "./common.js";
import { api } from "./backend.js";
import { reminders } from "./push.js";

const LATER = "rps-install-later";
const $box = document.getElementById("install");
const ua = navigator.userAgent;
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);
// Viber, Instagram and similar open links in their own small browser, which can't install apps
const inApp = /; wv\)|FBAN|FBAV|Instagram|Viber|Snapchat|TikTok|musical_ly/i.test(ua) || (ios && !/Safari\//.test(ua));
let prompt = null;

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(e => console.warn("app mode off", e));

const later = () => { try { return Date.now() < +localStorage.getItem(LATER); } catch { return false; } };
const steps = list => `<ol>${list.map(x => `<li>${x}</li>`).join("")}</ol>`;
function card() {
  if (installed || later() || !(ios || android || prompt)) { $box.innerHTML = ""; return; }
  const how = inApp ? steps([`Open this page in <strong>${ios ? "Safari" : "Chrome"}</strong> (look in the menu for “Open in browser”)`, "Tap “Install the app” there"])
    : ios ? steps(["Tap the <strong>Share</strong> button (a square with an arrow). If you don't see it, tap <strong>•••</strong> first", "Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>", "From then on, always play from the RP Summit icon"])
    : steps(["Open the browser menu <strong>⋮</strong>", "Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>"]);
  $box.innerHTML = `<img src="icons/icon-192.png" alt="" width="56" height="56">
    <div><strong>Get the RP Summit app</strong><p>Put the climb on your home screen. Free, no app store.</p></div>
    <button class="btn" id="inst">Install the app</button>
    <div id="how" hidden>${how}</div>
    <button class="link" id="notnow">Not now</button>`;
  document.getElementById("inst").onclick = async e => {
    if (!prompt) {
      if (ios) await handover();
      document.getElementById("how").hidden = false; e.target.hidden = true; return;
    }
    const p = prompt; prompt = null;
    p.prompt();
    const { outcome } = await p.userChoice;
    if (outcome !== "accepted") card();
  };
  document.getElementById("notnow").onclick = () => { try { localStorage.setItem(LATER, Date.now() + 7 * 864e5); } catch {} card(); if (!ios) remind(true); };
}
// An iPhone app starts with an empty memory. The address that gets added to the Home Screen tells it the school and the name;
// the student types their 4-digit code once. (That is why iPhones get a manifest without a fixed start address.)
async function handover() {
  document.querySelector('link[rel="manifest"]').href = "manifest-ios.webmanifest";
  const url = new URL(location.href); url.searchParams.set("app", "1");
  const put = (k, v) => v && url.searchParams.set(k, v);
  try {
    const me = JSON.parse(localStorage.getItem("rps-me"));
    put("s", me?.school || localStorage.getItem("rps-school")); put("me", me?.id); put("c", await api.membership());
    history.replaceState(null, "", url);
    if (me?.pin) document.getElementById("how").insertAdjacentHTML("beforeend", `<p>The app asks for your code once: <b class="pin">${esc(me.pin)}</b></p>`);
  } catch (e) { console.warn(e); }
}
addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; card(); });
addEventListener("appinstalled", () => { $box.innerHTML = `<img src="icons/icon-192.png" alt="" width="56" height="56"><div><strong>Installed!</strong><p>Look for RP Summit on your home screen.</p></div>`; });
card();

// Reminders: in the installed app, or in a browser once it no longer offers to install. Waits until the game has connected.
const remind = show => { if (window.rpsReady) reminders(show); else document.addEventListener("rps-ready", () => reminders(show), { once: true }); };
remind(installed || (!ios && !inApp && !$box.innerHTML));

// An app stays open for days: load again on a new day, or after a long break, but never in the middle of a climb.
const opened = dateStr();
let hiddenAt = 0;
const calm = () => document.body.dataset.screen === "calm";
const fresh = () => { if (calm() && dateStr() !== opened) location.reload(); };
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = now(); return; }
  if (calm() && hiddenAt && now() - hiddenAt > 10 * 60000) return location.reload();
  fresh();
});
setInterval(fresh, 60000);
