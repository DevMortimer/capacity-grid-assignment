package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestParseCapacityParamsValidation(t *testing.T) {
	t.Parallel()

	s := &server{}
	mux := s.routes()

	badCases := []struct {
		name  string
		query string
	}{
		{"missing both", ""},
		{"missing to", "from=2025-12-29"},
		{"missing from", "to=2026-01-16"},
		{"malformed from", "from=2025-12-9&to=2026-01-16"},
		{"malformed to", "from=2025-12-29&to=2026-02-30"},
		{"timestamp format rejected", "from=2025-12-29T00:00:00Z&to=2026-01-16"},
		{"from after to", "from=2026-01-17&to=2026-01-16"},
		{"span exceeds 731 days", "from=2024-01-01&to=2026-01-01"},
		{"negative cursor", "from=2025-12-29&to=2026-01-16&cursor=-1"},
		{"cursor exceeds int32", "from=2025-12-29&to=2026-01-16&cursor=9999999999"},
		{"cursor int32 max plus one", "from=2025-12-29&to=2026-01-16&cursor=2147483648"},
		{"non-int cursor", "from=2025-12-29&to=2026-01-16&cursor=abc"},
		{"empty cursor", "from=2025-12-29&to=2026-01-16&cursor="},
		{"zero limit", "from=2025-12-29&to=2026-01-16&limit=0"},
		{"negative limit", "from=2025-12-29&to=2026-01-16&limit=-5"},
		{"limit above max", "from=2025-12-29&to=2026-01-16&limit=1001"},
		{"non-int limit", "from=2025-12-29&to=2026-01-16&limit=ten"},
		{"empty limit", "from=2025-12-29&to=2026-01-16&limit="},
	}

	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodGet, "/api/capacity?"+tc.query, nil)
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400 (body: %s)", rec.Code, rec.Body.String())
			}
			var body map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("response not valid JSON: %v", err)
			}
			if body["error"] == "" {
				t.Fatalf("expected non-empty error field, got %v", body)
			}
		})
	}

	t.Run("exact 731-day span accepted", func(t *testing.T) {
		t.Parallel()
		req := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2024-01-01&to=2025-12-31&cursor=2147483647&limit=1000", nil)
		params, err := parseCapacityParams(req)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if params.cursor != 2147483647 || params.limit != 1000 {
			t.Fatalf("unexpected params: %+v", params)
		}
	})
}

func TestBuildWeeks(t *testing.T) {
	t.Parallel()

	mustDate := func(s string) time.Time {
		d, err := time.Parse(time.DateOnly, s)
		if err != nil {
			t.Fatalf("parse %s: %v", s, err)
		}
		return d
	}
	strPtr := func(s string) *string { return &s }

	t.Run("ISO year boundary 2025-12-29..2026-01-16", func(t *testing.T) {
		t.Parallel()
		weeks := buildWeeks(mustDate("2025-12-29"), mustDate("2026-01-16"))
		if len(weeks) != 3 {
			t.Fatalf("len(weeks) = %d, want 3", len(weeks))
		}
		want := []weekBucket{
			{WeekStart: "2025-12-29", ISOWeek: "2026-W01", EffectiveFrom: strPtr("2025-12-29"), EffectiveTo: strPtr("2026-01-02"), Workdays: 5, CapacityRatio: 1},
			{WeekStart: "2026-01-05", ISOWeek: "2026-W02", EffectiveFrom: strPtr("2026-01-05"), EffectiveTo: strPtr("2026-01-09"), Workdays: 5, CapacityRatio: 1},
			{WeekStart: "2026-01-12", ISOWeek: "2026-W03", EffectiveFrom: strPtr("2026-01-12"), EffectiveTo: strPtr("2026-01-16"), Workdays: 5, CapacityRatio: 1},
		}
		for i := range want {
			assertWeekEqual(t, weeks[i], want[i])
		}
	})

	t.Run("partial mid-week clipping 2026-01-07..2026-01-13", func(t *testing.T) {
		t.Parallel()
		weeks := buildWeeks(mustDate("2026-01-07"), mustDate("2026-01-13"))
		if len(weeks) != 2 {
			t.Fatalf("len(weeks) = %d, want 2", len(weeks))
		}
		want := []weekBucket{
			{WeekStart: "2026-01-05", ISOWeek: "2026-W02", EffectiveFrom: strPtr("2026-01-07"), EffectiveTo: strPtr("2026-01-09"), Workdays: 3, CapacityRatio: 0.6},
			{WeekStart: "2026-01-12", ISOWeek: "2026-W03", EffectiveFrom: strPtr("2026-01-12"), EffectiveTo: strPtr("2026-01-13"), Workdays: 2, CapacityRatio: 0.4},
		}
		for i := range want {
			assertWeekEqual(t, weeks[i], want[i])
		}
	})

	t.Run("weekend-only range 2026-01-03..2026-01-04", func(t *testing.T) {
		t.Parallel()
		weeks := buildWeeks(mustDate("2026-01-03"), mustDate("2026-01-04"))
		if len(weeks) != 1 {
			t.Fatalf("len(weeks) = %d, want 1", len(weeks))
		}
		assertWeekEqual(t, weeks[0], weekBucket{
			WeekStart:     "2025-12-29",
			ISOWeek:       "2026-W01",
			EffectiveFrom: nil,
			EffectiveTo:   nil,
			Workdays:      0,
			CapacityRatio: 0,
		})
	})
}

func assertWeekEqual(t *testing.T, got, want weekBucket) {
	t.Helper()
	if got.WeekStart != want.WeekStart ||
		got.ISOWeek != want.ISOWeek ||
		got.Workdays != want.Workdays ||
		got.CapacityRatio != want.CapacityRatio ||
		!ptrStrEqual(got.EffectiveFrom, want.EffectiveFrom) ||
		!ptrStrEqual(got.EffectiveTo, want.EffectiveTo) {
		t.Fatalf("week = %+v, want %+v", got, want)
	}
}

func ptrStrEqual(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func TestUpdatePersonValidation(t *testing.T) {
	t.Parallel()

	s := &server{}
	mux := s.routes()

	cases := []struct {
		name       string
		path       string
		body       string
		wantStatus int
	}{
		{"zero id", "/api/people/0", `{"weekly_hours": 40}`, http.StatusBadRequest},
		{"negative id", "/api/people/-3", `{"weekly_hours": 40}`, http.StatusBadRequest},
		{"id exceeds int32", "/api/people/9999999999", `{"weekly_hours": 40}`, http.StatusBadRequest},
		{"id int32 max plus one", "/api/people/2147483648", `{"weekly_hours": 40}`, http.StatusBadRequest},
		{"non-int id", "/api/people/abc", `{"weekly_hours": 40}`, http.StatusBadRequest},
		{"unknown field", "/api/people/1", `{"weekly_hours": 40, "name": "x"}`, http.StatusBadRequest},
		{"missing weekly_hours", "/api/people/1", `{}`, http.StatusBadRequest},
		{"null weekly_hours", "/api/people/1", `{"weekly_hours": null}`, http.StatusBadRequest},
		{"null body", "/api/people/1", `null`, http.StatusBadRequest},
		{"empty body", "/api/people/1", ``, http.StatusBadRequest},
		{"malformed json", "/api/people/1", `{`, http.StatusBadRequest},
		{"negative hours", "/api/people/1", `{"weekly_hours": -0.5}`, http.StatusBadRequest},
		{"hours above 168", "/api/people/1", `{"weekly_hours": 168.5}`, http.StatusBadRequest},
		{"trailing json object", "/api/people/1", `{"weekly_hours": 40} {}`, http.StatusBadRequest},
		{"trailing garbage", "/api/people/1", `{"weekly_hours": 40} garbage`, http.StatusBadRequest},
		{"oversized body", "/api/people/1", `{"weekly_hours": 40, "pad": "` + strings.Repeat("a", maxPersonBodyBytes) + `"}`, http.StatusRequestEntityTooLarge},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodPatch, tc.path, strings.NewReader(tc.body))
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body: %s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			var resp map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("response not valid JSON: %v", err)
			}
			if resp["error"] == "" {
				t.Fatalf("expected non-empty error message, got %v", resp)
			}
		})
	}
}

func openTestServer(t *testing.T) *server {
	t.Helper()

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL not set; skipping live Postgres integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	pool, err := newPool(ctx, dsn)
	if err != nil {
		t.Skipf("database unavailable: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("database ping failed: %v", err)
	}
	t.Cleanup(pool.Close)
	return &server{db: pool}
}

func TestCapacityIntegration(t *testing.T) {
	s := openTestServer(t)
	mux := s.routes()

	t.Run("pool disables PG17 JIT", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		var jit string
		if err := s.db.QueryRow(ctx, "SHOW jit").Scan(&jit); err != nil {
			t.Fatalf("SHOW jit: %v", err)
		}
		if jit != "off" {
			t.Fatalf("jit = %q, want off", jit)
		}
	})

	t.Run("default range exact fixtures and counts", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16", nil)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body: %s)", rec.Code, rec.Body.String())
		}

		var resp capacityResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode response: %v", err)
		}

		if resp.Range.From != "2025-12-29" || resp.Range.To != "2026-01-16" {
			t.Fatalf("unexpected range: %+v", resp.Range)
		}
		if len(resp.Weeks) != 3 || resp.Weeks[0].ISOWeek != "2026-W01" || resp.Weeks[2].ISOWeek != "2026-W03" {
			t.Fatalf("unexpected weeks: %+v", resp.Weeks)
		}
		if len(resp.People) != 500 {
			t.Fatalf("len(people) = %d, want 500", len(resp.People))
		}
		if resp.Page.HasMore || resp.Page.NextCursor != nil || resp.Page.Limit != 500 {
			t.Fatalf("unexpected page meta: %+v", resp.Page)
		}

		wantFixtures := []struct {
			id          int
			name        string
			weeklyHours float64
			allocs      map[string]float64
		}{
			{1, "Ana Ferreira", 40, map[string]float64{"2025-12-29": 40, "2026-01-12": 30}},
			{2, "Bo Lindqvist", 40, map[string]float64{"2026-01-05": 32, "2026-01-12": 8}},
			{3, "Cem Aydin", 20, map[string]float64{"2026-01-05": 4, "2026-01-12": 12}},
			{4, "Dee Okafor", 40, map[string]float64{"2026-01-05": 45, "2026-01-12": 40}},
			{5, "Eli Nakamura", 0, map[string]float64{"2026-01-05": 20}},
		}
		for i, want := range wantFixtures {
			got := resp.People[i]
			if got.ID != want.id || got.Name != want.name || got.WeeklyHours != want.weeklyHours {
				t.Fatalf("person[%d] = %+v, want id=%d name=%q cap=%v", i, got, want.id, want.name, want.weeklyHours)
			}
			if len(got.Allocations) != len(want.allocs) {
				t.Fatalf("person %d allocs = %v, want %v", want.id, got.Allocations, want.allocs)
			}
			for wk, hrs := range want.allocs {
				if got.Allocations[wk] != hrs {
					t.Fatalf("person %d week %s = %v, want %v", want.id, wk, got.Allocations[wk], hrs)
				}
			}
		}

		overCells := 0
		overPeople := 0
		zeroAllocPeople := 0
		for _, p := range resp.People {
			if len(p.Allocations) == 0 {
				zeroAllocPeople++
			}
			personOver := false
			for _, hrs := range p.Allocations {
				if hrs > p.WeeklyHours {
					overCells++
					personOver = true
				}
			}
			if personOver {
				overPeople++
			}
		}
		if overCells != 54 || overPeople != 41 {
			t.Fatalf("over-allocated = %d cells / %d people, want 54 / 41", overCells, overPeople)
		}
		if zeroAllocPeople != 188 {
			t.Fatalf("zero-allocation people = %d, want 188", zeroAllocPeople)
		}
	})

	t.Run("partial week clipping and weekend-only range", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2026-01-07&to=2026-01-13&limit=5", nil)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var resp capacityResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if len(resp.Weeks) != 2 || resp.Weeks[0].Workdays != 3 || resp.Weeks[0].CapacityRatio != 0.6 ||
			resp.Weeks[1].Workdays != 2 || resp.Weeks[1].CapacityRatio != 0.4 {
			t.Fatalf("unexpected partial weeks: %+v", resp.Weeks)
		}
		// Dee Okafor (id=4): W02 Wed-Fri = (6+5)*3 = 33h; W03 Mon-Tue = 8*2 = 16h.
		dee := resp.People[3]
		if dee.Allocations["2026-01-05"] != 33 || dee.Allocations["2026-01-12"] != 16 {
			t.Fatalf("Dee partial-week allocs = %v, want {2026-01-05:33, 2026-01-12:16}", dee.Allocations)
		}

		reqWknd := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2026-01-03&to=2026-01-04&limit=5", nil)
		recWknd := httptest.NewRecorder()
		mux.ServeHTTP(recWknd, reqWknd)
		if recWknd.Code != http.StatusOK {
			t.Fatalf("weekend status = %d, want 200", recWknd.Code)
		}
		var wkndResp capacityResponse
		if err := json.Unmarshal(recWknd.Body.Bytes(), &wkndResp); err != nil {
			t.Fatalf("decode weekend: %v", err)
		}
		if len(wkndResp.Weeks) != 1 || wkndResp.Weeks[0].Workdays != 0 || wkndResp.Weeks[0].CapacityRatio != 0 {
			t.Fatalf("unexpected weekend week: %+v", wkndResp.Weeks)
		}
		for _, p := range wkndResp.People {
			if len(p.Allocations) != 0 {
				t.Fatalf("expected empty allocations on weekend-only range for person %d, got %v", p.ID, p.Allocations)
			}
		}
	})

	t.Run("keyset pagination", func(t *testing.T) {
		req1 := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16&limit=2", nil)
		rec1 := httptest.NewRecorder()
		mux.ServeHTTP(rec1, req1)
		var p1 capacityResponse
		if err := json.Unmarshal(rec1.Body.Bytes(), &p1); err != nil {
			t.Fatalf("decode page 1: %v", err)
		}
		if len(p1.People) != 2 || p1.People[0].ID != 1 || p1.People[1].ID != 2 || !p1.Page.HasMore || p1.Page.NextCursor == nil || *p1.Page.NextCursor != 2 {
			t.Fatalf("unexpected page 1: people=%d page=%+v", len(p1.People), p1.Page)
		}

		req2 := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16&cursor=2&limit=2", nil)
		rec2 := httptest.NewRecorder()
		mux.ServeHTTP(rec2, req2)
		var p2 capacityResponse
		if err := json.Unmarshal(rec2.Body.Bytes(), &p2); err != nil {
			t.Fatalf("decode page 2: %v", err)
		}
		if len(p2.People) != 2 || p2.People[0].ID != 3 || p2.People[1].ID != 4 || !p2.Page.HasMore || p2.Page.NextCursor == nil || *p2.Page.NextCursor != 4 {
			t.Fatalf("unexpected page 2: people=%+v page=%+v", p2.People, p2.Page)
		}

		reqEnd := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16&cursor=500&limit=500", nil)
		recEnd := httptest.NewRecorder()
		mux.ServeHTTP(recEnd, reqEnd)
		var pEnd capacityResponse
		if err := json.Unmarshal(recEnd.Body.Bytes(), &pEnd); err != nil {
			t.Fatalf("decode empty page: %v", err)
		}
		if len(pEnd.People) != 0 || pEnd.Page.HasMore || pEnd.Page.NextCursor != nil {
			t.Fatalf("unexpected empty page: people=%d page=%+v", len(pEnd.People), pEnd.Page)
		}
	})

	t.Run("PATCH person updates capacity and restores seed state", func(t *testing.T) {
		t.Cleanup(func() {
			restoreReq := httptest.NewRequest(http.MethodPatch, "/api/people/1", strings.NewReader(`{"weekly_hours": 40}`))
			mux.ServeHTTP(httptest.NewRecorder(), restoreReq)
		})

		patchReq := httptest.NewRequest(http.MethodPatch, "/api/people/1", strings.NewReader(`{"weekly_hours": 32}`))
		patchRec := httptest.NewRecorder()
		mux.ServeHTTP(patchRec, patchReq)
		if patchRec.Code != http.StatusOK {
			t.Fatalf("PATCH status = %d, want 200 (body: %s)", patchRec.Code, patchRec.Body.String())
		}
		var updated personResponse
		if err := json.Unmarshal(patchRec.Body.Bytes(), &updated); err != nil {
			t.Fatalf("decode PATCH response: %v", err)
		}
		if updated.ID != 1 || updated.Name != "Ana Ferreira" || updated.WeeklyHours != 32 {
			t.Fatalf("unexpected PATCH response: %+v", updated)
		}

		getReq := httptest.NewRequest(http.MethodGet, "/api/capacity?from=2025-12-29&to=2026-01-16&limit=1", nil)
		getRec := httptest.NewRecorder()
		mux.ServeHTTP(getRec, getReq)
		var capResp capacityResponse
		if err := json.Unmarshal(getRec.Body.Bytes(), &capResp); err != nil {
			t.Fatalf("decode GET after PATCH: %v", err)
		}
		if len(capResp.People) != 1 || capResp.People[0].WeeklyHours != 32 {
			t.Fatalf("GET after PATCH weekly_hours = %+v, want 32", capResp.People)
		}

		notFoundReq := httptest.NewRequest(http.MethodPatch, "/api/people/999999", strings.NewReader(`{"weekly_hours": 40}`))
		notFoundRec := httptest.NewRecorder()
		mux.ServeHTTP(notFoundRec, notFoundReq)
		if notFoundRec.Code != http.StatusNotFound {
			t.Fatalf("unknown person status = %d, want 404", notFoundRec.Code)
		}

		zeroReq := httptest.NewRequest(http.MethodPatch, "/api/people/5", strings.NewReader(`{"weekly_hours": 0}`))
		zeroRec := httptest.NewRecorder()
		mux.ServeHTTP(zeroRec, zeroReq)
		if zeroRec.Code != http.StatusOK {
			t.Fatalf("PATCH explicit 0 status = %d, want 200 (body: %s)", zeroRec.Code, zeroRec.Body.String())
		}
		var eli personResponse
		if err := json.Unmarshal(zeroRec.Body.Bytes(), &eli); err != nil {
			t.Fatalf("decode Eli PATCH: %v", err)
		}
		if eli.ID != 5 || eli.WeeklyHours != 0 {
			t.Fatalf("unexpected Eli PATCH response: %+v", eli)
		}
	})
}
