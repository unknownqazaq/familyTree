package services

import (
	"errors"
	"sync"
	"testing"
	"time"

	"family-tree/internal/models"
)

type statsRepo struct {
	*mockPersonRepo
	calls int
	err   error
}

func (r *statsRepo) PublicStats() (models.PublicStats, error) {
	r.calls++
	return models.PublicStats{People: r.calls}, r.err
}

func TestStats_ComputedOnceAndKeptOnFailure(t *testing.T) {
	repo := &statsRepo{err: errors.New("slow")}
	s := NewTreeService(repo)
	for i := 0; i < 2; i++ {
		if _, err := s.Stats(); err == nil {
			t.Fatal("a failure with nothing known must be reported")
		}
	}
	if repo.calls != 1 {
		t.Fatalf("failed query repeated at once: %d calls", repo.calls)
	}

	repo.err, s.statsUntil = nil, time.Time{}
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if got, err := s.Stats(); err != nil || got.People != 2 {
				t.Errorf("got %+v, %v", got, err)
			}
		}()
	}
	wg.Wait()
	if repo.calls != 2 {
		t.Fatalf("calls = %d", repo.calls)
	}

	repo.err, s.statsUntil = errors.New("slow"), time.Time{}
	if got, err := s.Stats(); err != nil || got.People != 2 {
		t.Fatalf("the last known numbers must stay: %+v, %v", got, err)
	}
}
