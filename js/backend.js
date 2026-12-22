// Data layer. Talks to Firebase, or to a pretend in-browser database when the page is opened with ?mock=1
// (handy for trying the game without touching the real data).
//
// Scoreboards: while students play, every answer is also written into ONE scoreboard record per school per day
// (counts/<date>_<school>: how often each answer was given + each player's answers). At lunch every phone and TV
// reads only those few records and works out the rankings itself, so 1,000 players stay well inside the free plan.
import { FIREBASE, DEFAULT_TIMES, DEFAULT_SCHOOLS } from "./config.js";
import { slug, now } from "./common.js";

const params = new URLSearchParams(location.search);
if (params.has("mock")) sessionStorage.setItem("rps-mock", params.get("mock"));
export const MOCK = sessionStorage.getItem("rps-mock") === "1";
export const playId = (date, school, cls, name) => `${date}_${school}_${slug(cls)}_${slug(name)}`;
// a name belongs to one phone at a time: claims/<school>_<class>_<name>
export const claimId = (school, cls, name) => `${school}_${slug(cls)}_${slug(name)}`;
const CODE_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const cleanCode = c => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const newJoinCode = () => Array.from({ length: 6 }, () => CODE_ABC[rnd(CODE_ABC.length)]).join("");
const newPin = () => String(rnd(10000)).padStart(4, "0");
export const boardKey = (cls, name) => `${slug(cls)}~${slug(name)}`;
const shardId = (date, school) => `${date}_${school}`;
// Richmond Park International's class lists were saved before schools existed (rosters/1A …)
const LEGACY_SCHOOL = "rpi";

export class BackendError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

// =====================================================================
// Firebase
// =====================================================================
function firebaseBackend() {
  const SDK = params.get("sdk") || "https://www.gstatic.com/firebasejs/10.12.2/";
  let A, F, auth, db, user = null, schoolsCache = null;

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
  const api = {
    init, me,
    async getSettings() { return { ...DEFAULT_TIMES, ...(await get("settings", "main") || {}) }; },
    async getSchools() {
      if (!schoolsCache) schoolsCache = (await get("settings", "schools"))?.list || DEFAULT_SCHOOLS;
      return schoolsCache;
    },
    async getDay(date) {
      const x = await get("days", date);
      if (x === undefined) return { locked: true };
      return x && { ...x, openAt: ms(x.openAt), revealAt: ms(x.revealAt) };
    },
    async getRoster(school, cls) {
      const r = await get("rosters", `${school}_${cls}`);
      if (r) return r.names || [];
      if (school === LEGACY_SCHOOL) return (await get("rosters", cls))?.names || [];
      return [];
    },
    async listLocks(date, school, cls) {
      const q = F.query(F.collection(db, "locks"), F.where("date", "==", date), F.where("school", "==", school), F.where("cls", "==", cls));
      return (await F.getDocs(q)).docs.map(x => x.data());
    },
    watchLocks(date, cb) {
      const q = F.query(F.collection(db, "locks"), F.where("date", "==", date));
      return F.onSnapshot(q, s => cb(s.docs.map(x => ({ school: LEGACY_SCHOOL, ...x.data(), at: ms(x.data().at) || now() }))), () => cb(null));
    },
    async startPlay(date, school, cls, name) {
      const id = playId(date, school, cls, name);
      const b = F.writeBatch(db);
      const t = F.serverTimestamp();
      b.set(d("devlocks", `${date}_${user.uid}`), { date, at: t });
      b.set(d("locks", id), { date, school, cls, name, at: t });
      b.set(d("plays", id), { date, school, cls, name, claim: claimId(school, cls, name), uid: user.uid, answers: [], done: false, at: t });
      try { await b.commit(); return id; }
      catch (e) {
        if (e.code !== "permission-denied") throw e;
        if (await get("locks", id)) throw new BackendError("taken");
        throw new BackendError("device");
      }
    },
    async saveAnswer(p, qi, ans, answers, done) {
      const b = F.writeBatch(db);
      b.update(d("plays", p.id), { answers, done });
      const entry = { n: p.name, k: p.cls, a: answers.map(x => x ? x.ci : -1), t: Math.round(answers.reduce((s, x) => s + (x?.s || 0), 0) * 10) / 10 };
      const data = { date: p.date, n: { [qi]: F.increment(1) }, b: { [boardKey(p.cls, p.name)]: entry } };
      if (ans.ci >= 0) data.c = { [qi]: { [ans.ci]: F.increment(1) } };
      b.set(d("counts", shardId(p.date, p.school)), data, { merge: true });
      await b.commit();
    },
    // ---- the school code: a phone that knows it may read student names (members/<uid>) ----
    async membership() { return (await get("members", user.uid))?.code || null; },
    async join(code) {
      try { await F.setDoc(d("members", user.uid), { code: cleanCode(code), at: F.serverTimestamp() }); return true; }
      catch (e) { if (e.code === "permission-denied") return false; throw e; }
    },
    async ensureJoinCode() {
      const x = await get("secrets", "join"); if (x?.code) return x.code;
      return api.changeJoinCode();
    },
    async changeJoinCode() { const code = newJoinCode(); await F.setDoc(d("secrets", "join"), { code }); return code; },
    // ---- whose phone is this: a name belongs to one phone, and a 4-digit code moves it to another ----
    async myName() {
      const p = await get("players", user.uid); if (!p) return null;
      const c = await get("claims", p.claim); if (!c) return null;       // moved to another phone, or released
      return { id: p.claim, uid: user.uid, school: c.school, cls: c.cls, name: c.name, pin: c.pin };
    },
    async claimName(school, cls, name) {
      const id = claimId(school, cls, name), pin = newPin(), b = F.writeBatch(db), t = F.serverTimestamp();
      b.set(d("claims", id), { school, cls, name, uid: user.uid, pin, at: t });
      b.set(d("players", user.uid), { claim: id, at: t });
      try { await b.commit(); return { id, uid: user.uid, school, cls, name, pin }; }
      catch (e) {
        if (e.code !== "permission-denied") throw e;
        const mine = await api.myName();
        if (mine?.id === id) return mine;
        throw new BackendError(mine ? "phone" : "taken");
      }
    },
    async takeName(id, pin) {
      const b = F.writeBatch(db), t = F.serverTimestamp();
      b.update(d("claims", id), { uid: user.uid, proof: `${pin}_${user.uid}`, at: t });
      b.set(d("players", user.uid), { claim: id, at: t });
      try { await b.commit(); } catch (e) { if (e.code === "permission-denied" || e.code === "not-found") return null; throw e; }
      return api.myName();
    },
    async listNames() { return (await F.getDocs(F.collection(db, "claims"))).docs.map(x => ({ id: x.id, ...x.data(), at: ms(x.data().at) })); },
    async releaseName(c) { const b = F.writeBatch(db); b.delete(d("claims", c.id)); b.delete(d("players", c.uid)); await b.commit(); },
    // has this student climbed on a day (on any phone)? And their answers, once the results are out.
    async hasPlayed(date, id) { return !!(await get("locks", `${date}_${id}`)); },
    async getPlay(date, id) { return await get("plays", `${date}_${id}`) || null; },
    async countClass(date, school, cls) {
      const q = F.query(F.collection(db, "locks"), F.where("date", "==", date), F.where("school", "==", school), F.where("cls", "==", cls));
      return (await F.getCountFromServer(q)).data().count;
    },
    async getSizes() { return (await get("settings", "sizes"))?.map || {}; },
    async saveSizes(map) { await F.setDoc(d("settings", "sizes"), { map }); },
    async saveFact(date, fact) { const b = F.writeBatch(db); b.update(d("keys", date), { fact }); b.update(d("days", date), { fact: !!fact }); await b.commit(); },
    // every school's scoreboard for a day (+ the old single counter of days before schools existed)
    async getBoards(date) {
      const schools = await api.getSchools();
      const docs = await Promise.all([...schools.map(s => get("counts", shardId(date, s.id))), get("counts", date)]);
      return {
        shards: schools.map((s, i) => ({ school: s.id, ...(docs[i] || {}) })),
        legacy: docs[schools.length] ? { n: docs[schools.length].n || {}, c: docs[schools.length].c || {} } : null
      };
    },
    async getKey(date) { return await get("keys", date) || null; },
    async listPlays(date) {
      const q = F.query(F.collection(db, "plays"), F.where("date", "==", date));
      return (await F.getDocs(q)).docs.map(x => ({ id: x.id, ...x.data() }));
    },
    // ---- reminders: this phone's address for messages (push/<uid>), no name in it ----
    async getPushInfo() { return await get("settings", "push") || null; },
    async savePush(x) { await F.setDoc(d("push", user.uid), { ...x, at: F.serverTimestamp() }); },
    async deletePush() { await F.deleteDoc(d("push", user.uid)); },
    async countPush() { return (await F.getCountFromServer(F.collection(db, "push"))).data().count; },
    async pausePush(paused) { await F.setDoc(d("settings", "push"), { paused }, { merge: true }); },
    // ---- season, ratings, suggestions ----
    async getSeason(id) { return await get("season", id) || null; },
    async getSeasonMeta() { return await get("settings", "season") || null; },
    async saveSeasonMeta(m) { await F.setDoc(d("settings", "season"), m); },
    async rateDay(date, school, v) {
      try { await F.setDoc(d("ratings", `${date}_${user.uid}`), { date, school, v, at: F.serverTimestamp() }); return true; }
      catch (e) { if (e.code === "permission-denied") return false; throw e; }
    },
    // up to 3 suggestions per phone per day (ids uid_yyyymmdd_1..3)
    async addSuggestion(x) {
      const ymd = x.date.replace(/-/g, "");
      for (let k = 1; k <= 3; k++) {
        try {
          await F.setDoc(d("suggestions", `${user.uid}_${ymd}_${k}`), { school: x.school, cls: x.cls, name: x.name, subject: x.subject, q: x.q, answers: x.answers, uid: user.uid, at: F.serverTimestamp() });
          return true;
        } catch (e) { if (e.code !== "permission-denied") throw e; }
      }
      return false;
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
    async saveSchools(list) { await F.setDoc(d("settings", "schools"), { list }); schoolsCache = list; },
    async saveRoster(school, cls, names) { await F.setDoc(d("rosters", `${school}_${cls}`), { names }); },
    async importDay(date, day, key) {
      const T = F.Timestamp.fromMillis;
      const b = F.writeBatch(db);
      b.set(d("days", date), { ...day, openAt: T(day.openAt), revealAt: T(day.revealAt) });
      b.set(d("keys", date), { ...key, revealAt: T(day.revealAt) });
      await b.commit();
    },
    // admin: replace one day's questions/answer lists, fix players' answers and rewrite the scoreboards
    async saveAnswerLists(date, questions, key, plays, boards) {
      const b = F.writeBatch(db);
      b.update(d("days", date), { questions });
      b.set(d("keys", date), key, { merge: true });
      for (const p of plays) b.update(d("plays", p.id), { answers: p.answers });
      for (const [school, s] of Object.entries(boards.shards || {})) b.set(d("counts", shardId(date, school)), { date, ...s });
      if (boards.legacy) b.update(d("counts", date), boards.legacy);
      await b.commit();
    },
    // admin: answers marked "Not an answer" (hidden from the rejected list), per question
    async saveDismissed(date, dismissed) { await F.setDoc(d("keys", date), { dismissed }, { merge: true }); },
    async updateTimes(date, openAt, revealAt) {
      const T = F.Timestamp.fromMillis, b = F.writeBatch(db);
      b.update(d("days", date), { openAt: T(openAt), revealAt: T(revealAt) });
      b.update(d("keys", date), { revealAt: T(revealAt) });
      await b.commit();
    },
    async saveSeason(season) { await F.setDoc(d("season", season.id), { ...season, updatedAt: F.serverTimestamp() }); },
    async listRatings(date) {
      const q = F.query(F.collection(db, "ratings"), F.where("date", "==", date));
      return (await F.getDocs(q)).docs.map(x => x.data());
    },
    async listSuggestions() {
      return (await F.getDocs(F.collection(db, "suggestions"))).docs.map(x => ({ id: x.id, ...x.data(), at: ms(x.data().at) }));
    },
    async updateSuggestion(id, data) { await F.updateDoc(d("suggestions", id), data); },
    async deleteSuggestion(id) { await F.deleteDoc(d("suggestions", id)); },
    async listDays() {
      return (await F.getDocs(F.collection(db, "days"))).docs.map(x => ({ date: x.id, ...x.data(), openAt: ms(x.data().openAt), revealAt: ms(x.data().revealAt) }));
    },
    async deleteDay(date) {
      const b = F.writeBatch(db);
      ["days", "keys", "counts"].forEach(c => b.delete(d(c, date)));
      for (const s of await api.getSchools()) b.delete(d("counts", shardId(date, s.id)));
      await b.commit();
    },
    // true only when the server answers that this climb doesn't exist (any more)
    async wasReset(id) { return (await get("locks", id)) === null; },
    async resetPlay(p) {
      const b = F.writeBatch(db);
      b.delete(d("plays", p.id)); b.delete(d("locks", p.id)); b.delete(d("devlocks", `${p.date}_${p.uid}`));
      const args = [];
      (p.answers || []).forEach((a, qi) => {
        if (!a) return;
        args.push(new F.FieldPath("n", String(qi)), F.increment(-1));
        if (a.ci >= 0) args.push(new F.FieldPath("c", String(qi), String(a.ci)), F.increment(-1));
      });
      if (p.school) {
        const ref = d("counts", shardId(p.date, p.school));
        if (await get("counts", shardId(p.date, p.school))) b.update(ref, new F.FieldPath("b", boardKey(p.cls, p.name)), F.deleteField(), ...args);
      } else if (args.length && await get("counts", p.date)) b.update(d("counts", p.date), ...args);
      await b.commit();
    }
  };
  return api;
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
  const schoolsOf = db => db.settings?.schools?.list || DEFAULT_SCHOOLS;

  const api = {
    async init() { await wait(); return api.me(); },
    me() { return { uid, email: admin ? "admin@example.com" : "", anonymous: !admin }; },
    async getSettings() { return { ...DEFAULT_TIMES, ...(load().settings?.main || {}) }; },
    async getSchools() { return schoolsOf(load()); },
    async membership() { const db = load(); return admin || !db.secrets?.join ? "open" : col(db, "members")[uid]?.code || null; },
    async join(code) { const db = load(); if (cleanCode(code) !== db.secrets?.join?.code) return false; col(db, "members")[uid] = { code: cleanCode(code) }; save(db); return true; },
    async ensureJoinCode() { return load().secrets?.join?.code || api.changeJoinCode("MCKTST"); },
    async changeJoinCode(code = newJoinCode()) { const db = load(); col(db, "secrets").join = { code }; save(db); return code; },
    async myName() {
      const db = load(), p = col(db, "players")[uid], c = p && col(db, "claims")[p.claim];
      return c && c.uid === uid ? { id: p.claim, uid, school: c.school, cls: c.cls, name: c.name, pin: c.pin } : null;
    },
    async claimName(school, cls, name) {
      await wait();
      const id = claimId(school, cls, name), mine = await api.myName(), db = load();
      if (mine?.id === id) return mine;
      if (mine) throw new BackendError("phone");
      if (col(db, "claims")[id]) throw new BackendError("taken");
      col(db, "claims")[id] = { school, cls, name, uid, pin: newPin(), at: now() }; col(db, "players")[uid] = { claim: id }; save(db);
      return api.myName();
    },
    async takeName(id, pin) {
      await wait();
      const db = load(), c = col(db, "claims")[id];
      if (!c || c.pin !== pin) return null;
      c.uid = uid; col(db, "players")[uid] = { claim: id }; save(db); return api.myName();
    },
    async listNames() { return Object.entries(col(load(), "claims")).map(([id, c]) => ({ id, ...c })); },
    async releaseName(c) { const db = load(); delete col(db, "claims")[c.id]; delete col(db, "players")[c.uid]; save(db); },
    async hasPlayed(date, id) { return !!col(load(), "locks")[`${date}_${id}`]; },
    async getPlay(date, id) { const p = col(load(), "plays")[`${date}_${id}`]; return p && (p.uid === uid || revealed(date)) ? structuredClone(p) : null; },
    async countClass(date, school, cls) { return (await api.listLocks(date, school, cls)).length; },
    async getSizes() { return load().settings?.sizes || {}; },
    async saveSizes(map) { const db = load(); col(db, "settings").sizes = map; save(db); },
    async saveFact(date, fact) { const db = load(); col(db, "keys")[date].fact = fact; col(db, "days")[date].fact = !!fact; save(db); },
    async getPushInfo() { return load().settings?.push || null; },
    async savePush(x) { const db = load(); col(db, "push")[uid] = { ...x, at: now() }; save(db); },
    async deletePush() { const db = load(); delete col(db, "push")[uid]; save(db); },
    async countPush() { return Object.keys(col(load(), "push")).length; },
    async pausePush(paused) { const db = load(); Object.assign(col(db, "settings").push ||= {}, { paused }); save(db); },
    async getDay(date) {
      await wait(); const x = col(load(), "days")[date];
      if (!x) return null;
      if (!admin && now() < x.openAt) return { locked: true };
      return x;
    },
    async getRoster(school, cls) {
      if (!(await api.membership())) throw new BackendError("member");
      const r = col(load(), "rosters");
      return (r[`${school}_${cls}`] || (school === LEGACY_SCHOOL ? r[cls] : null))?.names || [];
    },
    async listLocks(date, school, cls) { return Object.values(col(load(), "locks")).filter(l => l.date === date && l.school === school && l.cls === cls); },
    watchLocks(date, cb) {
      const fire = () => cb(Object.values(col(load(), "locks")).filter(l => l.date === date));
      fire(); const t = setInterval(fire, 1500);
      return () => clearInterval(t);
    },
    async startPlay(date, school, cls, name) {
      await wait();
      const db = load(), id = playId(date, school, cls, name), day = col(db, "days")[date];
      if (!day || now() < day.openAt || now() >= day.revealAt) throw new BackendError("device");
      if (col(db, "devlocks")[`${date}_${uid}`]) throw new BackendError("device");
      if (col(db, "locks")[id]) throw new BackendError("taken");
      if (col(db, "claims")[claimId(school, cls, name)]?.uid !== uid) throw new BackendError("device");
      col(db, "devlocks")[`${date}_${uid}`] = { date };
      col(db, "locks")[id] = { date, school, cls, name, at: now() };
      col(db, "plays")[id] = { date, school, cls, name, uid, answers: [], done: false };
      save(db); return id;
    },
    async saveAnswer(p, qi, ans, answers, done) {
      await wait();
      const db = load(), pl = col(db, "plays")[p.id];
      if (!pl || pl.uid !== uid || pl.done) throw new BackendError("denied");
      pl.answers = answers; pl.done = done;
      const sh = col(db, "counts")[shardId(p.date, p.school)] ||= { date: p.date, n: {}, c: {}, b: {} };
      sh.n[qi] = (sh.n[qi] || 0) + 1;
      if (ans.ci >= 0) { sh.c[qi] ||= {}; sh.c[qi][ans.ci] = (sh.c[qi][ans.ci] || 0) + 1; }
      sh.b[boardKey(p.cls, p.name)] = { n: p.name, k: p.cls, a: answers.map(x => x ? x.ci : -1), t: Math.round(answers.reduce((s, x) => s + (x?.s || 0), 0) * 10) / 10 };
      save(db);
    },
    async getBoards(date) {
      const db = load();
      if (!admin && !revealed(date)) return { shards: schoolsOf(db).map(s => ({ school: s.id })), legacy: null };
      const c = col(db, "counts");
      return { shards: schoolsOf(db).map(s => ({ school: s.id, ...(c[shardId(date, s.id)] || {}) })), legacy: c[date] ? { n: c[date].n, c: c[date].c } : null };
    },
    async getKey(date) { return admin || revealed(date) ? col(load(), "keys")[date] || null : undefined; },
    async listPlays(date) {
      if (!admin && !revealed(date)) throw new BackendError("denied");
      return Object.entries(col(load(), "plays")).filter(([, p]) => p.date === date).map(([id, p]) => ({ id, ...p }));
    },
    async getSeason(id) { return structuredClone(col(load(), "season")[id] || null); },
    async getSeasonMeta() { return load().settings?.season || null; },
    async saveSeasonMeta(m) { const db = load(); col(db, "settings").season = m; save(db); },
    async saveSeason(season) { const db = load(); col(db, "season")[season.id] = { ...season, updatedAt: now() }; save(db); },
    async rateDay(date, school, v) {
      const db = load(), id = `${date}_${uid}`;
      if (!revealed(date) || col(db, "ratings")[id]) return false;
      col(db, "ratings")[id] = { date, school, v, at: now() }; save(db); return true;
    },
    async listRatings(date) { return Object.values(col(load(), "ratings")).filter(r => r.date === date); },
    async addSuggestion(x) {
      const db = load(), ymd = x.date.replace(/-/g, "");
      for (let k = 1; k <= 3; k++) {
        const id = `${uid}_${ymd}_${k}`;
        if (col(db, "suggestions")[id]) continue;
        col(db, "suggestions")[id] = { school: x.school, cls: x.cls, name: x.name, subject: x.subject, q: x.q, answers: x.answers, uid, at: now() };
        save(db); return true;
      }
      return false;
    },
    async listSuggestions() { return Object.entries(col(load(), "suggestions")).map(([id, x]) => ({ id, ...x })); },
    async updateSuggestion(id, data) { const db = load(); Object.assign(col(db, "suggestions")[id], data); save(db); },
    async deleteSuggestion(id) { const db = load(); delete col(db, "suggestions")[id]; save(db); },
    async signIn() { admin = true; sessionStorage.setItem("rps-mock-admin", "1"); return api.me(); },
    async signOut() { admin = false; sessionStorage.removeItem("rps-mock-admin"); },
    async isAdmin() { return admin && !!col(load(), "admins")[uid]; },
    async ownerExists() { return !!load().meta?.owner; },
    async claimOwner() { const db = load(); col(db, "meta").owner = { uid }; col(db, "admins")[uid] = {}; save(db); },
    async addAdmin(u) { const db = load(); col(db, "admins")[u] = {}; save(db); },
    async saveSettings(s) { const db = load(); col(db, "settings").main = s; save(db); },
    async saveSchools(list) { const db = load(); col(db, "settings").schools = { list }; save(db); },
    async saveRoster(school, cls, names) { const db = load(); col(db, "rosters")[`${school}_${cls}`] = { names }; save(db); },
    async importDay(date, day, key) { const db = load(); col(db, "days")[date] = day; col(db, "keys")[date] = key; save(db); },
    async saveAnswerLists(date, questions, key, plays, boards) {
      const db = load();
      col(db, "days")[date].questions = questions;
      Object.assign(col(db, "keys")[date], key);
      for (const p of plays) col(db, "plays")[p.id].answers = p.answers;
      for (const [school, s] of Object.entries(boards.shards || {})) col(db, "counts")[shardId(date, school)] = { date, ...s };
      if (boards.legacy) Object.assign(col(db, "counts")[date], boards.legacy);
      save(db);
    },
    async saveDismissed(date, dismissed) { const db = load(); col(db, "keys")[date].dismissed = dismissed; save(db); },
    async updateTimes(date, openAt, revealAt) { const db = load(); Object.assign(col(db, "days")[date], { openAt, revealAt }); save(db); },
    async listDays() { return Object.entries(col(load(), "days")).map(([date, x]) => ({ date, ...x })); },
    async deleteDay(date) {
      const db = load();
      ["days", "keys", "counts"].forEach(c => delete col(db, c)[date]);
      schoolsOf(db).forEach(s => delete col(db, "counts")[shardId(date, s.id)]);
      save(db);
    },
    async wasReset(id) { return !col(load(), "locks")[id]; },
    async resetPlay(p) {
      const db = load();
      delete col(db, "plays")[p.id]; delete col(db, "locks")[p.id]; delete col(db, "devlocks")[`${p.date}_${p.uid}`];
      const c = col(db, "counts")[p.school ? shardId(p.date, p.school) : p.date];
      if (c) {
        (p.answers || []).forEach((a, qi) => { if (!a) return; c.n[qi]--; if (a.ci >= 0) c.c[qi][a.ci]--; });
        if (c.b) delete c.b[boardKey(p.cls, p.name)];
      }
      save(db);
    }
  };
  return api;
}

export const api = MOCK ? mockBackend() : firebaseBackend();
