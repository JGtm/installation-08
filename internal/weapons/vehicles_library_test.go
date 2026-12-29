// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.

package weapons

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"testing"
)

// The weapon build makes no vehicle: they are their own job (BuildVehicles).
func TestWeaponsBuildExcludesVehicles(t *testing.T) {
	read := 0
	for _, name := range []string{"library.go", "passes.go"} {
		f, err := parser.ParseFile(token.NewFileSet(), name, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, d := range f.Decls {
			fn, ok := d.(*ast.FuncDecl)
			if !ok || (name == "library.go" && fn.Name.Name != "Build") {
				continue
			}
			read++
			ast.Inspect(fn.Body, func(n ast.Node) bool {
				if c, ok := n.(*ast.CallExpr); ok {
					if id, ok := c.Fun.(*ast.Ident); ok && (id.Name == "buildVehicleModels" || id.Name == "BuildVehicles") {
						t.Errorf("the weapon build still builds vehicles (%s)", fn.Name.Name)
					}
				}
				return true
			})
		}
	}
	if read < 2 {
		t.Fatalf("read %d functions of the build", read)
	}
}

func TestVehiclesReady(t *testing.T) {
	stamp := func(schema int) string { return fmt.Sprintf(`{"schema":%d,"generator":%q}`, schema, vehicleGenerator) }
	dir := t.TempDir()
	if VehiclesReady(dir) {
		t.Fatal("missing stamp accepted")
	}
	path := filepath.Join(dir, "vehicles")
	if err := os.MkdirAll(path, 0755); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		data string
		want bool
	}{{stamp(vehicleSchema), true}, {stamp(vehicleSchema - 1), false}, {`{"schema":0}`, false}, {`broken`, false}} {
		if err := os.WriteFile(filepath.Join(path, "index.json"), []byte(tc.data), 0644); err != nil {
			t.Fatal(err)
		}
		if got := VehiclesReady(dir); got != tc.want {
			t.Fatalf("%s: %v", tc.data, got)
		}
	}
}
