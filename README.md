# RP Summit – Richmond Park daily climb

A daily rare-answer challenge for Richmond Park students. Every school day there is one subject and 5 questions, and each question has many right answers. Students get 20 seconds per answer. The fewer people who give the same answer, the higher they climb, up to Maglić (2,386 m).

- **Phone page:** `index.html`. Students scan the QR code on the TV, pick their class and name, and play once per day. Each phone can also be used only once per day.
- **TV page:** `tv.html`. In the morning it shows the QR code and live sign-ups by class. From the reveal time (12:55) it shows the class ranking, the top climbers and the rarest answers. The school TV app (`school-tv-display`) shows this page as a slide and gives it the screen during lunch.
- **Admin page:** `admin.html`. Sign in with Google to upload class lists and question files, see today's answers, let a student play again, and change the times.

## How it works

- Data lives in Firebase (project `rps-daily-game`), and `firestore.rules` decides who may read and write what.
- The site is served free by GitHub Pages from this repository.
- **Answers are never stored in this repository**, because it is public. Question files are uploaded on the admin page. The answer lists are saved in Firebase as short hashes, so students can't read them before lunch.
- Rarity is counted from the school's own answers:

| Tier | Who gave the same answer | Points |
|---|---|---|
| Eagle | Only you | 100 |
| Summit | 3% of players or fewer | 85 |
| Peak | 8% or fewer | 65 |
| Ridge | 15% or fewer | 45 |
| Forest | 30% or fewer | 25 |
| Valley | More than 30% | 10 |

  A wrong answer, a blank or running out of time scores 0. 500 points equal 2,386 m.
- Typing mistakes of one letter are accepted in answers that are 5 or more letters long.
- **Class score** is the average height of that class's players. Staff play as their own team and type their name.

## Season, badges, ratings and suggestions

- **Season leaderboard:** the admin page adds up every revealed day between the season's dates (admin → Season leaderboard) into one record, `season/<id>`. It updates by itself when the admin page opens and after answers are accepted. Phones and the TV read that one record and add today's results on top at lunch.
  - A student's season height is the sum of their daily metres. A class's season height is the sum of its daily average heights.
  - **Streak:** climbs on game days in a row (days without a climb, like holidays, don't break it).
  - **Badges** are listed in `js/season.js`.
- **Question rating:** after the results, phones can rate the day's questions once (too easy, just right, too hard). Admin shows the totals in the day view.
- **Suggest a question:** after the results, students can send up to 3 questions a day. Only admins can read them (admin → Suggested questions).
- **Student-made days:** a question can have `"by": "Name, class"`. The phone shows "Question by …", and the TV shows the names (and "student-made" when every question has one).

## Question file format

```json
{ "days": {
  "2027-02-01": { "subject": "ICT", "questions": [
    { "q": "Name a programming language", "answers": ["Python", "JavaScript|JS", "C++|cpp"] },
    { "q": "Name a type of tree", "by": "Amina H., 3B", "answers": ["oak", "birch", "pine"] }
  ] }
} }
```

Each day needs exactly 5 questions. To accept other spellings of an answer, add them after a `|`; the first spelling is the one shown on the TV.

## Trying it without real data

Add `?mock=1` to any page, for example `admin.html?mock=1`. This uses a pretend database inside your browser. To pretend it's a different moment, add `&date=2026-12-16&time=10:00`.

## Files

```
index.html  tv.html  admin.html
css/style.css
js/config.js     settings: classes, times, tiers, Firebase project
js/common.js     answer matching, scoring, mountain picture
js/backend.js    Firebase (and the pretend test database)
js/season.js     season leaderboard, streaks and badges
js/play.js  js/tv.js  js/admin.js
firestore.rules  paste into Firebase console → Firestore → Rules
vendor/          QR code and spreadsheet libraries
```
