# 4. Build runbook: from sign-up to a working app

A checklist. Steps marked **(owner)** need the account and cannot be done from
the repository.

> [!NOTE]
> The names of Foundry's applications and widgets here are taken from its
> documentation in December 2026. The exact buttons were not clicked through
> on a live enrollment while writing this, because there is no account yet.
> Where a step and the screen disagree, the linked Palantir page wins.

## 0. Before you start

- [ ] **(owner)** Sign up for the free Developer Tier. Palantir's developer
      docs link the sign-up
      ([developers](https://palantir.com/docs/foundry/developers)); it is
      offered in supported countries only.
- [ ] **(owner)** Open **Control Panel → Your Plan** and write down the caps on
      object types, link types, action types and users. This design needs 6, 8
      and 6.
- [ ] **(owner)** Take Palantir's
      [Speedrun: your first end-to-end workflow](https://learn.palantir.com/speedrun-your-first-e2e-workflow/1791012).
      It is the same path as this runbook (upload, Pipeline Builder, object
      type, Workshop) on their sample data. An hour there saves several here.
- [ ] Get the seed files: download `foundry/seed/` from GitHub, or run
      `node foundry/scripts/build-seed.mjs` for a fresh copy of the bank.

## 1. Project and raw data

- [ ] Create a project named `OmniTrivia Practice` with folders `raw`,
      `pipeline`, `ontology`, `apps`.
- [ ] Upload the seven CSV files with rows into `raw`, one dataset each
      ([manually upload data](https://palantir.com/docs/foundry/projects/manually-upload-data/)).
      Skip `category_insights.csv`: it is empty.
- [ ] Open each dataset and check the row count against this table.

| Dataset | Rows |
|---|---|
| `categories` | 30 |
| `questions` | 3,951 |
| `game_nights` | 12 |
| `rounds` | 72 |
| `round_questions` | 360 |
| `players` | 138 |
| `answers` | 4,140 |

- [ ] In `questions`, check that a question with a comma and a quotation mark
      in it came through whole (row 2, the *Grey's Anatomy* one). If the count
      is off, the CSV parser split a quoted field.

## 2. Pipeline

One pipeline in [Pipeline Builder](https://www.palantir.com/docs/foundry/building-pipelines/create-batch-pipeline-pb).

- [ ] Add the seven datasets as inputs.
- [ ] **Cast types.** Uploaded CSV columns may all arrive as strings. Cast to
      the types in [`ontology.json`](../ontology/ontology.json): the `is_*`,
      `has_*`, `answered` and `type_was_inferred` columns to Boolean, counts,
      points, places and seconds to Integer, `credit` and `time_left_seconds`
      to Double, `held_on` to Date.
- [ ] **Rename columns** to the property names (`question_id` → `questionId`),
      or let the object type's property mapping do it.
- [ ] **Build the play history.** Aggregate `answers` by `question_id`:
      count of **distinct `round_id`** as `timesAsked`, count of rows as
      `answerCount`, mean of `is_correct` as `correctRate`. `answers` has one
      row per player, so a count of rows is the size of the room, not how often
      the question came up. Left-join that onto `questions`. Most questions
      have never been asked: leave their `timesAsked` and `answerCount` at 0
      and `correctRate` empty.
- [ ] Add an **object type output** for each of the six object types
      ([add an Ontology output](https://www.palantir.com/docs/foundry/pipeline-builder/outputs-add-ontology-output)),
      with the primary key and title from
      [02-ontology.md](02-ontology.md).
- [ ] Add the `round_questions` join as a **link** output, or leave it as a
      dataset and attach it in step 3.
- [ ] Deploy and build.

**Check:** the build is green. A duplicate primary key fails it, and
`check-seed.mjs` has already shown there are none, so a failure here means a
cast or a join changed the rows.

## 3. Ontology

In Ontology Manager.

- [ ] Confirm the six object types exist with the row counts above.
- [ ] Add `flagReason` (String) to `TriviaQuestion`. It has no column.
- [ ] Create the seven one-to-many link types from the table in
      [02-ontology.md](02-ontology.md), each on its foreign key
      ([create a link type](https://www.palantir.com/docs/foundry/object-link-types/create-link-type)).
- [ ] Create `roundQuestions` as many-to-many on the `round_questions` join
      table.
- [ ] Create the five phase 1 action types
      ([action types](https://www.palantir.com/docs/foundry/action-types/overview)).
      Start with `flagQuestion` and test it before making the rest.

**Check:** open one `TriviaGameNight` object. It should show 6 rounds and 8 to
14 players. Open one of its rounds: 5 questions.

## 4. Workshop

- [ ] Build page 1 of [03-workshop-app.md](03-workshop-app.md), in this order:
      table, filters, detail panel, buttons, metric cards, chart.
- [ ] Run its **Done when** list.
- [ ] Build page 2.

## 5. Write down what you learned

- [ ] Note in `foundry/README.md` what the tier's caps turned out to be, and
      any step here that did not match the screen.
- [ ] Decide on phase 2 ([02-ontology.md](02-ontology.md)).

## When the question bank changes

1. `node foundry/scripts/build-seed.mjs`
2. `node foundry/scripts/check-seed.mjs`
3. Upload the new `questions.csv` and `categories.csv` over the old datasets
   and rebuild the pipeline.

A question whose wording or category changed gets a new `questionId`, so its
old object goes and its flag and history go with it. A fixed typo is a new
question as far as Foundry is concerned. That is the price of having no id in
the sheet. Adding an `id` column to the bank would remove it.
