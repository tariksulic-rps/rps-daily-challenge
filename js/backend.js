// Data layer. Talks to Firebase, or to a pretend in-browser database when the page is opened with ?mock=1
// (handy for trying the game without touching the real data).
import { FIREBASE, DEFAULT_TIMES } from "./config.js";
import { slug, now } from "./common.js";

const params = new URLSearchParams(location.search);
if (params.has("mock")) sessionStorage.setItem("rps-mock", params.get("mock"));
export const MOCK = sessionStorage.getItem("rps-mock") === "1";
const playId = (date, cls, name) => `${date}_${cls}_${slug(name)}`;

export class BackendError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

// =====================================================================
// Firebase
// =====================================================================
function firebaseBackend() {
  const SDK = params.get("sdk") || "https://www.gstatic.com/firebasejs/10.12.2/";
  let A, F, auth, db, user = null;

  async function init({ anonymous = true } = {}) {
    const [appM, authM, fsM] = await Promise.all([
      import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
    ]);
    A = authM; F = fsM;
    const app = appM.initializeApp(FIREBASE);
    auth = A.getAuth(app);
    db = F.getFirestore(app);
    if (params.has("emu")) {
      F.connectFirestoreEmulator(db, "127.0.0.1", 8080);
      A.connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    }
    user = await new Promise(res => { const off = A.onAuthStateChanged(auth, u => { off(); res(u); }); });
    if (!user && anonymous) user = (await A.signInAnonymously(auth)).user;
    return me();
  }
  const me = () => user ? { uid: user.uid, email: user.email || "", anonymous: user.isAnonymous } : null;
  const d = (...p) => F.doc(db, ...p);
  const ms = v => v && typeof v.toMillis === "function" ? v.toMillis() : v;
  async function get(...p) {
    try { const s = await F.getDoc(d(...p)); return s.exists() ? s.data() : null; }
    catch (e) { if (e.code === "permission-denied") return undefined; throw e; }
  }

  return {
    init, me,
    async getSettings() { return { ...DEFAULT_TIMES, ...(await get("settings", "main") || {}) }; },
    async getDay(date) {
      const x = await get("days", date);
      if (x === undefined) return { locked: true };
      return x && { ...x, openAt: ms(x.openAt), revealAt: ms(x.revealAt) };
    },
    async getRoster(cls) { return (await get("rosters", cls))?.names || []; },
    async listLocks(date, cls) {
      const q = F.query(F.collection(db, "locks"), F.where("date", "==", date), F.where("cls", "==", cls));
      return (await F.getDocs(q)).docs.map(x => x.data());
    },
    watchLocks(date, cb) {
      const q = F.query(F.collection(db, "locks"), F.where("date", "==", date));
      return F.onSnapshot(q, s => cb(s.docs.map(x => ({ ...x.data(), at: ms(x.data().at) || now() }))), () => cb(null));
    },
    async startPlay(date, cls, name) {
      const id = playId(date, cls, name);
      const b = F.writeBatch(db);
      const t = F.serverTimestamp();
      b.set(d("devlocks", `${date}_${user.uid}`), { date, at: t });
      b.set(d("locks", id), { date, cls, name, at: t });
      b.set(d("plays", id), { date, cls, name, uid: user.uid, answers: [], done: false, at: t });
      try { await b.commit(); return id; }
      catch (e) {
        if (e.code !== "permission-denied") throw e;
        if (await get("locks", id)) throw new BackendError("taken");
        throw new BackendError("device");
      }
    },
    async saveAnswer(id, date, qi, ans, answers, done) {
      const b = F.writeBatch(db);
      b.update(d("plays", id), { answers, done });
      const inc = { [`n.${qi}`]: F.increment(1) };
      if (ans.ci >= 0) inc[`c.${qi}.${ans.ci}`] = F.increment(1);
      b.update(d("counts", date), inc);
      await b.commit();
    },
    async getCounts(date) { return await get("counts", date) || null; },
    async getKey(date) { return await get("keys", date) || null; },
    async listPlays(date) {
      const q = F.query(F.collection(db, "plays"), F.where("date", "==", date));
      return (await F.getDocs(q)).docs.map(x => ({ id: x.id, ...x.data() }));
    },
    // ---- admin ----
    async signIn() { user = (await A.signInWithPopup(auth, new A.GoogleAuthProvider())).user; return me(); },
    async signOut() { await A.signOut(auth); user = null; },
    async isAdmin() { return !!user && !user.isAnonymous && !!(await get("admins", user.uid)); },
    async ownerExists() { return (await get("meta", "owner")) !== null; },
    async claimOwner() {
      const b = F.writeBatch(db);
      b.set(d("meta", "owner"), { uid: user.uid, email: user.email });
      b.set(d("admins", user.uid), { email: user.email });
      await b.commit();
    },
    async addAdmin(uid, note) { await F.setDoc(d("admins", uid), { email: note || "" }); },
    async saveSettings(s) { await F.setDoc(d("settings", "main"), s); },
    async saveRoster(cls, names) { await F.setDoc(d("rosters", cls), { names }); },
    async importDay(date, day, key, keepCounts) {
      const T = F.Timestamp.fromMillis;
      const b = F.writeBatch(db);
      b.set(d("days", date), { ...day, openAt: T(day.openAt), revealAt: T(day.revealAt) });
      b.set(d("keys", date), { ...key, revealAt: T(day.revealAt) });
      if (keepCounts) b.update(d("counts", date), { revealAt: T(day.revealAt) });
      else b.set(d("counts", date), { revealAt: T(day.revealAt), n: {}, c: {} });
      await b.commit();
    },
    async countsExist(date) { return !!(await get("counts", date)); },
    // admin: replace one day's questions/answer lists, fix players' answers and recount
    async saveAnswerLists(date, questions, key, plays, counts) {
      const b = F.writeBatch(db);
      b.update(d("days", date), { questions });
      b.set(d("keys", date), key, { merge: true });
      for (const p of plays) b.update(d("plays", p.id), { answers: p.answers });
      if (counts) b.update(d("counts", date), { n: counts.n, c: counts.c });
      await b.commit();
    },
    async updateTimes(date, openAt, revealAt) {
      const T = F.Timestamp.fromMillis, b = F.writeBatch(db);
      b.update(d("days", date), { openAt: T(openAt), revealAt: T(revealAt) });
      b.update(d("keys", date), { revealAt: T(revealAt) });
      b.update(d("counts", date), { revealAt: T(revealAt) });
      await b.commit();
    },
    async listDays() {
      return (await F.getDocs(F.collection(db, "days"))).docs.map(x => ({ date: x.id, ...x.data(), openAt: ms(x.data().openAt), revealAt: ms(x.data().revealAt) }));
    },
    async deleteDay(date) {
      const b = F.writeBatch(db);
      ["days", "keys", "counts"].forEach(c => b.delete(d(c, date)));
      await b.commit();
    },
    async resetPlay(p) {
      const b = F.writeBatch(db);
      b.delete(d("plays", p.id)); b.delete(d("locks", p.id)); b.delete(d("devlocks", `${p.date}_${p.uid}`));
      const dec = {};
      (p.answers || []).forEach((a, qi) => {
        if (!a) return;
        dec[`n.${qi}`] = F.increment(-1);
        if (a.ci >= 0) dec[`c.${qi}.${a.ci}`] = F.increment(-1);
      });
      if (Object.keys(dec).length) b.update(d("counts", p.date), dec);
      await b.commit();
    }
  };
}

// =====================================================================
// Pretend database in localStorage (?mock=1)
// =====================================================================
function mockBackend() {
  const KEY = "rps-mock-db";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const save = db => localStorage.setItem(KEY, JSON.stringify(db));
  const col = (db, c) => (db[c] ||= {});
  const dev = params.get("dev");
  if (dev) sessionStorage.setItem("rps-mock-uid", "dev-" + dev);
  let uid = sessionStorage.getItem("rps-mock-uid") || localStorage.getItem("rps-mock-uid");
  if (!uid) { uid = "u" + Math.random().toString(36).slice(2, 9); localStorage.setItem("rps-mock-uid", uid); }
  let admin = sessionStorage.getItem("rps-mock-admin") === "1";
  const wait = () => new Promise(r => setTimeout(r, 60));
  const revealed = date => { const day = col(load(), "days")[date]; return day && now() >= day.revealAt; };

  return {
    async init() { await wait(); return this.me(); },
    me() { return { uid, email: admin ? "admin@example.com" : "", anonymous: !admin }; },
    async getSettings() { return { ...DEFAULT_TIMES, ...(load().settings?.main || {}) }; },
    async getDay(date) {
      await wait(); const x = col(load(), "days")[date];
      if (!x) return null;
      if (!admin && now() < x.openAt) return { locked: true };
      return x;
    },
    async getRoster(cls) { return col(load(), "rosters")[cls]?.names || []; },
    async listLocks(date, cls) { return Object.values(col(load(), "locks")).filter(l => l.date === date && l.cls === cls); },
    watchLocks(date, cb) {
      const fire = () => cb(Object.values(col(load(), "locks")).filter(l => l.date === date));
      fire(); const t = setInterval(fire, 1500);
      return () => clearInterval(t);
    },
    async startPlay(date, cls, name) {
      await wait();
      const db = load(), id = playId(date, cls, name), day = col(db, "days")[date];
      if (!day || now() < day.openAt || now() >= day.revealAt) throw new BackendError("device");
      if (col(db, "devlocks")[`${date}_${uid}`]) throw new BackendError("device");
      if (col(db, "locks")[id]) throw new BackendError("taken");
      col(db, "devlocks")[`${date}_${uid}`] = { date };
      col(db, "locks")[id] = { date, cls, name, at: now() };
      col(db, "plays")[id] = { date, cls, name, uid, answers: [], done: false };
      save(db); return id;
    },
    async saveAnswer(id, date, qi, ans, answers, done) {
      await wait();
      const db = load(), p = col(db, "plays")[id];
      if (!p || p.uid !== uid || p.done) throw new BackendError("denied");
      p.answers = answers; p.done = done;
      const c = col(db, "counts")[date];
      c.n[qi] = (c.n[qi] || 0) + 1;
      if (ans.ci >= 0) { c.c[qi] ||= {}; c.c[qi][ans.ci] = (c.c[qi][ans.ci] || 0) + 1; }
      save(db);
    },
    async getCounts(date) { return admin || revealed(date) ? col(load(), "counts")[date] || null : undefined; },
    async getKey(date) { return admin || revealed(date) ? col(load(), "keys")[date] || null : undefined; },
    async listPlays(date) {
      if (!admin && !revealed(date)) throw new BackendError("denied");
      return Object.entries(col(load(), "plays")).filter(([, p]) => p.date === date).map(([id, p]) => ({ id, ...p }));
    },
    async signIn() { admin = true; sessionStorage.setItem("rps-mock-admin", "1"); return this.me(); },
    async signOut() { admin = false; sessionStorage.removeItem("rps-mock-admin"); },
    async isAdmin() { return admin && !!col(load(), "admins")[uid]; },
    async ownerExists() { return !!load().meta?.owner; },
    async claimOwner() { const db = load(); col(db, "meta").owner = { uid }; col(db, "admins")[uid] = {}; save(db); },
    async addAdmin(u) { const db = load(); col(db, "admins")[u] = {}; save(db); },
    async saveSettings(s) { const db = load(); col(db, "settings").main = s; save(db); },
    async saveRoster(cls, names) { const db = load(); col(db, "rosters")[cls] = { names }; save(db); },
    async importDay(date, day, key, keepCounts) {
      const db = load();
      col(db, "days")[date] = day; col(db, "keys")[date] = key;
      if (keepCounts) col(db, "counts")[date].revealAt = day.revealAt;
      else col(db, "counts")[date] = { revealAt: day.revealAt, n: {}, c: {} };
      save(db);
    },
    async countsExist(date) { return !!col(load(), "counts")[date]; },
    async saveAnswerLists(date, questions, key, plays, counts) {
      const db = load();
      col(db, "days")[date].questions = questions;
      Object.assign(col(db, "keys")[date], key);
      for (const p of plays) col(db, "plays")[p.id].answers = p.answers;
      if (counts) Object.assign(col(db, "counts")[date], { n: counts.n, c: counts.c });
      save(db);
    },
    async updateTimes(date, openAt, revealAt) {
      const db = load(); Object.assign(col(db, "days")[date], { openAt, revealAt });
      col(db, "counts")[date].revealAt = revealAt; save(db);
    },
    async listDays() { return Object.entries(col(load(), "days")).map(([date, x]) => ({ date, ...x })); },
    async deleteDay(date) { const db = load(); ["days", "keys", "counts"].forEach(c => delete col(db, c)[date]); save(db); },
    async resetPlay(p) {
      const db = load();
      delete col(db, "plays")[p.id]; delete col(db, "locks")[p.id]; delete col(db, "devlocks")[`${p.date}_${p.uid}`];
      const c = col(db, "counts")[p.date];
      (p.answers || []).forEach((a, qi) => { if (!a) return; c.n[qi]--; if (a.ci >= 0) c.c[qi][a.ci]--; });
      save(db);
    }
  };
}

export const api = MOCK ? mockBackend() : firebaseBackend();
