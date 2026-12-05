# QA-033: TrueCoach workout history import (assessment and plan)

Status: **assessment only.** Nothing has been imported and the database schema is unchanged. The next step needs a redacted TrueCoach export (one simple client, one long and messy one).

## What exists now

- **Clients** are `profiles` rows tied to a login account. Since QA-032 a coach can create a client with no app sign-up, so TrueCoach clients who never use the app can still get a profile to hold their history.
- **Logged workouts** are `workouts` rows: `id` (text), `client_id`, `done_at`, `data` (JSON). `data` holds `date`, `name`, `minutes`, `note`, `units`, `exercises[]`. Each exercise has `ex` (exercise id), `name`, `rx` (what was prescribed), `note` and `sets[]`. Each set has `t` (type), `w`, `r`, `s`, `d`, `h` and `band`. Every screen (client history, Progress, the coach's Feed and History, records and charts) reads this one shape.
- **Exercises** imported from TrueCoach earlier have ids `tc_<TrueCoach id>` (about 1,000 in the gym's list). History can point at the same ids, so movement history lines up with the imported programs.
- Today the live database holds 3 clients and 11 workouts, so the import is effectively a fresh load.

## Approach: no new tables

Imported history goes into the existing `workouts` table in the same shape, so it shows up everywhere with no screen changes. Each imported workout carries `data.source = "truecoach"` and the original record, untouched, in `data.legacy`.

There are three levels of record:

| Level | When | What's stored |
|---|---|---|
| **Structured** | Every exercise's results parse cleanly | Normal `exercises[]` with sets, plus `legacy` |
| **Partial** | Some parse, some don't | Parsed exercises as sets. Unparsed ones keep their text in `note`, flagged `legacyText: true` |
| **Legacy** | Nothing reliable to parse | One entry per exercise with its original text only, no invented sets |

Parsing reuses the app's own prescription reader (sets × reps @ weight, ranges, %, RPE, times, distances, bands) on the results text. Anything ambiguous stays as text and is flagged. The importer never guesses numbers.

## Safety

- **Idempotent:** the workout id is `tc-<client>-<TrueCoach workout id>`. Re-running updates the same rows and never duplicates them.
- **Resumable batches:** 200 workouts at a time, with progress saved after each batch so an interrupted run continues where it stopped.
- **Preview first:** a dry run produces the per-record report (structured / partial / legacy / failed, with the reason) and a side-by-side sample of source vs. imported, before anything is written.
- **Source backup:** the raw export files are kept unchanged, and the import report links each row back to its source line.
- **Exercise mapping:** first by TrueCoach exercise id (`tc_…`), then by exact name. Unmatched names are listed for a coach to map (or create) before the real import, never silently created.
- **Client mapping:** matched by email. Unmatched clients are listed, and a coach creates them (QA-032) or skips them.
- **Test before production:** run against copied data (a Supabase branch or a local copy). Compare the long, messy client against the original export, then get review before any production import (handoff steps 8–13).

## What I need

1. A TrueCoach export for **one simple client** and **one long, messy client**, with names, emails and anything personal redacted or replaced. Whatever format TrueCoach gives (CSV, JSON or spreadsheet) is fine.
2. If possible, a note of what the "results" fields look like for that gym, e.g. whether clients type "135x5, 145x5" or fill set-by-set boxes.
