package main

import (
	"bytes"
	"testing"

	"socialai/storage"
)

func TestStartupConfiguration(t *testing.T) {
	t.Setenv("JWT_SECRET", "")
	dir := t.TempDir()
	first, err := signingKey("local", dir)
	if err != nil {
		t.Fatal(err)
	}
	second, err := signingKey("local", dir)
	if err != nil || !bytes.Equal(first, second) || len(first) != 32 {
		t.Fatal("a restart should retain the signing key")
	}
	if _, err := signingKey("cloud", dir); err == nil {
		t.Fatal("cloud must not reuse a local key")
	}
	t.Setenv("GAE_ENV", "standard")
	if _, err := openStore("local", dir); err == nil {
		t.Fatal("refuse ephemeral local data on App Engine")
	}
}

func TestPackagedSeedGallery(t *testing.T) {
	t.Setenv("GAE_ENV", "")
	t.Setenv("SEED_DIR", "./seed")
	db, err := openStore("local", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	gallery := db.(*storage.Local).Featured()
	if len(gallery) == 0 {
		t.Fatal("expected the packaged seed gallery")
	}
	for _, post := range gallery {
		b, mime, err := db.ReadMedia(t.Context(), post.Id)
		if err != nil || len(b) == 0 || mime != post.ContentType {
			t.Fatalf("seed %q is unreadable", post.Message)
		}
	}
}
