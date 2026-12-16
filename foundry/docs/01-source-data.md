# 1. Source data: where OmniTrivia's data lives

Read from the code on 2026-12-16 (`src/types.ts`, `src/services/`,
`firebase/database.rules.json`, `README.md`, `QUESTION_FORMAT.md`).

## The short version

- **Questions and categories are durable and exportable.** They are the only
  data OmniTrivia keeps.
- **Game nights, rounds, players, matchups and answers exist only while a game
  is running.** They are well-defined types, and nothing saves them.
- **There are no teams.** Every seat is one player.

So a Foundry project can load the real question bank today. Anything about how
nights went has to be synthetic until the app exports a finished game.

## What exists, and where

| Concept | Type in `src/types.ts` | Where it lives | Lasts | Exportable today |
|---|---|---|---|---|
| Question | `Question` | The question bank (a public Google Sheet), `questions.csv`, or a host's own file | Until edited | **Yes**: the sheet's CSV export |
| Category | `Category` | Derived from the `category` column; ten built in (`CATEGORIES` in `src/constants.ts`) | Until edited | **Yes**, with the questions |
| Category pool | `Category[]` | Host browser `localStorage` (`omnitrivia:category-pool`) | Until cleared | No |
| Category likes and votes | `CategoryInsight` | Host browser `localStorage` (`omnitrivia:category-insights`) | Until cleared | **Yes**: the INSIGHTS panel's CSV |
| Game night | `GameState` | Host tab's React state; a copy in `localStorage` and, with multiplayer on, in Firebase at `hostState/{pin}` | **30 minutes** after the last heartbeat | No |
| Round | `RoundConfig`, `BracketRound` | Inside `GameState` | With the game | No |
| Player | `Player` | Inside `GameState` | With the game | No |
| Matchup | `Matchup` | Inside `GameState.bracket` | With the game | No |
| Answer | `AnswerRecord` | Inside `GameState.lanes[].answers` | **Until the round ends** (lanes are emptied) | No |
| Team | none | Does not exist | n/a | n/a |

Two details that shape the design:

- **A player is a seat in one game.** `Player.id` is made by the device that
  joins. The app has no accounts, so the same person on two nights is two
  unrelated players. Cross-night questions ("who are the regulars") need
  identity the app does not have.
- **The Firebase copy is not a database of games.** `hostState/{pin}` holds one
  JSON string per live room, readable only by the host, and any device may
  delete a room idle for 30 minutes (`HOST_RESUME_TTL_MS`). It exists to get a
  lost game back, not to keep one.

## The question bank, measured

Read on 2026-12-16 with `node foundry/scripts/build-seed.mjs`. The app's own
check (`npm run check-question-bank`) gives the same counts.

| Measure | Value |
|---|---|
| Rows | 3,951 |
| Categories | 30 |
| Playable | 3,950 |
| Type cell blank (format inferred) | 2,511 |
| With an explanation | 3,641 |
| With a picture or map | 120 |

| Format | Questions |
|---|---|
| `MULTIPLE_CHOICE` | 2,370 |
| `TYPE_ANSWER` | 287 |
| `TRUE_FALSE` | 214 |
| `MULTI_SELECT`, `SLIDER`, `RANGE`, `NUMBER`, `PIN`, `PUZZLE`, `MATCH`, `CATEGORIZE`, `SCRAMBLE` | 120 each |

**Two things found on the way:**

- **Sheet row 14 is broken** (Binge-Worthy TV, the *Succession* question). Its
  cells are shifted one column, so the answer matches no option and the app
  leaves it out. It is in the seed with `is_playable = false`. It makes a good
  first use of the *Flag question* action. The fix belongs in the sheet.
- **The README undersells the bank**: it says "several hundred questions across
  around thirty categories". It is 3,951.

## How the seed maps to the app

| Seed column | Comes from | Note |
|---|---|---|
| `question_id` | `sha1(category_id + question text)` | The app gives a question an id only at import, and a new one each time. A Foundry primary key has to be the same on every build, so the seed makes its own. |
| `category_id` | `categoryIdFor()` in `src/services/categoryPool.ts` | Names differing only in capitals are one category, as in the app. |
| `question_type` | The `type` column, or the flowchart in `QUESTION_FORMAT.md` when blank | `type_was_inferred` says which. |
| `correct_answer`, `option_1`…`option_8` | The sheet, as written | Their meaning depends on the format (`QUESTION_FORMAT.md`). The seed does not interpret them. |
| `clock_seconds` | `questionSeconds()` in `src/services/questionTypes.ts` | The format's clock plus reading time, or the sheet's `timeLimit`. |
| `is_playable` | One of the importer's checks | Only "a multiple-choice answer is one of its options". The app checks more. |
| `status` | Not in the app | Every row starts `active`. Foundry actions change it. |

## What the synthetic nights are

`build-seed.mjs` deals twelve weekly free-for-all nights (six rounds of five)
out of the real bank, for 8 to 14 of eighteen made-up regulars.

- **Faithful to the app:** the point formula (`answerPoints` in
  `src/services/lanes.ts`: 100 for a right answer, up to 150 for speed, doubled
  on a round's last question), the free-for-all placement bonus
  (`PLACE_MULTIPLIERS`), the per-format clocks, and typed answers left out as
  they are by default.
- **Invented:** who is good at what, how fast anyone answers, which questions
  are hard. A chart of "hardest category" built on this shows the simulator's
  guesses, nothing else.
- **Left out:** brackets, matchups, the loser's bracket, round robin, match
  play, wildcards, bots, latecomers. Free-for-all is the one format with no
  pairings, which keeps the first Ontology small.

## Getting real game data later

Not part of this change, and each of these changes the app:

1. **A "download this night" button** at `GAME_OVER` on the host's screen,
   writing game night, rounds, players and matchups as CSV or JSON. The data is
   all in `GameState` at that moment except the answers.
2. **Keep the answers.** `lanes` is emptied when a round ends, so per-answer
   history needs the round's `AnswerRecord`s copied somewhere first.
3. **A stable player identity** (a chosen handle, or a team name) if nights are
   to be compared.

Recommendation: do 1 and 2 together as one small feature once the practice
Ontology has shown which questions are worth asking of the data.
