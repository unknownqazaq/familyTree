package handlers

import (
	"errors"
	"net/http"
	"testing"
)

func TestPersonErrStatus_HusbandMustBeMale(t *testing.T) {
	if got := personErrStatus(errors.New("husband must be male")); got != http.StatusBadRequest {
		t.Fatalf("got %d", got)
	}
}

func TestPersonErrStatus_WifeParentMustBeMale(t *testing.T) {
	if got := personErrStatus(errors.New("wife's parent must be male")); got != http.StatusBadRequest {
		t.Fatalf("got %d", got)
	}
}
