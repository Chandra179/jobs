package server

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

type readinessStoreStub struct {
	closed bool
}

func (s readinessStoreStub) IsClosed() bool {
	return s.closed
}

type readinessDBStub struct{ err error }

func (db readinessDBStub) PingContext(context.Context) error { return db.err }

func TestReadinessHandler(t *testing.T) {
	t.Parallel()

	tests := []struct {
		db         readinessDBStub
		name       string
		store      readinessStoreStub
		wantStatus int
	}{
		{name: "ready", wantStatus: http.StatusOK},
		{name: "database unavailable", db: readinessDBStub{err: errors.New("offline")}, wantStatus: http.StatusServiceUnavailable},
		{name: "badger closed", store: readinessStoreStub{closed: true}, wantStatus: http.StatusServiceUnavailable},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			response := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(response)
			context.Request = httptest.NewRequest(http.MethodGet, "/ready", nil)

			readinessHandler(tt.db, tt.store)(context)

			if got := response.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("Cache-Control = %q, want no-store", got)
			}
			if response.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d", response.Code, tt.wantStatus)
			}
		})
	}
}

func TestListenAddress(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		port string
		want string
	}{
		{port: "8080", want: ":8080"},
		{port: ":8080", want: ":8080"},
		{port: "127.0.0.1:8080", want: "127.0.0.1:8080"},
	} {
		if got := listenAddress(tt.port); got != tt.want {
			t.Errorf("listenAddress(%q) = %q, want %q", tt.port, got, tt.want)
		}
	}
}
