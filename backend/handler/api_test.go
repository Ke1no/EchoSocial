package handler

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"socialai/model"
	"socialai/storage"
)

var testKey = bytes.Repeat([]byte{7}, 32)

func testRouter(t *testing.T, dir string) http.Handler {
	t.Helper()
	store, err := storage.OpenLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(store, testKey, "http://localhost:3000")
}

func check(t *testing.T, h http.Handler, r *http.Request, token string, status int) *httptest.ResponseRecorder {
	t.Helper()
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	out := httptest.NewRecorder()
	h.ServeHTTP(out, r)
	if out.Code != status {
		t.Fatalf("%s %s: got %d, want %d (%s)", r.Method, r.URL.Path, out.Code, status, out.Body)
	}
	return out
}

func credentialsRequest(path, password string) *http.Request {
	data, _ := json.Marshal(credentials{Username: "Alice", Password: password})
	r := httptest.NewRequest("POST", path, bytes.NewReader(data))
	r.Header.Set("Content-Type", "application/json")
	return r
}

func photo(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func upload(t *testing.T, caption, name string, data []byte) *http.Request {
	t.Helper()
	var b bytes.Buffer
	form := multipart.NewWriter(&b)
	if err := form.WriteField("message", caption); err != nil {
		t.Fatal(err)
	}
	f, err := form.CreateFormFile("media_file", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.Write(data); err != nil {
		t.Fatal(err)
	}
	if err = form.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", "/posts", &b)
	r.Header.Set("Content-Type", form.FormDataContentType())
	return r
}

func TestAccountPublishSearchAndOwnership(t *testing.T) {
	dir := t.TempDir()
	h := testRouter(t, dir)
	password := "test-password"
	check(t, h, credentialsRequest("/users", "bad"), "", 400)
	check(t, h, credentialsRequest("/users", password), "", 201)
	check(t, h, credentialsRequest("/users", password), "", 409)
	check(t, h, credentialsRequest("/auth/login", "wrong-value"), "", 401)
	token := check(t, h, credentialsRequest("/auth/login", password), "", 200).Body.String()
	if user := (&API{secret: testKey}).verify(token); user != "alice" {
		t.Fatalf("JWT username %q", user)
	}
	data := photo(t)
	check(t, h, upload(t, " ", "ok.png", data), token, 400)
	check(t, h, upload(t, "hello", "x.png", []byte("<script>not a PNG</script>")), token, 400)
	check(t, h, upload(t, "hello", "mismatch.gif", data), token, 400)
	res := check(t, h, upload(t, "React project", "sample.PNG", data), token, 201)
	var post model.Post
	if err := json.Unmarshal(res.Body.Bytes(), &post); err != nil || post.User != "alice" ||
		post.Type != "image" || post.Url != "/media/"+post.Id || !validID.MatchString(post.Id) {
		t.Fatalf("invalid published post: %s", res.Body)
	}

	// Reopen the data directory to prove that both the index and media survive.
	h = testRouter(t, dir)
	onDisk, err := os.ReadFile(filepath.Join(dir, "store.json"))
	if err != nil || bytes.Contains(onDisk, []byte(password)) || !bytes.Contains(onDisk, []byte("pbkdf2-sha256")) {
		t.Fatal("invalid credential storage")
	}
	check(t, h, credentialsRequest("/auth/login", password), "", 200)
	for query, want := range map[string]int{
		"": 1, "?keywords=rEact": 1, "?keywords=nothing": 0, "?user=alice&keywords=nothing": 1, "?user=bob": 0,
	} {
		read := check(t, h, httptest.NewRequest("GET", "/posts/search"+query, nil), token, 200)
		var found []model.Post
		if err := json.Unmarshal(read.Body.Bytes(), &found); err != nil || found == nil ||
			len(found) != want || (want > 0 && found[0].Id != post.Id) {
			t.Errorf("invalid search %s: %s", query, read.Body)
		}
	}
	featured := check(t, h, httptest.NewRequest("GET", "/posts/featured", nil), "", 200)
	if strings.TrimSpace(featured.Body.String()) != "[]" {
		t.Fatal("unpublished demo selection contains account posts")
	}
	request := httptest.NewRequest("GET", post.Url, nil)
	request.Header.Set("Range", "bytes=2-5")
	piece := check(t, h, request, "", 206)
	if !bytes.Equal(data[2:6], piece.Body.Bytes()) || piece.Header().Get("Content-Type") != "image/png" {
		t.Fatal("incorrect partial content")
	}

	guest := check(t, h, httptest.NewRequest("POST", "/auth/demo", nil), "", 200).Body.String()
	info := check(t, h, httptest.NewRequest("GET", "/auth/me", nil), guest, 200)
	if !strings.Contains(info.Body.String(), `"demo":true`) {
		t.Fatalf("missing demo marker: %s", info.Body)
	}
	del := func() *http.Request { return httptest.NewRequest("DELETE", "/posts/"+post.Id, nil) }
	check(t, h, del(), guest, 403)
	check(t, h, httptest.NewRequest("GET", post.Url, nil), "", 200)
	check(t, h, del(), token, 204)
	check(t, h, del(), token, 404)
	check(t, testRouter(t, dir), httptest.NewRequest("GET", post.Url, nil), "", 404)
}

func TestAuthAndCORS(t *testing.T) {
	h := testRouter(t, t.TempDir())
	api := &API{secret: testKey}
	expired := api.token("alice", time.Now().Add(-time.Minute))
	signed := api.token("alice", time.Now().Add(time.Minute))
	foreign := (&API{secret: []byte("different")}).token("alice", time.Now().Add(time.Hour))
	for _, bad := range []string{"", "invalid", expired, foreign, signed + "x", "junk." + signed} {
		check(t, h, httptest.NewRequest("GET", "/posts/search", nil), bad, 401)
		check(t, h, httptest.NewRequest("POST", "/posts", nil), bad, 401)
		check(t, h, httptest.NewRequest("DELETE", "/posts/x", nil), bad, 401)
		check(t, h, httptest.NewRequest("GET", "/auth/me", nil), bad, 401)
	}
	r := httptest.NewRequest("OPTIONS", "/posts", nil)
	r.Header.Set("Origin", "http://localhost:3000")
	w := check(t, h, r, "", 204)
	if w.Header().Get("Access-Control-Allow-Origin") != "http://localhost:3000" {
		t.Fatal("missing preflight CORS origin")
	}
	r.Header.Set("Origin", "https://untrusted.invalid")
	check(t, h, r, "", 403)
}

func TestLocalSeedIsolation(t *testing.T) {
	dir := t.TempDir()
	seed := t.TempDir()
	if err := os.WriteFile(filepath.Join(seed, "posts.json"), []byte(`[{"user":"alice","message":"Sunset","file":"pic.png"}]`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(seed, "pic.png"), photo(t), 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		db, err := storage.OpenLocal(dir)
		if err != nil {
			t.Fatal(err)
		}
		if err := LoadSeeds(db, seed); err != nil {
			t.Fatal(err)
		}
		if got := db.Featured(); len(got) != 1 || got[0].User != "alice" {
			t.Fatal("seed was lost or duplicated")
		}
	}
	h := testRouter(t, dir)
	check(t, h, credentialsRequest("/users", "reserved-name"), "", 409)
	check(t, h, credentialsRequest("/auth/login", "reserved-name"), "", 401)
}
