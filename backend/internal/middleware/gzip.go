package middleware

import (
	"compress/gzip"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

// gzipMinSize is the smallest body worth compressing. Tiny JSON replies cost
// more CPU to compress than they save on the wire.
const gzipMinSize = 1024

var gzipWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.DefaultCompression)
		return w
	},
}

// Gzip compresses responses for clients that accept it. JSON lists such as a
// year of transactions shrink by roughly 85-90%, which matters most on mobile
// data, where the Android app spends most of its startup waiting.
//
// The body is buffered until it reaches gzipMinSize, so small replies go out
// uncompressed and untouched.
func Gzip() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method == http.MethodHead ||
			!strings.Contains(c.GetHeader("Accept-Encoding"), "gzip") ||
			c.GetHeader("Upgrade") != "" {
			c.Next()
			return
		}

		gw := &gzipResponseWriter{ResponseWriter: c.Writer}
		c.Writer = gw
		c.Header("Vary", "Accept-Encoding")
		defer gw.finish()
		c.Next()
	}
}

type gzipResponseWriter struct {
	gin.ResponseWriter
	buf     []byte
	gz      *gzip.Writer
	decided bool
	status  int
}

func (w *gzipResponseWriter) WriteHeader(code int) {
	// Defer the real header until we know whether the body is compressed.
	w.status = code
}

func (w *gzipResponseWriter) WriteHeaderNow() {
	// gin calls this before writing; the header goes out in decide().
}

func (w *gzipResponseWriter) Write(data []byte) (int, error) {
	if w.decided {
		if w.gz != nil {
			return w.gz.Write(data)
		}
		return w.ResponseWriter.Write(data)
	}
	w.buf = append(w.buf, data...)
	if len(w.buf) >= gzipMinSize {
		if err := w.decide(); err != nil {
			return 0, err
		}
	}
	return len(data), nil
}

func (w *gzipResponseWriter) WriteString(s string) (int, error) {
	return w.Write([]byte(s))
}

func (w *gzipResponseWriter) Written() bool {
	return w.decided || len(w.buf) > 0 || w.ResponseWriter.Written()
}

func (w *gzipResponseWriter) Status() int {
	if w.status != 0 {
		return w.status
	}
	return w.ResponseWriter.Status()
}

// decide sends the header and flushes what has been buffered so far.
func (w *gzipResponseWriter) decide() error {
	w.decided = true
	h := w.ResponseWriter.Header()
	compress := len(w.buf) >= gzipMinSize && h.Get("Content-Encoding") == "" && compressible(h.Get("Content-Type"))

	if compress {
		h.Set("Content-Encoding", "gzip")
		h.Del("Content-Length")
		w.gz = gzipWriterPool.Get().(*gzip.Writer)
		w.gz.Reset(w.ResponseWriter)
	}
	if w.status != 0 {
		w.ResponseWriter.WriteHeader(w.status)
	}
	w.ResponseWriter.WriteHeaderNow()

	buf := w.buf
	w.buf = nil
	if len(buf) == 0 {
		return nil
	}
	var err error
	if w.gz != nil {
		_, err = w.gz.Write(buf)
	} else {
		_, err = w.ResponseWriter.Write(buf)
	}
	return err
}

func (w *gzipResponseWriter) finish() {
	if !w.decided {
		_ = w.decide()
	}
	if w.gz != nil {
		_ = w.gz.Close()
		gzipWriterPool.Put(w.gz)
		w.gz = nil
	}
}

func (w *gzipResponseWriter) Flush() {
	if !w.decided {
		_ = w.decide()
	}
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	w.ResponseWriter.Flush()
}

func compressible(contentType string) bool {
	ct := strings.ToLower(contentType)
	return strings.HasPrefix(ct, "application/json") ||
		strings.HasPrefix(ct, "text/") ||
		strings.HasPrefix(ct, "application/javascript") ||
		strings.HasPrefix(ct, "image/svg+xml") ||
		strings.HasPrefix(ct, "application/manifest+json")
}
