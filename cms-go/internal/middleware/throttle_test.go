package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func throttleRouter(t *authThrottle, status int) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.SetTrustedProxies(nil)
	r.POST("/login", t.handler(), func(c *gin.Context) { c.Status(status) })
	return r
}

func postLogin(r *gin.Engine) int {
	req := httptest.NewRequest(http.MethodPost, "/login", nil)
	req.RemoteAddr = "203.0.113.7:1234"
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec.Code
}

func TestLoginThrottleCountsFailuresOnly(t *testing.T) {
	th := newAuthThrottle(3, 5*time.Minute, true)
	now := time.Now()
	th.now = func() time.Time { return now }

	ok := throttleRouter(th, http.StatusOK)
	for i := 0; i < 10; i++ {
		if code := postLogin(ok); code != http.StatusOK {
			t.Fatalf("successful login %d throttled: %d", i, code)
		}
	}
	bad := throttleRouter(th, http.StatusUnauthorized)
	for i := 0; i < 3; i++ {
		if code := postLogin(bad); code != http.StatusUnauthorized {
			t.Fatalf("failed login %d: got %d", i, code)
		}
	}
	if code := postLogin(bad); code != http.StatusTooManyRequests {
		t.Fatalf("4th failed login: got %d, want 429", code)
	}
	// The window slides: after it passes, attempts are allowed again.
	now = now.Add(6 * time.Minute)
	if code := postLogin(bad); code != http.StatusUnauthorized {
		t.Fatalf("after window: got %d, want 401", code)
	}
}

func TestAuthAttemptThrottleCountsEveryCall(t *testing.T) {
	th := newAuthThrottle(2, 5*time.Minute, false)
	r := throttleRouter(th, http.StatusOK)
	if code := postLogin(r); code != http.StatusOK {
		t.Fatalf("1st: %d", code)
	}
	if code := postLogin(r); code != http.StatusOK {
		t.Fatalf("2nd: %d", code)
	}
	if code := postLogin(r); code != http.StatusTooManyRequests {
		t.Fatalf("3rd: got %d, want 429", code)
	}
}
