# Worklog

Running notes on how this got built — decisions, assumptions, dead ends, and anything
left unfinished. Append as you go; a line or two per entry is right.

---

## Seed data & planner audit

- **Baseline & counts**: PostgreSQL 17.11 (`en_US.utf8`, `work_mem=4MB`, `shared_buffers=128MB`); `GET /api/health` returns `200 {"ok":true,"people":500}`. Contiguous IDs with zero gaps, duplicates, or orphans: 500 `people` (160 non-ASCII UTF-8 names), 12 `projects`, 126,195 `assignments` (12 MB total; `assignments_person_id_idx` 1120 kB, `assignments_start_date_end_date_idx` 1168 kB).
- **Capacity distribution (`people.weekly_hours`)**: Integer values only (`max_scale=0`, no negatives): `0` (1 person: `id=5` Eli Nakamura), `20` (58), `24` (57), `32` (65), `40` (319). Must handle `weekly_hours = 0` safely (no divide-by-zero; `allocated > 0` is over-allocated, `0 / 0` is not).
- **15-row assignment split invariant**: Every one of the 8,413 logical `(person_id, project_id, start_date, end_date)` assignments is split across exactly 15 rows — 14 rows at `H/16` + 1 row at `H/8` (`hours_per_day` in `{0.125, 0.25, 0.3125, 0.375, 0.5, 0.625, 0.75, 1.0}`, `scale=20`, summing to exact integer daily rates `{2, 4, 5, 6, 8}` with 0 exceptions). Queries must `SUM(hours_per_day)` (never deduplicate/MAX); pre-collapsing by `(person_id, start_date, end_date)` reduces row volume 15× (`126,195 -> 8,413`).
- **Dates, weekends & overlaps**: `start_date` `2025-06-02`..`2026-12-21`, `end_date` `2025-06-05`..`2027-01-03`, 0 inverted ranges, duration 1–14 days (median 9d, p95 14d). Zero weekend starts; 46,665 rows (37.0%) end on Sat/Sun and 103,245 rows (81.8%) touch Sat/Sun (0 weekend-only). After collapsing the 15-row split: 0 same-`(person, project)` overlaps and 1 cross-project overlap across the dataset (`id=4` Dee Okafor, 2026-01-07..09: 6 + 5 = 11h/day).
- **Default range (`2025-12-29`..`2026-01-16`, ISO `2026-W01`..`2026-W03`)**: 4,755 raw rows (317 logical assignments, 312 people; same for `..2026-01-18`), of which 3,915 raw (261 logical, 82.3%) touch Sat/Sun. Counting Mon–Fri vs Mon–Sun shifts over-allocation from **54 cells / 41 people** (W01: 39, W02: 15, W03: 0) to **180 cells / 146 people** (W01: 143, W02: 37, W03: 0).
- **Fixture spot-check (`people.id` 1..5, only active in default range)**:
  - `1` Ana Ferreira (cap 40): W01 Mon–Sun 7d @ 8h -> 40h Mon–Fri (OK) vs 56h Mon–Sun (false over); W02 0h; W03 30h. Proves Mon–Fri counting + ISO year boundary (`2025-12-29` = `2026-W01`).
  - `2` Bo Lindqvist (cap 40): W01 0h; W02 Mon–Wed + Fri–Mon @ 8h -> 32h Mon–Fri (OK) vs 48h Mon–Sun (false over); W03 8h.
  - `3` Cem Aydin (cap 20): W01 0h; W02 single-day Mon @ 4h -> 4h (inclusive `end - start + 1`); W03 Mon–Wed @ 4h -> 12h.
  - `4` Dee Okafor (cap 40): W01 0h; W02 stacked Atlas 6h (Mon–Fri) + Corvus 5h (Wed–Fri) -> 45h (over by 5h); W03 40h (exact cap, not over).
  - `5` Eli Nakamura (cap 0): W01 0h (OK); W02 Mon–Fri @ 4h -> 20h (over, cap=0); W03 0h (OK).
- **Planner (`EXPLAIN (ANALYZE, BUFFERS)`)**:
  - 3-week default (`2025-12-29`..`2026-01-18` or `..2026-01-16`): `Bitmap Heap Scan` on `assignments_start_date_end_date_idx` — 98 shared hit (60 idx + 38 heap), 0.46–0.80 ms, 4,755 actual rows vs 32,111 estimated (6.75× overestimate from correlated bounds).
  - Composite B-tree positional asymmetry: 3-week window near start (`2025-06-02..22`) uses `Bitmap Index Scan` (43 shared hit, 0.48 ms); near end (`2026-12-14..2027-01-03`) falls back to `Seq Scan` (960 shared hit, 121,605 filtered, 4.19 ms) because `start_date <= $to` cannot bound `start_date` from below.
  - 2-year window (`2025-06-02`..`2027-06-01`): `Seq Scan` (960 shared hit, 126,195 rows, 11.64 ms). Person-paginated scan (`person_id BETWEEN 1 AND 50`) uses `assignments_person_id_idx` (154 shared hit, 0.80 ms 3wk / 1.00 ms 2yr), independent of date position.
  - Aggregation & PG 17 JIT trap: joining `generate_series` weeks (default SRF estimate 1,000 rows) inflates planner cost past `jit_above_cost`, adding 81–102 ms LLVM JIT overhead to sub-2 ms queries (3wk closed-form: 86.97 ms with 85.23 ms JIT; 2yr raw daily `generate_series`: 465.54 ms / 906,675 expanded rows; 2yr collapsed week-level with `jit=off`: 46.99 ms vs 129.28 ms with JIT). Avoid raw-row daily expansion; pre-collapse `(person_id, start_date, end_date)` and watch SRF cost inflation / JIT when writing `api/capacity.go`.
