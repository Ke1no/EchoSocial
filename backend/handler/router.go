package handler

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"

	"socialai/storage"
)

type API struct {
	db     storage.Store
	secret []byte
}

func NewRouter(db storage.Store, secret []byte, origins string) http.Handler {
	api := &API{db: db, secret: secret}
	router := http.NewServeMux()
	mode := "cloud"
	// The legacy JSON echo endpoint remains separate from persistent posts.
	router.HandleFunc("POST /upload", uploadHandler)
	router.HandleFunc("POST /users", api.signup)
	router.HandleFunc("POST /auth/login", api.login)
	router.HandleFunc("GET /auth/me", api.protected(func(w http.ResponseWriter, r *http.Request, user string) {
		jsonResponse(w, 200, map[string]any{"username": user, "demo": strings.HasPrefix(user, "guest-")})
	}))
	router.HandleFunc("POST /posts", api.protected(api.publish))
	router.HandleFunc("GET /posts/search", api.protected(api.search))
	router.HandleFunc("DELETE /posts/{id}", api.protected(api.deletePost))
	router.HandleFunc("GET /media/{id}", api.media)
	local, ok := db.(*storage.Local)
	if ok {
		mode = "local"
		router.HandleFunc("POST /auth/demo", api.demo)
	}
	router.HandleFunc("GET /posts/featured", func(w http.ResponseWriter, r *http.Request) {
		if local == nil {
			jsonResponse(w, 200, []any{})
			return
		}
		jsonResponse(w, 200, local.Featured())
	})
	router.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		jsonResponse(w, 200, map[string]string{"status": "ok", "mode": mode})
	})
	return cors(router, origins)
}

func cors(next http.Handler, origins string) http.Handler {
	allowed := make(map[string]bool)
	for _, origin := range strings.Split(origins, ",") {
		allowed[strings.TrimSuffix(strings.TrimSpace(origin), "/")] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Add("Vary", "Origin")
		if origin := r.Header.Get("Origin"); origin != "" {
			if !allowed[origin] {
				fail(w, 403, "Origin not allowed.")
				return
			}
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Range")
			h.Set("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges")
			h.Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func jsonResponse(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, status int, msg string) {
	jsonResponse(w, status, map[string]string{"error": msg})
}

func dbError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, storage.ErrNotFound):
		fail(w, 404, "Post not found.")
	case errors.Is(err, storage.ErrForbidden):
		fail(w, 403, "Only the author can delete this post.")
	case errors.Is(err, storage.ErrConflict):
		fail(w, 409, "Username already taken.")
	default:
		log.Printf("storage: %v", err)
		fail(w, 500, "Storage unavailable.")
	}
}
