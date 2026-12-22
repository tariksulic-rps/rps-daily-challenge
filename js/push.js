// Reminders: a card with one switch. The phone's address for messages is kept in push/<its own id>, without a name.
// The messages themselves are sent by notifications/Code.gs (Google Apps Script).
import { api } from "./backend.js";
import { esc } from "./common.js";

const ON = "rps-reminders", LATER = "rps-reminders-later";
const $box = document.getElementById("remind");
const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const icon = `<img src="icons/icon-192.png" alt="" width="56" height="56">`;
let info = null;

// Makes sure this phone has a working address and that the school knows it. Runs on every visit, as addresses can change.
async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub?.options?.applicationServerKey && b64(sub.options.applicationServerKey) !== info.key) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(info.key) });
  const mark = `${api.me().uid} ${sub.endpoint}`;
  if (read(ON) !== mark) {
    await api.savePush({ endpoint: sub.endpoint, p256dh: b64(sub.getKey("p256dh")), auth: b64(sub.getKey("auth")), school: read("rps-school") || "" });
    write(ON, mark);
  }
  return reg;
}
async function turnOn(e) {
  const btn = e.target, msg = document.getElementById("rmsg");
  btn.disabled = true; btn.textContent = "Turning on…";
  try {
    // must be the first thing after the tap, or iPhones refuse to ask
    if (await Notification.requestPermission() !== "granted") return card();
    const reg = await subscribe();
    reg.showNotification("Reminders are on", { body: "We'll tell you when the climb opens and when the results are out.", icon: "icons/icon-192.png", badge: "icons/badge.png", tag: "rps-on" });
    card();
  } catch (err) {
    console.error(err);
    btn.disabled = false; btn.textContent = "Try again";
    msg.hidden = false;
  }
}
async function turnOff() {
  write(ON, null); write(LATER, Date.now() + 30 * 864e5);
  $box.innerHTML = `${icon}<div><strong>Reminders are off</strong><p>You can turn them on again here later.</p></div><button class="link" id="again">Turn on again</button>`;
  document.getElementById("again").onclick = () => { write(LATER, null); card(); };
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    await sub?.unsubscribe();
    await api.deletePush();
  } catch (e) { console.warn(e); }
}
function card() {
  const on = read(ON) && Notification.permission === "granted";
  if (on) {
    $box.innerHTML = `<p class="onoff">Reminders are on. <button class="link" id="roff">Turn off</button></p>`;
    document.getElementById("roff").onclick = turnOff;
  } else if (Notification.permission === "denied") {
    $box.innerHTML = read(LATER) ? "" : `<p class="onoff">Reminders are blocked. Allow notifications for RP Summit in your phone's settings to get them. <button class="link" id="rlater">OK</button></p>`;
    const ok = document.getElementById("rlater"); if (ok) ok.onclick = () => { write(LATER, 1); $box.innerHTML = ""; };
  } else if (Date.now() > +read(LATER)) {
    $box.innerHTML = `${icon}<div><strong>Never miss a climb</strong><p>Get a reminder when the climb opens at ${esc(info.opens)}, one hour before it closes if you haven't played, and when the results are out.</p></div>
      <button class="btn" id="ron">Turn on reminders</button>
      <p class="muted" id="rmsg" hidden>That didn't work. Check your internet and try again.</p>
      <button class="link" id="rlater">Not now</button>`;
    document.getElementById("ron").onclick = turnOn;
    document.getElementById("rlater").onclick = () => { write(LATER, Date.now() + 7 * 864e5); $box.innerHTML = ""; };
  } else $box.innerHTML = "";
}

// ready = the game has connected; show = this is the installed app, or a browser that isn't asking to install
export async function reminders(show) {
  if (!can || (!show && !read(ON))) return;
  try {
    info = await api.getPushInfo();
    if (!info?.key) return;                                       // reminders haven't been set up yet
    info.opens = (await api.getSettings()).openTime;
    if (read(ON) && Notification.permission === "granted") await subscribe().catch(e => console.warn(e));
    card();
  } catch (e) { console.warn("reminders off", e); }
}
