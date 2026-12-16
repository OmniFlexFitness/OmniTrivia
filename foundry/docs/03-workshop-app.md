# 3. The first Workshop app: Question Bank Desk

[Workshop](https://www.palantir.com/docs/foundry/workshop/overview) builds
applications on Ontology objects: it reads objects, writes through actions, and
is laid out from widgets. This is the first one to build.

## Why this app first

- **It runs on the real data.** The bank is the only real dataset, so the first
  app should be about the bank.
- **It answers a question the app cannot.** OmniTrivia's review screen shows
  one night's questions. Nothing shows all 3,951 at once, by category and
  format, with a way to mark the bad ones.
- **It uses each Workshop basic once:** a filtered object set, a selection that
  drives a detail panel, a chart, and buttons that run actions.

## Who uses it, and for what

The host, at a desk, before a night:

1. "What is in the bank for Geography, and of which formats?"
2. "Which questions have no explanation?"
3. "This answer is out of date." → flag it, with a reason.
4. "Show me everything flagged." → fix the sheet, clear the flag.
5. "How did last week's night go?" (page 2, synthetic data for now)

## Page 1: Question bank

```text
+--------------------------------------------------------------------------+
| QUESTION BANK DESK                                                        |
+------------------+------------------+------------------+-----------------+
| Questions  3,951 | Categories   30  | Flagged      0   | No explanation  |
|                  |                  |                  |            310  |
+------------------+------------------+------------------+-----------------+
| FILTERS      | QUESTIONS (table)                    | SELECTED QUESTION  |
| Category     | Question | Category | Type | Status  | text               |
| Type         | ...      | ...      | ...  | ...     | options, answer    |
| Status       | ...      | ...      | ...  | ...     | explanation        |
| Playable     |                                      | asked N, right N%  |
| Has explan.  |                                      | [Flag] [Clear]     |
|              |                                      | [Retire]           |
+--------------+--------------------------------------+--------------------+
| QUESTIONS BY CATEGORY, split by type (bar chart)                          |
+--------------------------------------------------------------------------+
```

| Widget | Shows | Fed by |
|---|---|---|
| **Filter List** | `categoryName`, `questionType`, `status`, `isPlayable`, `hasExplanation` | All `TriviaQuestion` objects |
| **Metric Card** × 4 | Count of questions; count of categories; count where `status = flagged`; count where `hasExplanation = false` | The unfiltered set, so the totals do not move with the filters |
| **Object Table** | `questionText`, `categoryName`, `questionType`, `status`, `timesAsked`, `answerCount`, `correctRate` | The filtered set |
| **Object View** (or a property list) | The selected question in full | The table's selection |
| **Button Group** | *Flag question*, *Clear flag*, *Retire question*, each with the selected question passed in | The table's selection |
| **XY Chart** | Bar chart: count of questions by `categoryName`, segmented by `questionType` | The filtered set |

**Variables:** one object set of all questions, one filtered object set (the
Filter List's output), one selected object (the table's active row).

**Done when:**

- [ ] Filtering to one category and one type changes the table and the chart.
- [ ] Selecting a row fills the detail panel.
- [ ] Flagging the broken *Succession* question (`isPlayable = false`) changes
      its status in the table and moves the Flagged card from 0 to 1.
- [ ] Clearing the flag puts both back.

## Page 2: Night review

Synthetic data. Label the page so nobody takes it for real results.

```text
+--------------------------------------------------------------------------+
| NIGHT REVIEW                                   (synthetic practice data)  |
+----------------+---------------------------------------------------------+
| NIGHTS (list)  | Trivia Night 2026-09-09   free-for-all   13 players     |
| 2026-11-25     | Champion: Static Lynx                    [Add note]     |
| 2026-11-18     +----------------------------+----------------------------+
| ...            | LEADERBOARD (table)        | ROUNDS (table)             |
|                | place, name, score, right  | #, category, questions     |
|                +----------------------------+----------------------------+
|                | CORRECT RATE BY CATEGORY (bar chart, this night)        |
+----------------+---------------------------------------------------------+
```

| Widget | Shows | Fed by |
|---|---|---|
| **Object List** | Game nights, newest first | All `TriviaGameNight` objects |
| **Object Table** (leaderboard) | `finalPlace`, `name`, `finalScore`, `questionsCorrect` | Selected night → `gameNightPlayers` |
| **Object Table** (rounds) | `roundNumber`, category, `questionCount` | Selected night → `gameNightRounds` |
| **XY Chart** | Share of answers with `isCorrect = true`, by `categoryId` | Selected night → rounds → `roundAnswers` |
| **Button Group** | *Add note*, *Plan game night* | Selected night |

This page is the practice for **link traversal**: every widget but the list
starts from the selected night and walks a link.

## Not in the first app

- Editing a question's text. The sheet is the source of truth, and an edit made
  only in Foundry would be lost on the next seed build.
- Anything for players or the room. This is the host's back office.
- AIP or any model call. Get objects, links and actions working first.
