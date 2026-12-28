package middleware

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// authThrottle is a fixed-window counter keyed by client IP and route. It
// exists for the public auth endpoints, which had no limit at all: login
// could be credential-stuffed at bcrypt speed, and register/forgot could
// be used to flood accounts and inboxes. In-memory is deliberate — this
// is a single-binary deployment, and a restart clearing the windows is a
// smaller problem than a database write per login attempt.
type authThrottle struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	now    func() time.Time
	limit  int
	window time.Duration
	// failuresOnly counts only responses with status >= 400, so a busy
	// office behind one NAT is not locked out by successful sign-ins;
	// what gets throttled is guessing.
	failuresOnly bool
}

func newAuthThrottle(limit int, window time.Duration, failuresOnly bool) *authThrottle {
	return &authThrottle{hits: map[string][]time.Time{}, now: time.Now, limit: limit, window: window, failuresOnly: failuresOnly}
}

// allow reports whether key may proceed, and records the hit when the
// throttle counts attempts rather than failures.
func (t *authThrottle) allow(key string) (bool, int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	cutoff := now.Add(-t.window)
	kept := t.hits[key][:0]
	for _, at := range t.hits[key] {
		if at.After(cutoff) {
			kept = append(kept, at)
		}
	}
	if len(kept) >= t.limit {
		t.hits[key] = kept
		retry := int(kept[0].Add(t.window).Sub(now).Seconds()) + 1
		return false, retry
	}
	if !t.failuresOnly {
		kept = append(kept, now)
	}
	t.hits[key] = kept
	return true, 0
}

func (t *authThrottle) recordFailure(key string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.hits[key] = append(t.hits[key], t.now())
	// Opportunistic cleanup so the map cannot grow without bound under a
	// distributed attempt: once it is large, drop expired keys.
	if len(t.hits) > 10000 {
		cutoff := t.now().Add(-t.window)
		for k, ats := range t.hits {
			if len(ats) == 0 || !ats[len(ats)-1].After(cutoff) {
				delete(t.hits, k)
			}
		}
	}
}

func (t *authThrottle) handler() gin.HandlerFunc {
	return func(c *gin.Context) {
		key := c.ClientIP() + " " + c.FullPath()
		if ok, retry := t.allow(key); !ok {
			c.Header("Retry-After", strconv.Itoa(retry))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"success":    false,
				"error":      "Too many attempts. Try again later.",
				"code":       "rate_limited",
				"retryAfter": retry,
			})
			return
		}
		c.Next()
		if t.failuresOnly && c.Writer.Status() >= 400 {
			t.recordFailure(key)
		}
	}
}

// LoginThrottle limits failed sign-ins per IP: 10 failures per 5 minutes.
// Successful logins are never counted.
func LoginThrottle() gin.HandlerFunc {
	return newAuthThrottle(10, 5*time.Minute, true).handler()
}

// AuthAttemptThrottle limits total attempts per IP on the other public
// auth endpoints (register, forgot/resend, reset, verify), where every
// call can mint an account, a token, or an email.
func AuthAttemptThrottle(limit int) gin.HandlerFunc {
	return newAuthThrottle(limit, 5*time.Minute, false).handler()
}
