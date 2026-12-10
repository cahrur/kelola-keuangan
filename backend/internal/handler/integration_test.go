package handler

// Integration tests against a real PostgreSQL database.
//
// They run only when TEST_DB_NAME is set, so a plain `go test ./...` on a
// machine without a test database still passes:
//
//	TEST_DB_HOST=localhost TEST_DB_PORT=5432 TEST_DB_USER=me TEST_DB_PASS= \
//	TEST_DB_NAME=kk_test go test ./internal/handler/ -run Integration
//
// WARNING: every table used here is emptied first. Never point it at real data.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"catat-keuangan-backend/internal/model"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func integrationDB(t *testing.T) *gorm.DB {
	t.Helper()
	name := os.Getenv("TEST_DB_NAME")
	if name == "" {
		t.Skip("TEST_DB_NAME not set; skipping database integration test")
	}
	env := func(key, fallback string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return fallback
	}
	dsn := fmt.Sprintf("host=%s port=%s user=%s password='%s' dbname=%s sslmode=disable TimeZone=Asia/Jakarta",
		env("TEST_DB_HOST", "localhost"), env("TEST_DB_PORT", "5432"), env("TEST_DB_USER", "postgres"), os.Getenv("TEST_DB_PASS"), name)
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Transaction{}, &model.Wallet{}, &model.Category{}, &model.Obligation{}, &model.ObligationChecklist{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("TRUNCATE transactions, wallets, categories, obligations, obligation_checklists RESTART IDENTITY").Error; err != nil {
		t.Fatal(err)
	}
	return db
}

type apiClient struct {
	t      *testing.T
	router *gin.Engine
}

// asUser sends a request authenticated as userID, the same way AuthMiddleware
// would after validating a token.
func newAPIClient(t *testing.T, db *gorm.DB) *apiClient {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		var uid uint
		fmt.Sscan(c.GetHeader("X-Test-User"), &uid)
		c.Set("userID", uid)
		c.Next()
	})
	th := NewTransactionHandler(db)
	oh := NewObligationHandler(db)
	r.POST("/transactions", th.Create)
	r.PUT("/transactions/:id", th.Update)
	r.GET("/transactions", th.List)
	r.GET("/obligations", oh.List)
	r.GET("/obligations/:id/checklist", oh.ListChecklist)
	r.POST("/obligations/:id/checklist", oh.TogglePeriod)
	return &apiClient{t: t, router: r}
}

func (a *apiClient) do(user uint, method, path string, body any) (int, map[string]any) {
	a.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-User", fmt.Sprint(user))
	w := httptest.NewRecorder()
	a.router.ServeHTTP(w, req)
	var out map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func TestIntegrationObligationListIncludesOnlyOwnChecklists(t *testing.T) {
	db := integrationDB(t)
	api := newAPIClient(t, db)

	const alice, bob = 1, 2
	mk := func(user uint, name string) model.Obligation {
		o := model.Obligation{UserID: user, Name: name, Type: "monthly", StartDate: "2025-01-01", Amount: 100000}
		if err := db.Create(&o).Error; err != nil {
			t.Fatal(err)
		}
		return o
	}
	kos, internet, unpaid := mk(alice, "Kos"), mk(alice, "Internet"), mk(alice, "Belum dibayar")
	bobs := mk(bob, "Punya Bob")

	for _, p := range []struct {
		o      model.Obligation
		user   uint
		period string
	}{{kos, alice, "2026-12"}, {kos, alice, "2026-10"}, {kos, alice, "2026-11"}, {internet, alice, "2026-12"}, {bobs, bob, "2026-12"}} {
		if code, _ := api.do(p.user, http.MethodPost, fmt.Sprintf("/obligations/%d/checklist", p.o.ID), map[string]string{"period": p.period}); code != http.StatusCreated && code != http.StatusOK {
			t.Fatalf("toggle failed: %d", code)
		}
	}

	code, body := api.do(alice, http.MethodGet, "/obligations?include=checklist", nil)
	if code != http.StatusOK {
		t.Fatalf("list: %d", code)
	}
	list := body["data"].([]any)
	if len(list) != 3 {
		t.Fatalf("alice should see 3 obligations, got %d", len(list))
	}

	for _, item := range list {
		o := item.(map[string]any)
		id := uint(o["id"].(float64))
		embedded, ok := o["checklist"].([]any)
		if !ok {
			t.Fatalf("obligation %d: checklist missing or null: %#v", id, o["checklist"])
		}
		// Must match exactly what the per-obligation endpoint returns.
		_, single := api.do(alice, http.MethodGet, fmt.Sprintf("/obligations/%d/checklist", id), nil)
		perItem, _ := single["data"].([]any)
		a, _ := json.Marshal(embedded)
		b, _ := json.Marshal(perItem)
		if id == unpaid.ID {
			if len(embedded) != 0 {
				t.Fatalf("unpaid obligation should have an empty checklist, got %s", a)
			}
			continue
		}
		if string(a) != string(b) {
			t.Fatalf("obligation %d: embedded %s != per-item %s", id, a, b)
		}
		for _, cl := range embedded {
			if uint(cl.(map[string]any)["obligation_id"].(float64)) != id {
				t.Fatalf("checklist of another obligation leaked into %d", id)
			}
		}
	}
	// Periods come back in order, as the per-item endpoint returns them.
	var kosPeriods []string
	for _, item := range list {
		o := item.(map[string]any)
		if uint(o["id"].(float64)) == kos.ID {
			for _, cl := range o["checklist"].([]any) {
				kosPeriods = append(kosPeriods, cl.(map[string]any)["period"].(string))
			}
		}
	}
	if fmt.Sprint(kosPeriods) != "[2026-10 2026-11 2026-12]" {
		t.Fatalf("unexpected periods for Kos: %v", kosPeriods)
	}

	// Without the flag the old response shape is unchanged (checklist null).
	_, plain := api.do(alice, http.MethodGet, "/obligations", nil)
	for _, item := range plain["data"].([]any) {
		if item.(map[string]any)["checklist"] != nil {
			t.Fatal("checklist must only be filled when requested")
		}
	}

	// Bob sees only his own, with his own checklist.
	_, bobBody := api.do(bob, http.MethodGet, "/obligations?include=checklist", nil)
	bobList := bobBody["data"].([]any)
	if len(bobList) != 1 || len(bobList[0].(map[string]any)["checklist"].([]any)) != 1 {
		t.Fatalf("bob's view is wrong: %#v", bobList)
	}
}

func TestIntegrationTransactionDateMustBeISO(t *testing.T) {
	db := integrationDB(t)
	api := newAPIClient(t, db)

	const user = 7
	wallet := model.Wallet{UserID: user, Name: "Dompet", Balance: 1_000_000}
	cat := model.Category{UserID: user, Name: "Makan", Type: "expense"}
	db.Create(&wallet)
	db.Create(&cat)

	base := map[string]any{"type": "expense", "amount": 25000, "description": "Makan siang", "category_id": cat.ID, "wallet_id": wallet.ID}
	with := func(date string) map[string]any {
		m := map[string]any{}
		for k, v := range base {
			m[k] = v
		}
		m["date"] = date
		return m
	}

	for _, bad := range []string{"2026-3-5", "05/03/2026", "2026-02-30", "2026-12-10T10:00:00Z", "kemarin"} {
		if code, _ := api.do(user, http.MethodPost, "/transactions", with(bad)); code != http.StatusBadRequest && code != http.StatusUnprocessableEntity {
			t.Errorf("date %q accepted with status %d", bad, code)
		}
	}
	var count int64
	db.Model(&model.Transaction{}).Count(&count)
	db.First(&wallet, wallet.ID)
	if count != 0 || wallet.Balance != 1_000_000 {
		t.Fatalf("rejected requests changed data: %d transactions, balance %.2f", count, wallet.Balance)
	}

	code, created := api.do(user, http.MethodPost, "/transactions", with("2026-12-10"))
	if code != http.StatusCreated && code != http.StatusOK {
		t.Fatalf("valid date rejected: %d %v", code, created)
	}
	id := uint(created["data"].(map[string]any)["id"].(float64))
	db.First(&wallet, wallet.ID)
	if wallet.Balance != 975_000 {
		t.Fatalf("balance after expense: %.2f", wallet.Balance)
	}

	if code, _ := api.do(user, http.MethodPut, fmt.Sprintf("/transactions/%d", id), map[string]any{"date": "10-12-2026"}); code != http.StatusBadRequest && code != http.StatusUnprocessableEntity {
		t.Fatalf("update with bad date accepted: %d", code)
	}
	var txn model.Transaction
	db.First(&txn, id)
	if txn.Date != "2026-12-10" {
		t.Fatalf("rejected update changed the date to %q", txn.Date)
	}
	if code, _ := api.do(user, http.MethodPut, fmt.Sprintf("/transactions/%d", id), map[string]any{"date": "2026-12-09"}); code != http.StatusOK {
		t.Fatalf("valid update rejected: %d", code)
	}
	db.First(&txn, id)
	db.First(&wallet, wallet.ID)
	if txn.Date != "2026-12-09" || wallet.Balance != 975_000 {
		t.Fatalf("after valid update: date %q balance %.2f", txn.Date, wallet.Balance)
	}

	// An old record with a malformed date (stored before validation existed)
	// stays editable when the client sends that same date back, as old app
	// versions do on every edit.
	legacy := model.Transaction{UserID: user, Type: "expense", Amount: 10_000, Description: "Data lama", CategoryID: cat.ID, Date: "2026-3-5"}
	db.Create(&legacy)
	if code, body := api.do(user, http.MethodPut, fmt.Sprintf("/transactions/%d", legacy.ID), map[string]any{"description": "Data lama (edit)", "date": "2026-3-5", "amount": 10_000}); code != http.StatusOK {
		t.Fatalf("editing an old record with its own date failed: %d %v", code, body)
	}
	db.First(&legacy, legacy.ID)
	if legacy.Description != "Data lama (edit)" || legacy.Date != "2026-3-5" {
		t.Fatalf("legacy edit not applied: %+v", legacy)
	}
	// Changing it to another malformed date is still refused.
	if code, _ := api.do(user, http.MethodPut, fmt.Sprintf("/transactions/%d", legacy.ID), map[string]any{"date": "2026-3-6"}); code == http.StatusOK {
		t.Fatal("new malformed date accepted on update")
	}
}
