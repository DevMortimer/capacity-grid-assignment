package main

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxSpanDays      = 731
	defaultPageLimit = 500
	maxPageLimit     = 1000
)

const capacityQuery = `
WITH people_page AS MATERIALIZED (
    SELECT id, name, weekly_hours
    FROM people
    WHERE id > $3
    ORDER BY id ASC
    LIMIT $4
),
collapsed AS MATERIALIZED (
    SELECT
        a.person_id,
        a.start_date,
        a.end_date,
        SUM(a.hours_per_day) AS hours_per_day
    FROM assignments a
    JOIN people_page pp ON pp.id = a.person_id
    WHERE a.start_date <= $2::date
      AND a.end_date >= $1::date
    GROUP BY a.person_id, a.start_date, a.end_date
),
weekly_alloc AS (
    SELECT
        c.person_id,
        ws::date AS week_start,
        SUM(
            c.hours_per_day * (
                LEAST(c.end_date, ws::date + 4, $2::date)
                - GREATEST(c.start_date, ws::date, $1::date)
                + 1
            )
        ) AS allocated_hours
    FROM collapsed c
    CROSS JOIN LATERAL generate_series(
        date_trunc('week', GREATEST(c.start_date, $1::date))::date,
        date_trunc('week', LEAST(c.end_date, $2::date))::date,
        interval '7 days'
    ) AS ws
    WHERE LEAST(c.end_date, ws::date + 4, $2::date) >= GREATEST(c.start_date, ws::date, $1::date)
    GROUP BY c.person_id, ws::date
    HAVING SUM(
        c.hours_per_day * (
            LEAST(c.end_date, ws::date + 4, $2::date)
            - GREATEST(c.start_date, ws::date, $1::date)
            + 1
        )
    ) > 0
)
SELECT
    pp.id,
    pp.name,
    pp.weekly_hours::float8,
    wa.week_start,
    wa.allocated_hours::float8
FROM people_page pp
LEFT JOIN weekly_alloc wa ON wa.person_id = pp.id
ORDER BY pp.id ASC, wa.week_start ASC`

type capacityParams struct {
	from   time.Time
	to     time.Time
	cursor int32
	limit  int
}

type dateRange struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type weekBucket struct {
	WeekStart     string  `json:"week_start"`
	ISOWeek       string  `json:"iso_week"`
	EffectiveFrom *string `json:"effective_from"`
	EffectiveTo   *string `json:"effective_to"`
	Workdays      int     `json:"workdays"`
	CapacityRatio float64 `json:"capacity_ratio"`
}

type personCapacity struct {
	ID          int                `json:"id"`
	Name        string             `json:"name"`
	WeeklyHours float64            `json:"weekly_hours"`
	Allocations map[string]float64 `json:"allocations"`
}

type pageMeta struct {
	Limit      int  `json:"limit"`
	NextCursor *int `json:"next_cursor"`
	HasMore    bool `json:"has_more"`
}

type capacityResponse struct {
	Range  dateRange        `json:"range"`
	Weeks  []weekBucket     `json:"weeks"`
	People []personCapacity `json:"people"`
	Page   pageMeta         `json:"page"`
}

func parseCapacityParams(r *http.Request) (capacityParams, error) {
	q := r.URL.Query()
	fromRaw := q.Get("from")
	toRaw := q.Get("to")
	if fromRaw == "" || toRaw == "" {
		return capacityParams{}, errors.New("from and to query parameters are required")
	}

	from, err := time.Parse(time.DateOnly, fromRaw)
	if err != nil {
		return capacityParams{}, errors.New("from must be a valid YYYY-MM-DD date")
	}
	to, err := time.Parse(time.DateOnly, toRaw)
	if err != nil {
		return capacityParams{}, errors.New("to must be a valid YYYY-MM-DD date")
	}
	if from.After(to) {
		return capacityParams{}, errors.New("from must not be after to")
	}
	if to.After(from.AddDate(0, 0, maxSpanDays-1)) {
		return capacityParams{}, fmt.Errorf("date range must not exceed %d days", maxSpanDays)
	}

	var cursor int32
	if q.Has("cursor") {
		c, err := strconv.ParseInt(q.Get("cursor"), 10, 32)
		if err != nil || c < 0 {
			return capacityParams{}, errors.New("cursor must be a non-negative 32-bit integer")
		}
		cursor = int32(c)
	}

	limit := defaultPageLimit
	if q.Has("limit") {
		l, err := strconv.Atoi(q.Get("limit"))
		if err != nil || l < 1 || l > maxPageLimit {
			return capacityParams{}, fmt.Errorf("limit must be an integer between 1 and %d", maxPageLimit)
		}
		limit = l
	}

	return capacityParams{
		from:   from,
		to:     to,
		cursor: cursor,
		limit:  limit,
	}, nil
}

func mondayOf(d time.Time) time.Time {
	offset := (int(d.Weekday()) + 6) % 7
	return d.AddDate(0, 0, -offset)
}

func buildWeeks(from, to time.Time) []weekBucket {
	firstMonday := mondayOf(from)
	lastMonday := mondayOf(to)
	weeks := make([]weekBucket, 0, int(lastMonday.Sub(firstMonday)/(7*24*time.Hour))+1)

	for ws := firstMonday; !ws.After(lastMonday); ws = ws.AddDate(0, 0, 7) {
		isoYear, isoWeek := ws.ISOWeek()
		effStart := ws
		if from.After(effStart) {
			effStart = from
		}
		effEnd := ws.AddDate(0, 0, 4)
		if to.Before(effEnd) {
			effEnd = to
		}

		bucket := weekBucket{
			WeekStart: ws.Format(time.DateOnly),
			ISOWeek:   fmt.Sprintf("%04d-W%02d", isoYear, isoWeek),
		}
		if !effEnd.Before(effStart) {
			workdays := int(effEnd.Sub(effStart)/(24*time.Hour)) + 1
			ef := effStart.Format(time.DateOnly)
			et := effEnd.Format(time.DateOnly)
			bucket.EffectiveFrom = &ef
			bucket.EffectiveTo = &et
			bucket.Workdays = workdays
			bucket.CapacityRatio = float64(workdays) / 5.0
		}
		weeks = append(weeks, bucket)
	}
	return weeks
}

func (s *server) handleCapacity(w http.ResponseWriter, r *http.Request) {
	params, err := parseCapacityParams(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// QueryExecModeExec avoids pgx prepared-statement generic-plan lock-in on date ranges.
	rows, err := s.db.Query(
		r.Context(),
		capacityQuery,
		pgx.QueryExecModeExec,
		pgtype.Date{Time: params.from, Valid: true},
		pgtype.Date{Time: params.to, Valid: true},
		params.cursor,
		params.limit+1,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to query capacity")
		return
	}
	defer rows.Close()

	people := make([]personCapacity, 0)
	var current *personCapacity
	hasMore := false

	for rows.Next() {
		var (
			id          int
			name        string
			weeklyHours float64
			weekStart   pgtype.Date
			allocated   pgtype.Float8
		)
		if err := rows.Scan(&id, &name, &weeklyHours, &weekStart, &allocated); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read capacity data")
			return
		}
		if hasMore {
			continue
		}
		if current == nil || current.ID != id {
			if len(people) == params.limit {
				hasMore = true
				continue
			}
			people = append(people, personCapacity{
				ID:          id,
				Name:        name,
				WeeklyHours: weeklyHours,
				Allocations: make(map[string]float64),
			})
			current = &people[len(people)-1]
		}
		if weekStart.Valid && allocated.Valid {
			current.Allocations[weekStart.Time.Format(time.DateOnly)] = allocated.Float64
		}
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to stream capacity data")
		return
	}

	var nextCursor *int
	if hasMore && len(people) > 0 {
		lastID := people[len(people)-1].ID
		nextCursor = &lastID
	}

	writeJSON(w, http.StatusOK, capacityResponse{
		Range: dateRange{
			From: params.from.Format(time.DateOnly),
			To:   params.to.Format(time.DateOnly),
		},
		Weeks:  buildWeeks(params.from, params.to),
		People: people,
		Page: pageMeta{
			Limit:      params.limit,
			NextCursor: nextCursor,
			HasMore:    hasMore,
		},
	})
}
