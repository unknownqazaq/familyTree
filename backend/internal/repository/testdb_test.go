package repository

import (
	"fmt"
	"math/rand"
	"net/url"
	"os"
	"testing"

	"family-tree/internal/migrate"

	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

func TestMain(m *testing.M) {
	moveLock = 20261221 // not the key of the tests of other packages, running at once
	os.Exit(m.Run())
}

// openTestDB returns a connection pinned to a fresh schema with all migrations
// applied. It skips when TEST_DATABASE_URL is unset.
func openTestDB(t *testing.T) *sqlx.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	admin, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { admin.Close() })
	schema := fmt.Sprintf("t_%d", rand.Int63())
	if _, err := admin.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
	// Registered right away so a later setup failure doesn't leak the schema
	// (cleanups run last-in first-out: this runs before admin.Close).
	t.Cleanup(func() { admin.Exec("DROP SCHEMA " + schema + " CASCADE") })
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	db, err := sqlx.Connect("postgres", u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() }) // before the DROP, which would wait on its connections
	if err := migrate.Run(db, "../../migrations"); err != nil {
		t.Fatal(err)
	}
	return db
}
