package storage

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"socialai/model"
)

func TestSingleWinnerForConcurrentRegistration(t *testing.T) {
	dir := t.TempDir()
	db, err := OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 8)
	var group sync.WaitGroup
	for range cap(results) {
		group.Go(func() {
			results <- db.CreateUser(t.Context(), model.User{Username: "alice", Hash: "hash"})
		})
	}
	group.Wait()
	close(results)
	winners := 0
	for err := range results {
		if err == nil {
			winners++
		} else if !errors.Is(err, ErrConflict) {
			t.Fatalf("registration: %v", err)
		}
	}
	if winners != 1 {
		t.Fatalf("got %d successful registrations", winners)
	}
	reopened, err := OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := reopened.GetUser(t.Context(), "alice"); err != nil || got.Hash != "hash" {
		t.Fatalf("reopened store: %+v, %v", got, err)
	}
}

func TestFailedCommitRollsBackUserAndMedia(t *testing.T) {
	dir := t.TempDir()
	db, err := OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate an unreachable metadata destination without relying on OS ACLs.
	if err := os.Mkdir(filepath.Join(dir, "store.json"), 0700); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if db.CreateUser(ctx, model.User{Username: "alice"}) == nil {
		t.Fatal("registration must fail when metadata cannot be written")
	}
	if _, err := db.GetUser(ctx, "alice"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("uncommitted account visible: %v", err)
	}
	post := model.Post{Id: "0123456789abcdef0123456789abcdef", User: "alice"}
	if db.SavePost(ctx, post, []byte("media")) == nil {
		t.Fatal("post must fail when metadata cannot be written")
	}
	if posts, err := db.Search(ctx, "", ""); err != nil || len(posts) != 0 {
		t.Fatalf("uncommitted post visible: %+v, %v", posts, err)
	}
	if _, err := os.Stat(db.mediaPath(post.Id)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("uncommitted media remains: %v", err)
	}
}
