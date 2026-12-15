// ---- RP Summit settings ----
// The Firebase web config is not a secret: it only says which project to talk to.
// Who may read or write what is decided by firestore.rules.
export const FIREBASE = {
  apiKey: "AIzaSyB9BYOQTWeea5YT4onNVC4pE4oXfJvCeDo",
  authDomain: "rps-daily-game.firebaseapp.com",
  projectId: "rps-daily-game",
  storageBucket: "rps-daily-game.firebasestorage.app",
  messagingSenderId: "91665017274",
  appId: "1:91665017274:web:22cc167b0e328a630b1583"
};

export const GAME_NAME = "RP Summit";
export const SCHOOL = "Richmond Park International Secondary School";

// Teams. "Staff" has no name list: teachers type their own name.
export const CLASSES = ["1A", "1B", "1C", "2A", "2B", "2C", "3A", "3B", "3C", "4A", "4B", "4C"];
export const STAFF = "Staff";
export const TEAMS = [...CLASSES, STAFF];

// Class-list files exported as report_57.xlsx ... report_68.xlsx: 57 is 1A, 58 is 1B and so on.
export const ROSTER_FILE_FIRST_NUMBER = 57;

export const QUESTIONS_PER_DAY = 5;
export const SECONDS_PER_QUESTION = 20;

// Default times (the admin page can change them; Sarajevo time).
export const DEFAULT_TIMES = { openTime: "07:30", revealTime: "12:55", endTime: "13:25" };

// Rarity tiers, from rarest to most common. share = how many players gave the same answer / players who answered.
export const TIERS = [
  { id: "eagle",  name: "Eagle",  points: 100, note: "Only you" },
  { id: "summit", name: "Summit", points: 85,  max: 0.03 },
  { id: "peak",   name: "Peak",   points: 65,  max: 0.08 },
  { id: "ridge",  name: "Ridge",  points: 45,  max: 0.15 },
  { id: "forest", name: "Forest", points: 25,  max: 0.30 },
  { id: "valley", name: "Valley", points: 10,  max: 1.01 }
];
export const MISS = { id: "miss", name: "Off the trail", points: 0 };

// Points turn into metres: a perfect day reaches the top of Maglić.
export const TOP_METRES = 2386;
export const LANDMARKS = [
  { name: "Igman", m: 1502 },
  { name: "Trebević", m: 1627 },
  { name: "Jahorina", m: 1916 },
  { name: "Bjelašnica", m: 2067 },
  { name: "Treskavica", m: 2088 },
  { name: "Maglić", m: 2386 }
];

// Where the game is published (used for the QR code).
export const PLAY_URL = "https://tariksulic-rps.github.io/rps-daily-challenge/";
