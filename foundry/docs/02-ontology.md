# 2. The Ontology: object types, links and actions

The design, with the reasons. [`ontology/ontology.json`](../ontology/ontology.json)
is the same design as data, with every property, and
`node foundry/scripts/check-seed.mjs` checks it against the seed files.

Foundry terms used here, from its documentation:

- An **object type** is the schema of a real-world entity or event; an
  **object** is one instance of it
  ([core concepts](https://www.palantir.com/docs/foundry/ontology/core-concepts)).
- A **link type** relates two object types. One-to-many links use a foreign key
  property; many-to-many links need a join table of primary key pairs
  ([create a link type](https://www.palantir.com/docs/foundry/object-link-types/create-link-type)).
- An **action type** is a set of edits to objects, properties and links that a
  user makes at once, with parameters, rules and submission criteria
  ([action types](https://www.palantir.com/docs/foundry/action-types/overview)).

## Design rules this follows

- **String primary keys, made from the data.** Foundry requires a primary key
  to be unique and recommends it be deterministic and a String; duplicates fail
  the build
  ([create an object type](https://www.palantir.com/docs/foundry/object-link-types/create-object-type),
  [properties](https://www.palantir.com/docs/foundry/object-link-types/properties-overview)).
  Every key here is a slug, a hash or a composed id. None is a row number.
- **Small.** The Developer Tier caps object, link and action types. The caps
  are listed in your own enrollment under **Control Panel → Your Plan**
  ([community answer](https://community.palantir.com/t/queries-regarding-free-tier-developer-account/5073)).
  Six, eight and six leaves room.
- **A `Trivia` prefix on every object type**, so they sort together and never
  collide with a tutorial's `Question` or `Player`.
- **One object type per CSV file**, columns in `snake_case`, properties in
  `camelCase`.

## Object types

| Object type | Backed by | Primary key | Title | Rows | Data |
|---|---|---|---|---|---|
| `TriviaCategory` | `categories.csv` | `categoryId` | `name` | 30 | Real |
| `TriviaQuestion` | `questions.csv` | `questionId` | `questionText` | 3,951 | Real |
| `TriviaGameNight` | `game_nights.csv` | `gameNightId` | `gameName` | 12 | Synthetic |
| `TriviaRound` | `rounds.csv` | `roundId` | `roundId` | 72 | Synthetic |
| `TriviaPlayer` | `players.csv` | `playerId` | `name` | 138 | Synthetic |
| `TriviaAnswer` | `answers.csv` | `answerId` | `answerId` | 4,140 | Synthetic |

### `TriviaCategory`

A subject a round is played on. From the app's `Category`.

- **Key properties:** `name`, `icon`, `color`, `isBuiltIn`, `questionCount`.
- **Why it is its own object** and not just a string on the question: rounds
  link to it too, and it is where likes and votes would land.

### `TriviaQuestion`

One question, answer key included. From the app's `Question`.

- **Content:** `questionText`, `questionType`, `correctAnswer`, `option1` to
  `option8`, `optionsDisplay`, `explanation`, `image`, `margin`, `unit`.
- **Shape:** `optionCount`, `textLength`, `clockSeconds`, `hasExplanation`,
  `typeWasInferred`, `isPlayable`.
- **Curation, Foundry-only:** `status` (`active`, `flagged`, `retired`) and
  `flagReason`. The app has neither. They are what the actions edit.
- **Play history, built in the pipeline:** `timesAsked` (distinct rounds that
  asked it), `answerCount` (answers given, one per player) and `correctRate`.
- **Options are eight String properties**, not an Array. An Array is the
  better model, and it is a good second-pass exercise in Pipeline Builder. Eight
  columns load with no transform at all, which matters more on day one.
- **`correctAnswer` is kept as written.** Its form depends on the format: an
  option's text, a number, `lat, long, km`, an order. Parsing it per format is
  the app's job (`src/services/importService.ts`), and repeating that here would
  be a second implementation to keep in step.

### `TriviaGameNight`

One game. From the durable part of the app's `GameState`.

- **Properties:** `gameName`, `heldOn`, `format`, `totalRounds`,
  `questionsPerRound`, `playerCount`, `championPlayerId`, `championName`,
  `status` (`planned`, `played`), `notes`, `isSynthetic`.
- `championName` repeats what the champion link gives. It is there so the
  night's table reads without a join.

### `TriviaRound`

One category played in one night. From `RoundConfig` and `BracketRound`.

- **Properties:** `roundNumber`, `categoryId`, `gameNightId`, `bracketSide`,
  `questionCount`.
- **Key:** `{gameNightId}-r{NN}`.

### `TriviaPlayer`

One seat in one night. From the app's `Player`.

- **Properties:** `name`, `avatar`, `isBot`, `answerPoints`, `bonusPoints`,
  `finalScore`, `finalPlace`, `questionsAnswered`, `questionsCorrect`.
- **This is what "teams" maps to.** The app seats individuals.
- **The same name on two nights is two objects.** That is true to the app, and
  it is the first real modelling problem the project runs into (see phase 2).
- **Left out on purpose:** `rejoinCode` and `rejoinProof`. They are host-side
  secrets in the app and have no business in an analytics copy.

### `TriviaAnswer`

One player's answer to one question. From `AnswerRecord`, plus where it
happened.

- **Properties:** `answered`, `isCorrect`, `credit`, `points`,
  `timeLeftSeconds`, `clockSeconds`, `questionPosition`.
- **Why an object and not a link:** it carries its own facts, and it joins
  three things (player, question, round). It is the fact table.
- **Left out:** the answer itself. The app's `Answer` is a number, a string, a
  list or a map depending on the format, which has no single property type.

## Link types

| Link | From → to | Cardinality | Held by |
|---|---|---|---|
| `categoryQuestions` | Category → Question | one-to-many | `TriviaQuestion.categoryId` |
| `categoryRounds` | Category → Round | one-to-many | `TriviaRound.categoryId` |
| `gameNightRounds` | Game Night → Round | one-to-many | `TriviaRound.gameNightId` |
| `gameNightPlayers` | Game Night → Player | one-to-many | `TriviaPlayer.gameNightId` |
| `roundQuestions` | Round ↔ Question | **many-to-many** | `round_questions.csv` (`round_id`, `question_id`) |
| `roundAnswers` | Round → Answer | one-to-many | `TriviaAnswer.roundId` |
| `playerAnswers` | Player → Answer | one-to-many | `TriviaAnswer.playerId` |
| `questionAnswers` | Question → Answer | one-to-many | `TriviaAnswer.questionId` |

- **`roundQuestions` is many-to-many because a question can be asked on more
  than one night.** It is the project's one join-table link, and the one an
  action can add to.
- **Not built as links:** Game Night → champion, and Answer → Game Night or
  Category. The foreign key properties are there, and each is reachable in two
  hops. Add them if a Workshop page needs the shortcut and the tier has room.

## Action types

| Action | Parameters | What it does | Allowed when |
|---|---|---|---|
| `flagQuestion` | question, reason | `status = flagged`, `flagReason = reason` | Not retired |
| `clearQuestionFlag` | question | `status = active`, clears `flagReason` | Flagged |
| `retireQuestion` | question | `status = retired` | Not retired |
| `planGameNight` | name, date, format, notes | Creates a Game Night with `status = planned` | Always |
| `addGameNightNote` | game night, notes | Sets `notes` | Always |
| `addQuestionToRound` (phase 2) | round, question | Adds a `roundQuestions` link | Question is active |

- **Three edit one property on one object.** That is deliberate: they are the
  simplest action there is, and the first Workshop app needs exactly them.
- **`planGameNight` creates an object**, so the ontology has one of each basic
  rule: modify, create, add a link.
- **Edits live in Foundry, not in the sheet.** A flag raised here does not
  change the Google Sheet the app plays from. Fixing a question still means
  editing the sheet and rebuilding the seed. Closing that loop is phase 3.

## Phases

| Phase | Adds | Why wait |
|---|---|---|
| **1** | Everything above except `addQuestionToRound` | Enough for the first Workshop app |
| **2** | `addQuestionToRound`; options as an Array; category likes and votes from a real INSIGHTS export; a `TriviaTeam` object (name, home venue) that players link to, created by an action | Each is one new Foundry idea at a time. `TriviaTeam` has no source in the app: it is where cross-night identity would be invented |
| **3** | `TriviaMatchup` for bracket nights; real nights from an app export; writing a fix back to the sheet | Needs the app to export a finished game first ([01-source-data.md](01-source-data.md)) |
