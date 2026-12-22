// RP Summit reminders. Runs in Google Apps Script, in the Google account that owns the Firebase project.
//
//   setup()            run once: makes the secret key, switches reminders on in the game, starts the timer
//   testNewestPhone()  sends a test to the phone that turned reminders on last
//   stopReminders()    stops the timer (run setup() to start again)
//
// The secret key stays in this script's own storage. Nothing secret is in this file.

const PROJECT = "rps-daily-game";
const ZONE = "Europe/Sarajevo";
const SITE = "https://tariksulic-rps.github.io/rps-daily-challenge/";
const MIN = 60000;

// ---------------------------------------------------------------- the three reminders
// from: when it is due, until: after this it is too late to send, to: who gets it
function plan(day) {
  const open = day.openAt, close = day.revealAt, out = [];
  if (day.test || close - open < 90 * MIN) return out;           // never for test rounds
  out.push({ id: "open", from: open, until: Math.min(open + 60 * MIN, close - 70 * MIN), to: "all", ttl: close - open,
    title: "Today's climb is open", body: `${day.subject}: 5 questions, 20 seconds each. Play before ${clock(close)}.` });
  out.push({ id: "last", from: close - 60 * MIN, until: close - 10 * MIN, to: "notPlayed", ttl: 60 * MIN,
    title: "One hour left to climb", body: "You haven't played today. Your class needs your metres!" });
  out.push({ id: "results", from: close, until: close + 60 * MIN, to: "played", ttl: 8 * 60 * MIN,
    title: "Results are out!", body: "See how high you climbed today." });
  return out;
}
const clock = t => Utilities.formatDate(new Date(t), ZONE, "HH:mm");
const today = () => Utilities.formatDate(new Date(), ZONE, "yyyy-MM-dd");

// runs every 5 minutes
function tick() {
  const hour = Number(Utilities.formatDate(new Date(), ZONE, "H"));
  if (hour < 5 || hour > 20) return;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;                                // the previous run is still waiting or sending
  try {
    const date = today(), info = fsGet("settings/push") || {};
    const day = fsGet("days/" + date, ["subject", "openAt", "revealAt", "test"]);
    fsPatch("settings/push", { checkedAt: Date.now() });
    if (!day || info.paused) return;
    const props = PropertiesService.getScriptProperties();
    const sent = (props.getProperty("sent") || "").split(",").filter(x => x.indexOf(date) === 0);
    const next = plan(day).filter(s => sent.indexOf(date + s.id) < 0 && Date.now() < s.until && s.from - Date.now() < 4.5 * MIN)[0];
    if (!next) return;
    if (next.from > Date.now()) Utilities.sleep(next.from - Date.now() + 1000);   // wait for the exact minute
    props.setProperty("sent", sent.concat(date + next.id).join(","));             // first, so nobody ever gets it twice
    const r = sendTo(next, date);
    fsPatch("settings/push", { last: `${date} ${clock(Date.now())} "${next.title}": ${r.ok} sent, ${r.gone} removed, ${r.failed} failed` });
  } finally { lock.releaseLock(); }
}

function sendTo(msg, date) {
  let phones = fsList("push");
  if (msg.to !== "all") {
    const played = {};
    fsWhere("plays", "date", date, ["uid"]).forEach(p => { played[p.uid] = true; });
    phones = phones.filter(p => !!played[p._id] === (msg.to === "played"));
  }
  return push(phones, { title: msg.title, body: msg.body, tag: "rps-" + date + "-" + msg.id, url: SITE + "?app=1" }, msg.ttl);
}

// ---------------------------------------------------------------- run these by hand
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("priv")) props.setProperty("priv", hex(randomKey()));
  fsPatch("settings/push", { key: b64(pubBytes(BigInt("0x" + props.getProperty("priv")))) });
  if (!(fsGet("settings/push") || {}).key) throw new Error("Could not write to Firebase. Is this the Google account that owns " + PROJECT + "?");
  stopReminders();
  ScriptApp.newTrigger("tick").timeBased().everyMinutes(5).create();
  console.log("Ready. Reminders are on. Now turn them on in the game on your phone, then run testNewestPhone.");
}
function stopReminders() { ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t)); }
function testNewestPhone() {
  const p = fsList("push").sort((a, b) => b.at - a.at)[0];
  if (!p) { console.log("No phone has reminders on yet."); return; }
  const r = push([p], { title: "RP Summit test", body: "Reminders work on this phone.", tag: "rps-test", url: SITE + "?app=1" }, 10 * MIN);
  console.log(r.ok ? "Sent. Look at your phone." : "Not delivered: " + r.why);
}

// ---------------------------------------------------------------- Firebase (as the owner of the project)
const FS = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents";
function fs(method, path, body) {
  const o = { method, muteHttpExceptions: true, headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "x-goog-user-project": PROJECT } };
  if (body) { o.contentType = "application/json"; o.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(FS + path, o), code = r.getResponseCode();
  if (code === 404) return null;
  if (code >= 300) throw new Error("Firebase answered " + code + ": " + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || "{}");
}
function plain(doc) {
  const out = { _id: doc.name.split("/").pop() };
  Object.keys(doc.fields || {}).forEach(k => {
    const v = doc.fields[k], t = Object.keys(v)[0];
    out[k] = t === "timestampValue" ? new Date(v[t]).getTime() : t === "integerValue" || t === "doubleValue" ? Number(v[t]) : v[t];
  });
  return out;
}
function fsGet(path, only) {
  const doc = fs("get", "/" + path + (only ? "?" + only.map(f => "mask.fieldPaths=" + f).join("&") : ""));
  return doc && plain(doc);
}
function fsList(name) {
  let out = [], page = "";
  do {
    const r = fs("get", "/" + name + "?pageSize=300" + (page ? "&pageToken=" + encodeURIComponent(page) : "")) || {};
    out = out.concat((r.documents || []).map(plain)); page = r.nextPageToken;
  } while (page);
  return out;
}
function fsWhere(name, field, value, only) {
  return fs("post", ":runQuery", { structuredQuery: { from: [{ collectionId: name }], select: { fields: only.map(f => ({ fieldPath: f })) },
    where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: value } } } } })
    .filter(x => x.document).map(x => plain(x.document));
}
function fsPatch(path, data) {
  const fields = {};
  Object.keys(data).forEach(k => { fields[k] = typeof data[k] === "number" ? { integerValue: String(data[k]) } : { stringValue: data[k] }; });
  fs("patch", "/" + path + "?" + Object.keys(data).map(k => "updateMask.fieldPaths=" + k).join("&"), { fields });
}

// ---------------------------------------------------------------- web push (RFC 8291 encryption, RFC 8292 signature)
const SERVICES = /^https:\/\/(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;
function push(phones, data, ttl) {
  const priv = BigInt("0x" + PropertiesService.getScriptProperties().getProperty("priv")), pub = b64(pubBytes(priv));
  const eph = BigInt("0x" + hex(randomKey())), ephPub = pubBytes(eph), text = utf8(JSON.stringify(data));
  const jwts = {}, seen = {}, jobs = [], res = { ok: 0, gone: 0, failed: 0, why: "" };
  phones.forEach(p => {
    if (!SERVICES.test(p.endpoint || "") || seen[p.endpoint]) return;
    seen[p.endpoint] = true;
    try {
      const origin = p.endpoint.match(/^https:\/\/[^\/]+/)[0];
      const jwt = jwts[origin] || (jwts[origin] = sign({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE }, priv));
      jobs.push({ p, req: { url: p.endpoint, method: "post", muteHttpExceptions: true, contentType: "application/octet-stream",
        payload: encrypt(text, unb64(p.p256dh), unb64(p.auth), eph, ephPub).map(b => b > 127 ? b - 256 : b),
        headers: { Authorization: `vapid t=${jwt}, k=${pub}`, "Content-Encoding": "aes128gcm", TTL: String(Math.round(ttl / 1000)), Urgency: "high", Topic: "rpsummit" } } });
    } catch (e) { res.failed++; res.why = String(e); }
  });
  for (let i = 0; i < jobs.length; i += 50) {
    const part = jobs.slice(i, i + 50);
    let answers;
    try { answers = UrlFetchApp.fetchAll(part.map(j => j.req)); }
    catch (e) { answers = part.map(j => { try { return UrlFetchApp.fetch(j.req.url, j.req); } catch (e2) { res.why = String(e2); return null; } }); }
    answers.forEach((r, k) => {
      const code = r ? r.getResponseCode() : 0;
      if (code >= 200 && code < 300) res.ok++;
      else if (code === 404 || code === 410) { res.gone++; res.why = "the phone turned reminders off"; fs("delete", "/push/" + part[k].p._id); }
      else { res.failed++; if (r) res.why = code + " " + r.getContentText().slice(0, 200); }
    });
  }
  if (res.failed) console.warn(res.why);
  return res;
}
function encrypt(text, uaPub, auth, eph, ephPub) {
  if (uaPub.length !== 65 || uaPub[0] !== 4 || auth.length !== 16) throw new Error("bad phone key");
  const x = num(uaPub.slice(1, 33)), y = num(uaPub.slice(33));
  if (mod(y * y - (x * x * x - 3n * x + B)) !== 0n) throw new Error("bad phone key");
  const shared = bytes32(mul(eph, [x, y])[0]), salt = randomKey().slice(0, 16);
  const ikm = hmac(hmac(auth, shared), utf8("WebPush: info\0").concat(uaPub, ephPub, [1]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, utf8("Content-Encoding: aes128gcm\0").concat([1])).slice(0, 16);
  const nonce = hmac(prk, utf8("Content-Encoding: nonce\0").concat([1])).slice(0, 12);
  return salt.concat([0, 0, 16, 0, 65], ephPub, gcm(cek, nonce, text.concat([2])));
}
function sign(claims, priv) {
  const head = b64(utf8('{"typ":"JWT","alg":"ES256"}')) + "." + b64(utf8(JSON.stringify(claims)));
  const z = num(sha256(utf8(head)));
  for (;;) {
    const k = num(hmac(bytes32(priv), randomKey().concat(utf8(head)))) % N;
    if (!k) continue;
    const r = mul(k, G)[0] % N, s = inv(k, N) * (z + r * priv) % N;
    if (r && s) return head + "." + b64(bytes32(r).concat(bytes32(s)));
  }
}
// Utilities.getUuid() is made with a secure random generator
function randomKey() {
  for (;;) { const b = sha256(utf8([1, 2, 3, 4].map(() => Utilities.getUuid()).join(""))), n = num(b); if (n > 0n && n < N) return b; }
}

// ---- small helpers
const utf8 = s => unescape(encodeURIComponent(s)).split("").map(c => c.charCodeAt(0));
const hex = b => b.map(x => (x + 256).toString(16).slice(1)).join("");
const num = b => BigInt("0x" + hex(b));
const bytes32 = n => { const h = n.toString(16).padStart(64, "0"); return h.match(/../g).map(x => parseInt(x, 16)); };
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function b64(b) { let o = ""; for (let i = 0; i < b.length; i += 3) { const v = b[i] << 16 | (b[i + 1] || 0) << 8 | (b[i + 2] || 0); o += ABC[v >> 18] + ABC[v >> 12 & 63] + (i + 1 < b.length ? ABC[v >> 6 & 63] : "") + (i + 2 < b.length ? ABC[v & 63] : ""); } return o; }
function unb64(s) { const o = []; let v = 0, n = 0; for (const c of String(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")) { v = v << 6 | ABC.indexOf(c); n += 6; if (n >= 8) { n -= 8; o.push(v >> n & 255); v &= (1 << n) - 1; } } return o; }

// ---- the P-256 curve
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
const mod = (a, m = P) => { const r = a % m; return r < 0n ? r + m : r; };
function inv(a, m) { let r0 = m, r1 = mod(a, m), t0 = 0n, t1 = 1n; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; } return mod(t0, m); }
function dbl(p) {
  if (!p[2]) return p;
  const [X, Y, Z] = p, d = Z * Z % P, g = Y * Y % P, b = X * g % P, a = 3n * (X - d) * (X + d) % P;
  const x = mod(a * a - 8n * b);
  return [x, mod(a * (4n * b - x) - 8n * g * g), mod((Y + Z) * (Y + Z) - g - d)];
}
function add(p, q) {                                              // q has Z = 1
  if (!p[2]) return [q[0], q[1], 1n];
  const zz = p[2] * p[2] % P, h = mod(q[0] * zz - p[0]), r = mod(q[1] * zz % P * p[2] - p[1]);
  if (!h) return r ? [0n, 1n, 0n] : dbl(p);
  const hh = h * h % P, hhh = h * hh % P, v = p[0] * hh % P, x = mod(r * r - hhh - 2n * v);
  return [x, mod(r * (v - x) - p[1] * hhh), p[2] * h % P];
}
function mul(k, pt) {
  let p = [0n, 1n, 0n];
  for (const bit of k.toString(2)) { p = dbl(p); if (bit === "1") p = add(p, pt); }
  const zi = inv(p[2], P), z2 = zi * zi % P;
  return [p[0] * z2 % P, p[1] * z2 % P * zi % P];
}
const pubBytes = k => { const p = mul(k, G); return [4].concat(bytes32(p[0]), bytes32(p[1])); };

// ---- SHA-256 and HMAC
const K = (() => { const o = []; for (let n = 2; o.length < 64; n++) { let q = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) q = false; if (q) o.push(n); } return o.map(n => Math.floor((Math.cbrt(n) % 1) * 4294967296) | 0); })();
function sha256(m) {
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19].map(x => x | 0);
  const b = m.concat([128]), L = m.length * 8, rot = (x, n) => x >>> n | x << 32 - n;
  while (b.length % 64 !== 56) b.push(0);
  b.push(0, 0, 0, 0, L >>> 24 & 255, L >>> 16 & 255, L >>> 8 & 255, L & 255);
  for (let i = 0; i < b.length; i += 64) {
    const w = [];
    for (let t = 0; t < 64; t++) {
      if (t < 16) w[t] = b[i + t * 4] << 24 | b[i + t * 4 + 1] << 16 | b[i + t * 4 + 2] << 8 | b[i + t * 4 + 3];
      else { const x = w[t - 15], y = w[t - 2]; w[t] = (rot(x, 7) ^ rot(x, 18) ^ x >>> 3) + (rot(y, 17) ^ rot(y, 19) ^ y >>> 10) + w[t - 7] + w[t - 16] | 0; }
    }
    let [a, c, d, e, f, g, h, j] = H;
    for (let t = 0; t < 64; t++) {
      const t1 = j + (rot(f, 6) ^ rot(f, 11) ^ rot(f, 25)) + (f & g ^ ~f & h) + K[t] + w[t] | 0;
      const t2 = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + (a & c ^ a & d ^ c & d) | 0;
      j = h; h = g; g = f; f = e + t1 | 0; e = d; d = c; c = a; a = t1 + t2 | 0;
    }
    [a, c, d, e, f, g, h, j].forEach((v, q) => { H[q] = H[q] + v | 0; });
  }
  return H.reduce((o, v) => o.concat([v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]), []);
}
function hmac(key, msg) {
  const k = (key.length > 64 ? sha256(key) : key).concat(new Array(64).fill(0)).slice(0, 64);
  return sha256(k.map(x => x ^ 0x5c).concat(sha256(k.map(x => x ^ 0x36).concat(msg))));
}

// ---- AES-128-GCM
const xt = a => (a << 1 ^ (a & 128 ? 0x11b : 0)) & 255;
const SBOX = (() => { const s = [99]; let p = 1, q = 1; do { p ^= xt(p); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9; const r = n => (q << n | q >> 8 - n) & 255; s[p] = q ^ r(1) ^ r(2) ^ r(3) ^ r(4) ^ 99; } while (p !== 1); return s; })();
function aesKey(k) {
  const w = k.slice(); let rc = 1;
  for (let i = 16; i < 176; i += 4) {
    let t = w.slice(i - 4, i);
    if (i % 16 === 0) { t = [SBOX[t[1]] ^ rc, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; rc = xt(rc); }
    t.forEach((v, j) => w.push(w[i - 16 + j] ^ v));
  }
  return w;
}
function aes(w, block) {
  let s = block.map((v, i) => v ^ w[i]);
  for (let r = 1; r <= 10; r++) {
    const t = s.map((v, i) => SBOX[s[(i + i % 4 * 4) % 16]]);
    if (r < 10) for (let c = 0; c < 16; c += 4) { const a = t.slice(c, c + 4), all = a[0] ^ a[1] ^ a[2] ^ a[3]; for (let j = 0; j < 4; j++) t[c + j] = a[j] ^ all ^ xt(a[j] ^ a[(j + 1) % 4]); }
    s = t.map((v, i) => v ^ w[r * 16 + i]);
  }
  return s;
}
function gcm(key, iv, text) {
  const w = aesKey(key), H = num(aes(w, new Array(16).fill(0))), R = 0xe1n << 120n, ctr = n => aes(w, iv.concat([0, 0, n >> 8, n & 255]));
  const out = [];
  for (let i = 0; i < text.length; i += 16) { const k = ctr(i / 16 + 2); text.slice(i, i + 16).forEach((v, j) => out.push(v ^ k[j])); }
  let y = 0n;
  const mix = b => { let x = y ^ num(b.concat(new Array(16 - b.length).fill(0))), v = H, z = 0n; for (let i = 127n; i >= 0n; i--) { if (x >> i & 1n) z ^= v; v = v & 1n ? v >> 1n ^ R : v >> 1n; } y = z; };
  for (let i = 0; i < out.length; i += 16) mix(out.slice(i, i + 16));
  const L = out.length * 8;
  mix(new Array(12).fill(0).concat([L >>> 24, L >>> 16 & 255, L >>> 8 & 255, L & 255]));
  const t = ctr(1), tag = bytes32(y).slice(16).map((v, i) => v ^ t[i]);
  return out.concat(tag);
}
