package main

import (
	"bytes"
	"testing"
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
