package handler

import (
	"context"
	"strings"
	"testing"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestAILookupAlwaysScopesRecordsAndJoins(t *testing.T) {
	db, err := gorm.Open(postgres.Open("host=localhost user=test dbname=test sslmode=disable"), &gorm.Config{
		DryRun: true, DisableAutomaticPing: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	for name, dataset := range aiDatasets {
		t.Run(name, func(t *testing.T) {
			for _, account := range []uint{100, 200} {
				lookup := aiLookup{Dataset: name, Keyword: "catatan akun lainnya"}
				var rows []map[string]any
				query := aiLookupQuery(db, account, lookup).Select(dataset.columns).Limit(aiLookupPageSize).Find(&rows)
				if query.Error != nil {
					t.Fatal(query.Error)
				}
				sql := query.Statement.SQL.String()
				owner := "r.user_id = $1"
				if name == "pembayaran_tanggungan" {
					owner = "owner.user_id = $1"
				}
				if !strings.HasPrefix(sql, "SELECT ") || !strings.Contains(sql, owner) || query.Statement.Vars[0] != account {
					t.Fatalf("unscoped read for account %d: %s", account, sql)
				}
				if strings.Contains(sql, lookup.Keyword) || query.Statement.Vars[1] != lookup.Keyword {
					t.Fatal("keyword must be bound as a parameter")
				}
				if strings.Count(sql, "LEFT JOIN ") != strings.Count(sql, ".user_id = r.user_id") {
					t.Fatalf("lookup joins lack matching ownership: %s", sql)
				}
			}
		})
	}
}

func TestAILookupRejectsUnsupportedRequests(t *testing.T) {
	for _, content := range []string{
		`CARI_DATA {"dataset":"transaksi","user_id":42}`,
		`CARI_DATA {"dataset":"transaksi","sql":"SELECT * FROM users"}`,
		`CARI_DATA {"dataset":"users"}`,
		`CARI_DATA {"dataset":"transaksi","dari":"2026-02-30"}`,
		`CARI_DATA {"dataset":"transaksi","dari":"2026-02-03","sampai":"2026-02-01"}`,
		`CARI_DATA {"dataset":"hutang","halaman":-1}`,
	} {
		lookup, requested, err := parseAILookup(content)
		if !requested || (err == nil && lookup.validate() == nil) {
			t.Errorf("accepted invalid lookup: %s", content)
		}
	}
	if _, err := (&AIHandler{}).lookupFinancialData(context.Background(), 0, aiLookup{Dataset: "transaksi"}); err == nil {
		t.Fatal("lookup should reject missing account before querying")
	}
}

func TestParseAILookupToleratesWrappedRequests(t *testing.T) {
	for _, content := range []string{
		`CARI_DATA {"dataset":"transaksi","jenis":"expense"}`,
		"Baik, saya cari dulu.\nCARI_DATA {\"dataset\":\"transaksi\",\"jenis\":\"expense\"}",
		"```\nCARI_DATA {\"dataset\":\"transaksi\",\"jenis\":\"expense\"}\n```",
		"<think>pakai CARI_DATA nanti</think>\nCARI_DATA: {\"dataset\":\"transaksi\",\"jenis\":\"expense\"}",
	} {
		lookup, requested, err := parseAILookup(content)
		if !requested || err != nil || lookup.Dataset != "transaksi" || lookup.Type != "expense" {
			t.Errorf("lookup not parsed from %q: %+v %v %v", content, lookup, requested, err)
		}
	}
	lookup, _, err := parseAILookup(`CARI_DATA {"dataset":"hutang","jenis":"settled"}`)
	if err != nil || lookup.Status != "settled" || lookup.Type != "" || lookup.validate() != nil {
		t.Errorf("debt status in jenis not normalised: %+v %v", lookup, err)
	}
	if _, requested, _ := parseAILookup("Total pengeluaran bulan ini Rp 1.000.000."); requested {
		t.Error("plain answer treated as lookup")
	}
}

func TestCleanAIReplyRemovesInternalMarkup(t *testing.T) {
	got := cleanAIReply("<think>rahasia</think>Halo\nCARI_DATA {\"dataset\":\"kantong\"}\n```\n```\n\n\n\nSelesai")
	if got != "Halo\n\nSelesai" {
		t.Errorf("unexpected cleaned reply: %q", got)
	}
}

func TestFormatRupiahInText(t *testing.T) {
	got := formatRupiahInText("Saldo Rp 1500000 | Selisih Rp -25000 | Rp 500")
	if got != "Saldo Rp 1.500.000 | Selisih -Rp 25.000 | Rp 500" {
		t.Errorf("unexpected format: %q", got)
	}
}
