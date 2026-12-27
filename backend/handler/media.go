package handler

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"socialai/model"
	"socialai/storage"
)

const maxMedia = 20 << 20

var validID = regexp.MustCompile("^[0-9a-f]{32}$")

func validCaption(message string) bool {
	return strings.TrimSpace(message) != "" && utf8.ValidString(message) && utf8.RuneCountInString(message) <= 2000
}

// Check the container signature as well as the extension. Never serve
// a user-controlled media type, HTML or SVG from the API origin.
func mediaType(filename string, b []byte) string {
	if len(b) < 12 || len(b) > maxMedia {
		return ""
	}
	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".jpg", ".jpeg", ".png", ".gif":
		info, format, err := image.DecodeConfig(bytes.NewReader(b))
		if err != nil || info.Width < 1 || info.Height < 1 || int64(info.Width)*int64(info.Height) > 80_000_000 {
			return ""
		}
		if ext == ".jpg" {
			ext = ".jpeg"
		}
		if ext == "."+format {
			return "image/" + format
		}
	case ".webp":
		if len(b) >= 20 && http.DetectContentType(b) == "image/webp" &&
			uint64(binary.LittleEndian.Uint32(b[4:8]))+8 == uint64(len(b)) {
			return "image/webp"
		}
	case ".mp4", ".mov":
		box := int64(binary.BigEndian.Uint32(b))
		if box >= 16 && box <= int64(len(b)) && string(b[4:8]) == "ftyp" {
			if ext == ".mov" && string(b[8:12]) == "qt  " {
				return "video/quicktime"
			}
			if http.DetectContentType(b) == "video/mp4" {
				return "video/mp4"
			}
		}
	case ".webm":
		if http.DetectContentType(b) == "video/webm" {
			return "video/webm"
		}
	}
	return ""
}

func makePost(user, message, filename string, data []byte) (model.Post, error) {
	message = strings.TrimSpace(message)
	if !validCaption(message) {
		return model.Post{}, errors.New("Caption must contain 1–2000 characters.")
	}
	mime := mediaType(filename, data)
	if mime == "" {
		return model.Post{}, errors.New("Choose a valid JPEG, PNG, GIF, WebP, MP4, MOV or WebM file.")
	}
	id := randomHex(16)
	kind, _, _ := strings.Cut(mime, "/")
	return model.Post{
		Id: id, User: user, Message: message, Url: "/media/" + id, Type: kind,
		ContentType: mime, CreatedAt: time.Now().UTC(),
	}, nil
}

func (a *API) publish(w http.ResponseWriter, r *http.Request, username string) {
	r.Body = http.MaxBytesReader(w, r.Body, maxMedia+(64<<10))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		var size *http.MaxBytesError
		if errors.As(err, &size) {
			fail(w, 413, "Media exceeds 20 MiB.")
			return
		}
		fail(w, 400, "Send a multipart caption and file.")
		return
	}
	defer r.MultipartForm.RemoveAll()
	form := r.MultipartForm
	if len(form.File) != 1 || len(form.File["media_file"]) != 1 || len(form.Value) != 1 || len(form.Value["message"]) != 1 {
		fail(w, 400, "Send one message and one media_file.")
		return
	}
	header := form.File["media_file"][0]
	if header.Size > maxMedia {
		fail(w, 413, "Media exceeds 20 MiB.")
		return
	}
	f, err := header.Open()
	if err != nil {
		fail(w, 400, "Unable to open media.")
		return
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		fail(w, 400, "Unable to read media.")
		return
	}
	post, err := makePost(username, form.Value["message"][0], header.Filename, data)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	if err := a.db.SavePost(r.Context(), post, data); err != nil {
		dbError(w, err)
		return
	}
	jsonResponse(w, 201, post)
}

func (a *API) search(w http.ResponseWriter, r *http.Request, _ string) {
	q := r.URL.Query()
	user := strings.ToLower(strings.TrimSpace(q.Get("user")))
	keyword := strings.TrimSpace(q.Get("keywords"))
	if user != "" {
		keyword = ""
	}
	if len(user) > 128 || utf8.RuneCountInString(keyword) > 200 {
		fail(w, 400, "Search is too long.")
		return
	}
	posts, err := a.db.Search(r.Context(), user, keyword)
	if err != nil {
		dbError(w, err)
		return
	}
	if posts == nil {
		posts = []model.Post{}
	}
	jsonResponse(w, 200, posts)
}

func (a *API) deletePost(w http.ResponseWriter, r *http.Request, username string) {
	id := r.PathValue("id")
	if !validID.MatchString(id) {
		dbError(w, storage.ErrNotFound)
		return
	}
	if err := a.db.DeletePost(r.Context(), id, username); err != nil {
		dbError(w, err)
		return
	}
	w.WriteHeader(204)
}

func (a *API) media(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validID.MatchString(id) {
		dbError(w, storage.ErrNotFound)
		return
	}
	data, mime, err := a.db.ReadMedia(r.Context(), id)
	if err != nil {
		dbError(w, err)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	http.ServeContent(w, r, id, time.Time{}, bytes.NewReader(data))
}

// LoadSeeds accepts trusted local assets and validates them in the same
// way as uploads. It never downloads media or creates usable account secrets.
func LoadSeeds(db *storage.Local, dir string) error {
	b, err := os.ReadFile(filepath.Join(dir, "posts.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var items []struct {
		User    string `json:"user"`
		Message string `json:"message"`
		File    string `json:"file"`
	}
	if err := json.Unmarshal(b, &items); err != nil {
		return fmt.Errorf("seed manifest: %w", err)
	}
	posts := make([]model.Post, len(items))
	media := make([][]byte, len(items))
	now := time.Now().UTC()
	for i, item := range items {
		user := strings.ToLower(item.User)
		if !validUsername.MatchString(user) || strings.HasPrefix(user, "guest-") ||
			!filepath.IsLocal(item.File) || filepath.Base(item.File) != item.File {
			return fmt.Errorf("invalid seed user or filename at item %d", i)
		}
		media[i], err = os.ReadFile(filepath.Join(dir, item.File))
		if err != nil {
			return err
		}
		post, err := makePost(user, item.Message, item.File, media[i])
		if err != nil {
			return fmt.Errorf("seed %s: %w", item.File, err)
		}
		post.CreatedAt = now.Add(-time.Duration(i+1) * time.Hour)
		posts[i] = post
	}
	return db.Seed(posts, media)
}
