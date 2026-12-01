# Decisions

Yours to write, not your AI's. Short is good — bullets are fine, and half a page is
plenty. We read this first.

## What did the spec not tell you?

There are things this brief doesn't specify. Which ones did you hit, what did you decide,
and why?

- do weekends count or only monday to friday?
- what happens when you pick a mid-week start or end date?
- how do you show someone with 0h capacity?
- how does the table stay accurate after editing weekly_hours?
- how does the API stay fast at 5000 people * 2 years?

## What did you notice that looked wrong?

Anything in the output that didn't match what you expected. Whether you fixed it or left
it, we want to know you saw it.

- weekend inflation: 81.8% rows end Sat/Sun; 146 overloaded. clean fix is to count mon-fri workdays (41 ARE real)
- divide-by-zero: eli nakamura has 0h cap; possibility for div by zero. clean fix is check allocated > capacity.
- 15x micro rows: 126,195 rows = 8,413 spans x 15 slices; distinct deletes 81%+ of hours. clean fix is pre-aggregate SUM() in numeric
- ISO boundary: 2025-12-29 starts ISO week 2026-W01; YYYY-IW splits New Year's week. clean fix is to use IYYY-"W"IW + Monday anchor
- Quiet People: 188/500 have 0h; INNER JOIN hides free teammates. clean fix is to LEFT JOIN from keyset-paged people.

## What did the AI get wrong that you caught?

One concrete example. Every real session has one.

- subtle patch + next week race condition caught. hit save (32h) and clicked Next week immediately. a slower GET snapshot carrying the old value could resolve after the save and overwrite it.
- oversized IDs (9999999999) returned HTTP 500 instead of 400

## What would you do differently with a week?

- editing weekly_hours changes past weeks too (add effective-dated capacity history so past weeks stay untouched)
- per person workweeks, public holidays, PTOs.
- click-a-cell project breakdown
