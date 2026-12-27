package main

import (
	"crypto/rand"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"socialai/cloud"
	"socialai/handler"
	"socialai/storage"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func signingKey(mode, dir string) ([]byte, error) {
	if secret := os.Getenv("JWT_SECRET"); secret != "" || mode == "cloud" {
		if len(strings.TrimSpace(secret)) < 32 {
			return nil, errors.New("set JWT_SECRET to at least 32 random bytes")
		}
		return []byte(secret), nil
	}
	path := filepath.Join(dir, "jwt.key")
	key, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		key = make([]byte, 32)
		rand.Read(key)
		err = os.WriteFile(path, key, 0600)
	}
	if err != nil {
		return nil, err
	}
	if len(key) != 32 {
		return nil, errors.New("invalid local JWT key file")
	}
	return key, nil
}

func openStore(mode, dir string) (storage.Store, error) {
	if os.Getenv("GAE_ENV") != "" && mode != "cloud" {
		return nil, errors.New("App Engine requires STORAGE_MODE=cloud")
	}
	switch mode {
	case "cloud":
		if err := cloud.LoadSecrets(); err != nil {
			return nil, err
		}
		return cloud.New()
	case "local":
		db, err := storage.OpenLocal(dir)
		if err != nil {
			return nil, err
		}
		if seedDir := env("SEED_DIR", "./seed"); seedDir != "off" {
			if err := handler.LoadSeeds(db, seedDir); err != nil {
				return nil, err
			}
		}
		return db, nil
	default:
		return nil, errors.New("STORAGE_MODE must be local or cloud")
	}
}

func main() {
	mode := env("STORAGE_MODE", "local")
	dir := env("DATA_DIR", "./data")
	db, err := openStore(mode, dir)
	if err != nil {
		log.Fatal(err)
	}
	key, err := signingKey(mode, dir)
	if err != nil {
		log.Fatal(err)
	}
	addr := env("LISTEN_ADDR", "127.0.0.1:8080")
	if port := os.Getenv("PORT"); port != "" {
		addr = ":" + port
	}
	origins := env("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
	server := &http.Server{
		Addr:              addr,
		Handler:           handler.NewRouter(db, key, origins),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       45 * time.Second,
		WriteTimeout:      90 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("EchoSocial API listening on %s (%s storage)", addr, mode)
	log.Fatal(server.ListenAndServe())
}
