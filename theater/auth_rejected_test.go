// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater_test

// auth_rejected_test.go - a Halo service that refuses the tokens (401, 403) reaches the host's
// Register as theater.ErrAuthRejected, whichever read it came from, with the message unchanged.

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/llampwall/infinite-theater-3d/theater"
)

// refusingHalo is fakeHalo, except that the requests whose host+path contain `at` answer status.
type refusingHalo struct {
	fakeHalo
	at     string
	status int
}

func (r *refusingHalo) RoundTrip(req *http.Request) (*http.Response, error) {
	if strings.Contains(req.URL.Host+req.URL.Path, r.at) {
		return &http.Response{StatusCode: r.status, Body: http.NoBody, Header: http.Header{}, Request: req}, nil
	}
	return r.fakeHalo.RoundTrip(req)
}

func registerRefused(t *testing.T, at string, status int) error {
	t.Helper()
	h, err := theater.Open(theater.Config{
		DataDir:     t.TempDir(),
		HTTPClient:  &http.Client{Transport: &refusingHalo{at: at, status: status}},
		Credentials: func(context.Context) (theater.Credentials, error) { return theater.Credentials{Spartan: "tok", Clearance: "clr"}, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close(time.Second) })
	return h.Register(context.Background(), theater.Match{ID: contractMatchID, Chunk0: miniChunk0(t)})
}

// Each read of Register that returns its error: the stats, the map variant's discovery document,
// a player's customization.
func TestRegisterTypesATokenRefusal(t *testing.T) {
	for _, c := range []struct{ name, at string }{
		{"stats", "/stats"},
		{"map discovery", "/Maps/map/versions/ver"},
		{"customization", "/customization"},
	} {
		for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden} {
			t.Run(c.name+"/"+http.StatusText(status), func(t *testing.T) {
				err := registerRefused(t, c.at, status)
				if !errors.Is(err, theater.ErrAuthRejected) {
					t.Fatalf("Register = %v, want errors.Is ErrAuthRejected", err)
				}
				if !strings.Contains(err.Error(), "Halo service returned HTTP ") {
					t.Fatalf("the message changed: %v", err)
				}
			})
		}
	}
}

// A refusal that is not of the tokens is not typed: a map file store (no token) answering 403, and
// a service answering 404.
func TestRegisterDoesNotTypeOtherRefusals(t *testing.T) {
	for _, c := range []struct {
		name, at string
		status   int
	}{
		{"blob store 403", "blob.example", http.StatusForbidden},
		{"stats 404", "/stats", http.StatusNotFound},
	} {
		t.Run(c.name, func(t *testing.T) {
			err := registerRefused(t, c.at, c.status)
			if err == nil {
				t.Fatal("Register succeeded")
			}
			if errors.Is(err, theater.ErrAuthRejected) {
				t.Fatalf("Register = %v, must not be ErrAuthRejected", err)
			}
		})
	}
}
