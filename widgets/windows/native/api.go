package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
)

const slug = "eduardovich1909/server"
const repo = "https://github.com/" + slug
const origin = "https://api.github.com/repos/" + slug

var validSHA = regexp.MustCompile(`^[0-9a-f]{40}$`)

type snapshot struct {
	SHA     string
	Message string
	PRs     int // -1 means unavailable
	CI      string
	Seen    time.Time
	Partial bool
}

type run struct {
	ID       uint64    `json:"id"`
	Workflow uint64    `json:"workflow_id"`
	SHA      string    `json:"head_sha"`
	Branch   string    `json:"head_branch"`
	Event    string    `json:"event"`
	Status   string    `json:"status"`
	Result   string    `json:"conclusion"`
	Created  time.Time `json:"created_at"`
	Attempt  int       `json:"run_attempt"`
}

func api(ctx context.Context, c *http.Client, route string, dst any) error {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, origin+route, nil)
	if err != nil {
		return err
	}
	r.Header.Set("Accept", "application/vnd.github+json")
	r.Header.Set("User-Agent", "Regal-RP-Desktop-Progress/1.0")
	r.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	v, err := c.Do(r)
	if err != nil {
		return err
	}
	defer v.Body.Close()
	if v.StatusCode != http.StatusOK {
		return fmt.Errorf("GitHub HTTP %d", v.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(v.Body, 8<<20)).Decode(dst)
}

func firstLine(s string) string {
	s = strings.SplitN(s, "\n", 2)[0]
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return -1
		}
		return r
	}, s))
	rs := []rune(s)
	if len(rs) > 140 {
		return string(rs[:139]) + "…"
	}
	return s
}

func ciStatus(sha string, runs []run) string {
	sort.Slice(runs, func(i, j int) bool {
		a, b := runs[i], runs[j]
		if !a.Created.Equal(b.Created) {
			return a.Created.After(b.Created)
		}
		if a.ID != b.ID {
			return a.ID > b.ID
		}
		return a.Attempt > b.Attempt
	})
	seen := map[uint64]bool{}
	pending, bad, unclear := false, false, false
	for _, r := range runs {
		if r.SHA != sha || r.Branch != "main" || r.Event != "push" || r.Workflow == 0 || seen[r.Workflow] {
			continue
		}
		seen[r.Workflow] = true
		if r.Status != "completed" {
			pending = true
			continue
		}
		switch r.Result {
		case "success":
		case "failure", "timed_out", "startup_failure", "action_required":
			bad = true
		default:
			unclear = true
		}
	}
	switch {
	case bad:
		return "failed"
	case pending:
		return "pending"
	case unclear || len(seen) == 0:
		return "unknown"
	default:
		return "success"
	}
}

func readProgress(ctx context.Context, c *http.Client) (snapshot, error) {
	var head struct {
		SHA    string `json:"sha"`
		Commit struct {
			Message string `json:"message"`
		} `json:"commit"`
	}
	if err := api(ctx, c, "/commits/main", &head); err != nil {
		return snapshot{}, err
	}
	if !validSHA.MatchString(head.SHA) {
		return snapshot{}, errors.New("invalid SHA")
	}
	out := snapshot{SHA: head.SHA, Message: firstLine(head.Commit.Message), PRs: -1, CI: "unknown", Seen: time.Now().UTC()}
	var bank struct {
		Total int   `json:"total_count"`
		Runs  []run `json:"workflow_runs"`
	}
	if err := api(ctx, c, "/actions/runs?event=push&branch=main&per_page=100&head_sha="+head.SHA, &bank); err != nil || bank.Total > len(bank.Runs) {
		out.Partial = true
	} else {
		out.CI = ciStatus(out.SHA, bank.Runs)
	}
	dedupe := map[int]bool{}
	for n := 1; n <= 5; n++ {
		var pulls []struct {
			Number int `json:"number"`
		}
		if err := api(ctx, c, fmt.Sprintf("/pulls?state=open&per_page=100&page=%d", n), &pulls); err != nil {
			out.Partial = true
			return out, nil
		}
		for _, p := range pulls {
			if p.Number > 0 {
				dedupe[p.Number] = true
			}
		}
		if len(pulls) < 100 {
			out.PRs = len(dedupe)
			return out, nil
		}
	}
	out.Partial = true
	return out, nil
}

func cachePath() string {
	p, e := os.UserCacheDir()
	if e != nil {
		return ""
	}
	return filepath.Join(p, "RegalRPProgress", "snapshot.json")
}
func getCache(now time.Time) snapshot {
	p := cachePath()
	if p == "" {
		return snapshot{}
	}
	f, e := os.Open(p)
	if e != nil {
		return snapshot{}
	}
	defer f.Close()
	var s snapshot
	if json.NewDecoder(io.LimitReader(f, 65536)).Decode(&s) != nil || !validSHA.MatchString(s.SHA) || s.Seen.After(now) || now.Sub(s.Seen) > 24*time.Hour || s.PRs < -1 || s.PRs > 500 {
		return snapshot{}
	}
	s.Message = firstLine(s.Message)
	switch s.CI {
	case "success", "failed", "pending", "unknown":
	default:
		s.CI = "unknown"
	}
	return s
}
func putCache(s snapshot) {
	p := cachePath()
	if p == "" {
		return
	}
	d := filepath.Dir(p)
	if os.MkdirAll(d, 0700) != nil {
		return
	}
	f, e := os.CreateTemp(d, "snapshot-*.tmp")
	if e != nil {
		return
	}
	defer os.Remove(f.Name())
	e = json.NewEncoder(f).Encode(s)
	closed := f.Close()
	if e == nil && closed == nil {
		_ = os.Rename(f.Name(), p)
	}
}
