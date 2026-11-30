// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package theater_test

// contract_test.go — what a host process may rely on: a complete use of the package compiles
// and behaves as documented, the exported surface only grows, and the package pulls in no window
// code and does not decode a film.

import (
	"bytes"
	"context"
	"errors"
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/JGtm/halo-infinite-film-decoder/decfilm"
	"github.com/llampwall/infinite-theater-3d/theater"
)

// The match the contract registers: a real film's first chunk (the decoder's minifilm) and stats
// that name a map variant and one player.
const contractMatchID = "fb1a1a72-0000-4000-8000-000000000001"

// fakeSource is a host's source of Halo API reads: canned documents, and a record of what was
// asked.
type fakeSource struct {
	calls []string
}

func (s *fakeSource) MatchStats(_ context.Context, id string) ([]byte, error) {
	s.calls = append(s.calls, "stats "+id)
	return []byte(`{"MatchInfo":{"MapVariant":{"AssetId":"map","VersionId":"ver"},"UgcGameVariant":{"PublicName":"Slayer"}},"Players":[{"PlayerId":"xuid(123)","LastTeamId":1}]}`), nil
}

func (s *fakeSource) MapVariant(_ context.Context, assetID, versionID string) ([]byte, error) {
	s.calls = append(s.calls, "variant "+assetID+" "+versionID)
	return []byte("map-data"), nil
}

func (s *fakeSource) Customization(_ context.Context, xuid string) ([]byte, error) {
	s.calls = append(s.calls, "customization "+xuid)
	return []byte(`{"ArmorCores":{"ArmorCores":[]},"SpartanBody":{"BodyType":"Medium"}}`), nil
}

func (s *fakeSource) GameCMSFile(_ context.Context, path string) ([]byte, error) {
	s.calls = append(s.calls, "file "+path)
	return []byte(`{}`), nil
}

// miniChunk0 is the first chunk of the decoder's minifilm, decompressed, read from the decoder
// module the build already fetched.
func miniChunk0(t *testing.T) []byte {
	t.Helper()
	out, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/JGtm/halo-infinite-film-decoder").Output()
	if err != nil {
		t.Fatalf("locate the film decoder module: %v", err)
	}
	chunk0, err := decfilm.ReadFilmChunk(filepath.Join(strings.TrimSpace(string(out)), "replay", "testdata", "minifilm_fb1a1a72"), 0)
	if err != nil {
		t.Fatal(err)
	}
	return chunk0
}

// open opens a host over a temporary folder with no game and closes it with the test.
func open(t *testing.T, allow func(*http.Request) bool) (*theater.Host, *fakeSource) {
	t.Helper()
	src := &fakeSource{}
	h, err := theater.Open(theater.Config{DataDir: t.TempDir(), Source: src, AllowOrigin: allow, BuildRevision: "contract-test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close(time.Second) })
	return h, src
}

func request(h http.Handler, method, path, origin string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// TestContractCompleteUse: Open, Register, Prepare, Status, PrepareLibraries and Close, with a
// fake source and no game. Registering stores the match through the source and nothing else;
// without a game the builds read unavailable, never a panic.
func TestContractCompleteUse(t *testing.T) {
	h, src := open(t, nil)
	chunk0 := miniChunk0(t)

	if st := h.Status(contractMatchID, theater.QualityStandard); st.State != theater.StateAbsent {
		t.Fatalf("status before registering = %+v, want absent", st)
	}
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID, MapName: "Aquarius", ModeName: "Slayer", Chunk0: chunk0}); err != nil {
		t.Fatal(err)
	}
	wantCalls := []string{"stats " + contractMatchID, "variant map ver", "customization 123"}
	if strings.Join(src.calls, "|") != strings.Join(wantCalls, "|") {
		t.Fatalf("source calls = %v, want %v", src.calls, wantCalls)
	}
	for _, q := range []theater.Quality{theater.QualityStandard, theater.QualityHigh} {
		if st := h.Prepare(contractMatchID, q); st.State != theater.StateUnavailable {
			t.Errorf("Prepare(%s) without a game = %+v, want unavailable", q, st)
		}
		if st := h.Status(contractMatchID, q); st.State != theater.StateUnavailable {
			t.Errorf("Status(%s) without a game = %+v, want unavailable", q, st)
		}
	}
	if st := h.Prepare(contractMatchID, "ultra"); st.State != theater.StateFailed {
		t.Errorf("Prepare with an unknown quality = %+v, want failed", st)
	}
	h.PrepareLibraries() // no game: a no-op, not a panic

	if err := h.Register(context.Background(), theater.Match{ID: "not a match id", Chunk0: chunk0}); err == nil {
		t.Error("an invalid match id was registered")
	}
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID}); err == nil {
		t.Error("a match without its first chunk was registered")
	}
}

// minifilmMapIdByte is a byte inside the map asset id of the decoder's minifilm first chunk (the
// id is not byte aligned, so it cannot be searched for): flipping a bit of it gives an id no table
// holds. unknownMapChunk0 checks the effect, so a changed minifilm fails there, not silently.
const minifilmMapIdByte = 845424

// unknownMapChunk0 is the minifilm's first chunk with its map asset id changed to one no table
// holds: the film still reads, but its map is not recognised.
func unknownMapChunk0(t *testing.T) []byte {
	t.Helper()
	chunk0 := miniChunk0(t)
	before, err := decfilm.ReadMatchInfo(chunk0)
	if err != nil || before.CarteAssetID == nil {
		t.Fatalf("read the minifilm's match info: %v", err)
	}
	was := *before.CarteAssetID
	chunk0[minifilmMapIdByte] ^= 0x01
	after, err := decfilm.ReadMatchInfo(chunk0)
	if err != nil || after.CarteAssetID == nil || *after.CarteAssetID == was {
		t.Fatalf("flipping byte %d no longer changes the minifilm's map asset id (%v): find a byte of the id again", minifilmMapIdByte, err)
	}
	return chunk0
}

// TestContractMapUnknown: a match whose map is not recognised is refused with ErrMapUnknown (not
// only a message), leaves nothing registered, and reads StateFailed with Status.Err set, until it
// is registered again with a film that names a known map.
func TestContractMapUnknown(t *testing.T) {
	h, _ := open(t, nil)
	err := h.Register(context.Background(), theater.Match{ID: contractMatchID, Chunk0: unknownMapChunk0(t)})
	if !errors.Is(err, theater.ErrMapUnknown) {
		t.Fatalf("Register of an unrecognised map = %v, want ErrMapUnknown", err)
	}
	for _, q := range []theater.Quality{theater.QualityStandard, theater.QualityHigh} {
		for name, st := range map[string]theater.Status{"Status": h.Status(contractMatchID, q), "Prepare": h.Prepare(contractMatchID, q)} {
			if st.State != theater.StateFailed || !errors.Is(st.Err, theater.ErrMapUnknown) || st.Error == "" {
				t.Errorf("%s(%s) after the refusal = %+v, want failed with ErrMapUnknown", name, q, st)
			}
		}
	}
	// Any other refusal is not a map refusal: no chunk, no match id.
	if err := h.Register(context.Background(), theater.Match{ID: "not a match id", Chunk0: unknownMapChunk0(t)}); errors.Is(err, theater.ErrMapUnknown) {
		t.Errorf("an invalid match id reads as an unknown map: %v", err)
	}
	// A film that names a known map registers, and the refusal is forgotten.
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID, Chunk0: miniChunk0(t)}); err != nil {
		t.Fatal(err)
	}
	if st := h.Status(contractMatchID, theater.QualityStandard); st.Err != nil || st.State == theater.StateFailed {
		t.Errorf("Status after a good registration = %+v, want no refusal", st)
	}
	// Removing the match forgets a refusal too.
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID, Chunk0: unknownMapChunk0(t)}); !errors.Is(err, theater.ErrMapUnknown) {
		t.Fatalf("second refusal = %v", err)
	}
	if _, err := h.RemoveMatch(contractMatchID); err != nil {
		t.Fatal(err)
	}
	if st := h.Status(contractMatchID, theater.QualityStandard); st.State != theater.StateAbsent || st.Err != nil {
		t.Errorf("Status after RemoveMatch = %+v, want absent", st)
	}
}

// TestContractRoutes: the handler answers the routes the scene reads and nothing else.
func TestContractRoutes(t *testing.T) {
	h, _ := open(t, nil)
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID, MapName: "Aquarius", Chunk0: miniChunk0(t)}); err != nil {
		t.Fatal(err)
	}
	handler := h.Handler()

	rec := request(handler, http.MethodGet, "/api/matches/"+contractMatchID+"/mesh/state", "")
	if rec.Code == http.StatusNotFound || !strings.Contains(rec.Header().Get("Content-Type"), "json") {
		t.Fatalf("mesh state = %d %q: the scene's route must answer", rec.Code, rec.Body.String())
	}
	// Without a game the answer says builds are unavailable, as a status the page can show.
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "builds_unavailable") {
		t.Fatalf("mesh state without a game = %d %q", rec.Code, rec.Body.String())
	}
	if rec := request(handler, http.MethodGet, "/api/matches/ffff/mesh/state", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("mesh state of an unknown match = %d, want 404", rec.Code)
	}
	for _, path := range []string{
		"/api/auth/state", "/api/matches", "/api/remote/matches", "/api/update", "/api/health",
		"/api/matches/" + contractMatchID + "/replay", "/api/matches/" + contractMatchID + "/context",
		"/api/matches/" + contractMatchID + "/exports/x", "/api/builds",
	} {
		if rec := request(handler, http.MethodGet, path, ""); rec.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404: the route is not the scene's", path, rec.Code)
		}
	}
	if rec := request(handler, http.MethodPost, "/api/auth/login", ""); rec.Code != http.StatusNotFound && rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST /api/auth/login = %d, want 404 or 405", rec.Code)
	}
}

// TestContractAllowOrigin: a non-local origin is refused by default and accepted when the host's
// rule says so; the host's rule also refuses what the default rule lets through.
func TestContractAllowOrigin(t *testing.T) {
	post := func(h *theater.Host, origin string) int {
		return request(h.Handler(), http.MethodPost, "/api/matches/ffff/mesh/build", origin).Code
	}
	h, _ := open(t, nil)
	if code := post(h, "https://host.example"); code != http.StatusForbidden {
		t.Fatalf("default rule: a foreign origin answered %d, want 403", code)
	}
	if code := post(h, "http://localhost:8080"); code == http.StatusForbidden {
		t.Fatalf("default rule: a loopback origin refused")
	}
	h.Close(time.Second)

	h2, _ := open(t, func(r *http.Request) bool { return r.Header.Get("Origin") == "https://host.example" })
	if code := post(h2, "https://host.example"); code == http.StatusForbidden {
		t.Fatalf("the host's rule refused its own origin")
	}
	if code := post(h2, "http://localhost:8080"); code != http.StatusForbidden {
		t.Fatalf("the host's rule let a loopback origin it does not accept through: %d", code)
	}
}

// TestContractOneHostPerProcess: a second Open while a host is open is an error, and a closed
// host's place can be taken.
func TestContractOneHostPerProcess(t *testing.T) {
	h, _ := open(t, nil)
	if _, err := theater.Open(theater.Config{DataDir: t.TempDir(), Source: &fakeSource{}}); err == nil {
		t.Fatal("a second Open succeeded")
	}
	h.Close(time.Second)
	h2, err := theater.Open(theater.Config{DataDir: t.TempDir(), Source: &fakeSource{}})
	if err != nil {
		t.Fatalf("Open after Close: %v", err)
	}
	h.Close(time.Second) // closing a host again must not free the place the second one holds
	if _, err := theater.Open(theater.Config{DataDir: t.TempDir(), Source: &fakeSource{}}); err == nil {
		t.Fatal("a stale Close freed the place of the open host")
	}
	h2.Close(time.Second)
	if _, err := theater.Open(theater.Config{}); err == nil {
		t.Fatal("Open without a data folder succeeded")
	}
}

// frozenSurface is the exported symbols the package promises. A symbol may be added; one in this
// list must stay.
var frozenSurface = []string{
	"BuildFormat", "BuildGate", "VariantRevision", "Config", "ErrAlreadyOpen", "ErrBuilding", "ErrMapUnknown", "Host", "Host.Cancel", "Host.Close", "Host.Handler",
	"Host.LibrariesStatus", "Host.Prepare", "Host.PrepareLibraries", "Host.Register", "Host.RemoveMap",
	"Host.RemoveMatch", "Host.Status", "Host.Usage", "KillCause", "KillCauses", "MapUsage", "Match",
	"Open", "Quality", "QualityHigh", "QualityStandard", "Source", "StateAbsent", "StateBuilding",
	"StateFailed", "StateOutdated", "StateQueued", "StateReady", "StateUnavailable", "Status", "Usage",
}

// exportedSurface lists the exported symbols of the package's non-test files, methods as
// Type.Method.
func exportedSurface(t *testing.T) []string {
	t.Helper()
	fset := token.NewFileSet()
	pkgs, err := parser.ParseDir(fset, ".", func(fi os.FileInfo) bool { return !strings.HasSuffix(fi.Name(), "_test.go") }, 0)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, pkg := range pkgs {
		for _, f := range pkg.Files {
			for _, decl := range f.Decls {
				switch d := decl.(type) {
				case *ast.FuncDecl:
					if !d.Name.IsExported() {
						continue
					}
					if d.Recv == nil {
						out = append(out, d.Name.Name)
						continue
					}
					recv := d.Recv.List[0].Type
					if star, ok := recv.(*ast.StarExpr); ok {
						recv = star.X
					}
					if id, ok := recv.(*ast.Ident); ok && id.IsExported() {
						out = append(out, id.Name+"."+d.Name.Name)
					}
				case *ast.GenDecl:
					for _, spec := range d.Specs {
						switch s := spec.(type) {
						case *ast.TypeSpec:
							if s.Name.IsExported() {
								out = append(out, s.Name.Name)
							}
						case *ast.ValueSpec:
							for _, n := range s.Names {
								if n.IsExported() {
									out = append(out, n.Name)
								}
							}
						}
					}
				}
			}
		}
	}
	sort.Strings(out)
	return out
}

// TestContractSurfaceOnlyGrows: no symbol of the frozen list is gone.
func TestContractSurfaceOnlyGrows(t *testing.T) {
	have := map[string]bool{}
	for _, name := range exportedSurface(t) {
		have[name] = true
	}
	for _, name := range frozenSurface {
		if !have[name] {
			t.Errorf("exported symbol %s was removed from the package", name)
		}
	}
}

// TestContractDependencies: the package pulls in no window code and nothing under cmd/, and
// neither it nor the host's own file calls build.Build, which stops the whole process when the
// decoder runs out of memory.
func TestContractDependencies(t *testing.T) {
	out, err := exec.Command("go", "list", "-deps", ".").Output()
	if err != nil {
		t.Fatalf("go list -deps: %v", err)
	}
	for _, dep := range strings.Fields(string(out)) {
		if strings.Contains(dep, "webview") || strings.Contains(dep, "/cmd/") || strings.HasSuffix(dep, "/cmd") {
			t.Errorf("the package depends on %s", dep)
		}
	}
	for _, file := range []string{"theater.go", "../internal/server/host.go"} {
		src, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(src, []byte("build.Build(")) {
			t.Errorf("%s calls build.Build", file)
		}
	}
}

// holdingGate is a BuildGate that holds the keys it was told to and records what was tried.
type holdingGate struct {
	held  map[string]bool
	tried []string
}

func (g *holdingGate) Acquire(context.Context, string) (func(), error) {
	return nil, errors.New("holdingGate: Acquire is not expected in this test")
}

func (g *holdingGate) TryAcquire(key string) (func(), bool) {
	g.tried = append(g.tried, key)
	if g.held[key] {
		return nil, false
	}
	return func() {}, true
}

// TestContractBuildGateRefusesRemovals: a host opened with a BuildGate asks it before removing; a
// key held (a build in another process) is ErrBuilding with nothing removed, and a free gate
// lets the removal through. BuildFormat and VariantRevision are the numbers the files carry.
func TestContractBuildGateRefusesRemovals(t *testing.T) {
	gate := &holdingGate{held: map[string]bool{"variant:" + contractMatchID: true}}
	h, err := theater.Open(theater.Config{DataDir: t.TempDir(), Source: &fakeSource{}, BuildRevision: "contract-test", BuildGate: gate})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close(time.Second) })
	if err := h.Register(context.Background(), theater.Match{ID: contractMatchID, MapName: "Aquarius", Chunk0: miniChunk0(t)}); err != nil {
		t.Fatal(err)
	}
	if freed, err := h.RemoveMatch(contractMatchID); !errors.Is(err, theater.ErrBuilding) || freed != 0 {
		t.Fatalf("RemoveMatch with the layer's key held = %d, %v, want ErrBuilding", freed, err)
	}
	if st := h.Status(contractMatchID, theater.QualityStandard); st.State == theater.StateAbsent {
		t.Fatalf("a refused removal unregistered the match: %+v", st)
	}
	gate.held = nil
	if _, err := h.RemoveMatch(contractMatchID); err != nil {
		t.Fatalf("RemoveMatch with the gate free: %v", err)
	}
	if st := h.Status(contractMatchID, theater.QualityStandard); st.State != theater.StateAbsent {
		t.Fatalf("Status after the removal = %+v, want absent", st)
	}
	if theater.BuildFormat < 1 || theater.VariantRevision < 1 {
		t.Fatalf("BuildFormat %d, VariantRevision %d: the exported numbers must be the files' own", theater.BuildFormat, theater.VariantRevision)
	}
}
