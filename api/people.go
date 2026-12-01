package main

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

const (
	maxPersonBodyBytes = 1 << 16
	maxWeeklyHours     = 168
)

const updatePersonQuery = `
UPDATE people
SET weekly_hours = $1
WHERE id = $2
RETURNING id, name, weekly_hours::float8`

type updatePersonRequest struct {
	WeeklyHours *float64 `json:"weekly_hours"`
}

type personResponse struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	WeeklyHours float64 `json:"weekly_hours"`
}

func (s *server) handleUpdatePerson(w http.ResponseWriter, r *http.Request) {
	rawID, err := strconv.ParseInt(r.PathValue("id"), 10, 32)
	if err != nil || rawID <= 0 {
		writeError(w, http.StatusBadRequest, "id must be a positive 32-bit integer")
		return
	}
	id := int32(rawID)

	r.Body = http.MaxBytesReader(w, r.Body, maxPersonBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()

	var req updatePersonRequest
	if err := dec.Decode(&req); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	var trailing any
	if err := dec.Decode(&trailing); err != io.EOF {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
			return
		}
		writeError(w, http.StatusBadRequest, "request body must contain a single JSON object")
		return
	}

	if req.WeeklyHours == nil {
		writeError(w, http.StatusBadRequest, "weekly_hours is required")
		return
	}
	hours := *req.WeeklyHours
	if math.IsNaN(hours) || math.IsInf(hours, 0) || hours < 0 || hours > maxWeeklyHours {
		writeError(w, http.StatusBadRequest, "weekly_hours must be a finite number between 0 and 168")
		return
	}
	if hours == 0 {
		hours = 0
	}

	var updated personResponse
	err = s.db.QueryRow(r.Context(), updatePersonQuery, hours, id).Scan(
		&updated.ID,
		&updated.Name,
		&updated.WeeklyHours,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "person not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update person")
		return
	}

	writeJSON(w, http.StatusOK, updated)
}
