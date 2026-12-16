# OmniTrivia on Foundry: a practice project

A practice [Palantir Foundry](https://www.palantir.com/docs/foundry/) project on
the free Developer Tier, built from OmniTrivia's data. The point is to learn the
Ontology (object types, links, actions) and Workshop on data you already know.

**Nothing here is part of the app.** No file under `foundry/` is imported by
`src/`, built by Vite, served by the site or read by the worker. The scripts
read `questions.csv` and the public question bank and write to `foundry/seed/`.

## Where it stands

| Piece | State |
|---|---|
| Audit of the app's data | Done: [docs/01-source-data.md](docs/01-source-data.md) |
| Ontology design | Done, as an outline: [docs/02-ontology.md](docs/02-ontology.md), [ontology/ontology.json](ontology/ontology.json) |
| First Workshop app design | Done, as an outline: [docs/03-workshop-app.md](docs/03-workshop-app.md) |
| Seed datasets | Built and checked: [seed/](seed/) |
| Foundry account | **Not started. The owner signs up.** |
| Anything built in Foundry | Not started: [docs/04-build-runbook.md](docs/04-build-runbook.md) is the step list |

## The design in one screen

```mermaid
erDiagram
    TriviaCategory ||--o{ TriviaQuestion : "has"
    TriviaCategory ||--o{ TriviaRound : "played as"
    TriviaGameNight ||--o{ TriviaRound : "has"
    TriviaGameNight ||--o{ TriviaPlayer : "seats"
    TriviaRound }o--o{ TriviaQuestion : "asks"
    TriviaRound ||--o{ TriviaAnswer : "collects"
    TriviaPlayer ||--o{ TriviaAnswer : "gives"
    TriviaQuestion ||--o{ TriviaAnswer : "receives"
```

- **6 object types**, **8 link types** (one many-to-many), **6 action types**.
- **First Workshop app:** *Question Bank Desk*: browse and filter the bank, see
  how each question has played, flag or retire one. A second page reviews a
  night.

## What is real and what is not

| Dataset | Rows | Real? |
|---|---|---|
| `seed/categories.csv` | 30 | **Real.** The question bank's categories. |
| `seed/questions.csv` | 3,951 | **Real.** Every row of the question bank, answer key included. |
| `seed/category_insights.csv` | 0 | Header only: the shape of the app's INSIGHTS export, for a real one. |
| `seed/game_nights.csv` | 12 | **Synthetic.** |
| `seed/rounds.csv` | 72 | **Synthetic.** |
| `seed/round_questions.csv` | 360 | **Synthetic** pairings of real questions. |
| `seed/players.csv` | 138 | **Synthetic.** Made-up handles. |
| `seed/answers.csv` | 4,140 | **Synthetic.** |

OmniTrivia keeps no history of games, so there are no real game nights to load.
[docs/01-source-data.md](docs/01-source-data.md) says why, and what it would
take to get real ones. The synthetic nights are dealt from the real bank and
scored with the app's point rules, and every synthetic row carries
`is_synthetic = true`. **Do not read them as how anybody played.**

**The app has no teams.** Every seat is one player. "Teams" in this project is
the `TriviaPlayer` object type; a real team object is a phase 2 idea in
[docs/02-ontology.md](docs/02-ontology.md).

## Commands

Run from the repository root. Node 18 or later, no install needed.

```bash
# Rebuild seed/ from the live question bank (needs the network)
node foundry/scripts/build-seed.mjs

# Rebuild from questions.csv instead (offline, 50 questions)
node foundry/scripts/build-seed.mjs --offline

# Rebuild from a CSV export of the bank you already have
node foundry/scripts/build-seed.mjs --bank path/to/export.csv

# Check seed/ against ontology/ontology.json
node foundry/scripts/check-seed.mjs
```

The build is deterministic: the same bank gives the same files, so a rebuild
after the sheet is edited shows up in `git diff` as what changed.

## Layout

| Path | What it is |
|---|---|
| `docs/01-source-data.md` | Where OmniTrivia's data lives and what can be exported |
| `docs/02-ontology.md` | Object types, links and actions, with the reasons |
| `docs/03-workshop-app.md` | The first Workshop app, page by page |
| `docs/04-build-runbook.md` | Sign-up to working app, as a checklist |
| `ontology/ontology.json` | The design as data, checked against the seed |
| `scripts/build-seed.mjs` | Builds `seed/` |
| `scripts/check-seed.mjs` | Checks `seed/` against the design |
| `seed/` | The eight CSV files to upload |
