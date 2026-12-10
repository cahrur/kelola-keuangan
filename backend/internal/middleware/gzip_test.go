package middleware

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func gzipTestRouter() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(Gzip())
	r.GET("/big", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"data": strings.Repeat("transaksi ", 500)})
	})
	r.GET("/small", func(c *gin.Context) { c.JSON(http.StatusCreated, gin.H{"ok": true}) })
	r.GET("/empty", func(c *gin.Context) { c.Status(http.StatusNoContent) })
	return r
}

func TestGzipCompressesLargeJSON(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/big", nil)
	req.Header.Set("Accept-Encoding", "gzip, deflate")
	w := httptest.NewRecorder()
	gzipTestRouter().ServeHTTP(w, req)

	if w.Code != http.StatusOK || w.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip 200, got %d %q", w.Code, w.Header().Get("Content-Encoding"))
	}
	zr, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(zr)
	if !strings.Contains(string(body), `"data":"transaksi transaksi`) {
		t.Fatalf("unexpected body: %.80s", body)
	}
}

func TestGzipLeavesSmallAndEmptyRepliesAlone(t *testing.T) {
	for path, code := range map[string]int{"/small": http.StatusCreated, "/empty": http.StatusNoContent} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Accept-Encoding", "gzip")
		w := httptest.NewRecorder()
		gzipTestRouter().ServeHTTP(w, req)
		if w.Code != code || w.Header().Get("Content-Encoding") != "" {
			t.Errorf("%s: got %d %q", path, w.Code, w.Header().Get("Content-Encoding"))
		}
	}
	req := httptest.NewRequest(http.MethodGet, "/small", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	gzipTestRouter().ServeHTTP(w, req)
	if w.Body.String() != `{"ok":true}` {
		t.Errorf("small body changed: %q", w.Body.String())
	}
}

func TestGzipSkipsClientsWithoutSupport(t *testing.T) {
	w := httptest.NewRecorder()
	gzipTestRouter().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/big", nil))
	if w.Header().Get("Content-Encoding") != "" || !strings.Contains(w.Body.String(), "transaksi") {
		t.Fatal("response compressed for a client that did not ask")
	}
}
