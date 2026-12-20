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
	schema := fmt.Sprintf("t_%d", rand.Int63())
	if _, err := admin.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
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
	t.Cleanup(func() {
		db.Close()
		admin.Exec("DROP SCHEMA " + schema + " CASCADE")
		admin.Close()
	})
	if err := migrate.Run(db, "../../migrations"); err != nil {
		t.Fatal(err)
	}
	return db
}
