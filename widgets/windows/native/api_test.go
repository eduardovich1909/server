package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (x transport) RoundTrip(r *http.Request) (*http.Response, error) { return x(r) }
func response(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}

func TestCurrentMainExactCI(t *testing.T) {
	sha := strings.Repeat("a", 40)
	wrong := strings.Repeat("b", 40)
	now := time.Now()
	old := run{ID: 1, Workflow: 1, SHA: sha, Branch: "main", Event: "push", Status: "completed", Result: "failure", Created: now.Add(-time.Hour)}
	green := old
	green.ID = 2
	green.Result = "success"
	green.Created = now
	foreign := green
	foreign.ID = 3
	foreign.SHA = wrong
	pr := green
	pr.ID = 99
	pr.Event = "pull_request"
	if got := ciStatus(sha, []run{foreign, pr}); got != "unknown" {
		t.Fatal(got)
	}
	if got := ciStatus(sha, []run{foreign, old, green}); got != "success" {
		t.Fatal(got)
	}
	active := green
	active.ID = 4
	active.Workflow = 2
	active.Status = "in_progress"
	if got := ciStatus(sha, []run{green, active}); got != "pending" {
		t.Fatal(got)
	}
	unknown := green
	unknown.Result = "skipped"
	if got := ciStatus(sha, []run{unknown}); got != "unknown" {
		t.Fatal(got)
	}
	if got := ciStatus(sha, []run{old, active}); got != "failed" {
		t.Fatal(got)
	}
}

func TestReadProgressNoAuthAndPartial(t *testing.T) {
	sha := strings.Repeat("c", 40)
	c := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.github.com" || r.URL.Scheme != "https" || r.Method != "GET" || r.Header.Get("Authorization") != "" {
			t.Fatalf("unexpected request: %v", r.URL)
		}
		switch r.URL.Path {
		case "/repos/" + slug + "/commits/main":
			return response(200, `{"sha":"`+sha+`","commit":{"message":"Реальное название\nbody"}}`), nil
		case "/repos/" + slug + "/actions/runs":
			q := r.URL.Query()
			if q.Get("head_sha") != sha || q.Get("event") != "push" || q.Get("branch") != "main" {
				t.Fatal(q)
			}
			return response(403, "{}"), nil
		case "/repos/" + slug + "/pulls":
			if r.URL.Query().Get("state") != "open" {
				t.Fatal(r.URL)
			}
			return response(200, `[{"number":7},{"number":9}]`), nil
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
			return nil, nil
		}
	})}
	s, e := readProgress(context.Background(), c)
	if e != nil || s.SHA != sha || s.Message != "Реальное название" || s.CI != "unknown" || s.PRs != 2 || !s.Partial || s.Seen.IsZero() {
		t.Fatalf("%+v / %v", s, e)
	}
}
