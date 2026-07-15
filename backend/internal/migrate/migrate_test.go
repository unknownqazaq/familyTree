package migrate

import (
	"io/fs"
	"reflect"
	"testing"
	"time"
)

// fakeEntry is a minimal os.DirEntry for testing pending() without a filesystem.
type fakeEntry struct {
	name  string
	isDir bool
}

func (f fakeEntry) Name() string               { return f.name }
func (f fakeEntry) IsDir() bool                { return f.isDir }
func (f fakeEntry) Type() fs.FileMode          { return 0 }
func (f fakeEntry) Info() (fs.FileInfo, error) { return fakeInfo{f.name}, nil }

type fakeInfo struct{ name string }

func (fi fakeInfo) Name() string       { return fi.name }
func (fi fakeInfo) Size() int64        { return 0 }
func (fi fakeInfo) Mode() fs.FileMode  { return 0 }
func (fi fakeInfo) ModTime() time.Time { return time.Time{} }
func (fi fakeInfo) IsDir() bool        { return false }
func (fi fakeInfo) Sys() any           { return nil }

func TestPending_SkipsAppliedNonSQLAndDirs_AndSorts(t *testing.T) {
	files := []fs.DirEntry{
		fakeEntry{"002_add_status.sql", false},
		fakeEntry{"001_init.sql", false},
		fakeEntry{"README.md", false},
		fakeEntry{"subdir", true},
	}
	applied := map[string]bool{"001_init.sql": true}

	got := pending(files, applied)
	want := []string{"002_add_status.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("expected %v, got %v", want, got)
	}
}

func TestPending_ReturnsAllWhenNoneApplied_InOrder(t *testing.T) {
	files := []fs.DirEntry{
		fakeEntry{"003_c.sql", false},
		fakeEntry{"001_a.sql", false},
		fakeEntry{"002_b.sql", false},
	}
	got := pending(files, map[string]bool{})
	want := []string{"001_a.sql", "002_b.sql", "003_c.sql"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("expected %v, got %v", want, got)
	}
}
