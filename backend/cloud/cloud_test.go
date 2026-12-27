package cloud

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"socialai/model"
	"socialai/storage"
)

const id = "0123456789abcdef0123456789abcdef"
const source = `{"_source":{"id":"` + id + `","user":"lee","contentType":"image/png"},"_seq_no":3,"_primary_term":2}`
const media = "/storage/v1/b/test-bucket/o/media%2F" + id

type exchange struct {
	method, path string
	status       int
	response     string
	check        func(*http.Request)
}

// Both upstream services are replaced with loopback servers. Assert the order
// of calls so forbidden deletes and orphaned reads cannot reach Cloud Storage.
func stub(t *testing.T, steps ...exchange) *Store {
	t.Helper()
	t.Setenv("GOOGLE_OAUTH_ACCESS_TOKEN", "short-token")
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(calls.Add(1)) - 1
		if i >= len(steps) {
			t.Errorf("unexpected %s %s", r.Method, r.URL)
			w.WriteHeader(500)
			return
		}
		expected := steps[i]
		path := r.URL.EscapedPath()
		if r.Method != expected.method || path != expected.path {
			t.Errorf("%d: got %s %s, want %s %s", i, r.Method, path, expected.method, expected.path)
		}
		auth := "Bearer short-token"
		if strings.HasPrefix(path, "/echosocial-") {
			auth = "ApiKey test"
		} else if path == "/metadata" {
			auth = ""
		}
		if r.Header.Get("Authorization") != auth {
			t.Errorf("%d: wrong auth", i)
		}
		if expected.check != nil {
			expected.check(r)
		}
		w.WriteHeader(expected.status)
		_, _ = io.WriteString(w, expected.response)
	}))
	t.Cleanup(func() {
		server.Close()
		if int(calls.Load()) != len(steps) {
			t.Errorf("made %d of %d expected requests", calls.Load(), len(steps))
		}
	})
	return &Store{
		es: server.Client(), endpoint: server.URL, auth: "ApiKey test", bucket: "test-bucket",
		google: googleAPI{
			client: server.Client(), metadataURL: server.URL + "/metadata",
			storageURL: server.URL, secretURL: server.URL + "/v1/",
		},
	}
}

func TestCreateAndGetUser(t *testing.T) {
	s := stub(t,
		exchange{"PUT", users + "/_create/lee", 201, "", nil},
		exchange{"PUT", users + "/_create/lee", 409, "", nil},
		exchange{"GET", users + "/_source/lee", 200, `{"username":"lee","hash":"one"}`, nil},
		exchange{"GET", users + "/_source/other", 404, "", nil},
	)
	user := model.User{Username: "lee", Hash: "one"}
	if err := s.CreateUser(t.Context(), user); err != nil {
		t.Fatal(err)
	}
	if !errors.Is(s.CreateUser(t.Context(), user), storage.ErrConflict) {
		t.Fatal("duplicate registration accepted")
	}
	if got, err := s.GetUser(t.Context(), "lee"); got != user || err != nil {
		t.Fatalf("get user: %+v %v", got, err)
	}
	if _, err := s.GetUser(t.Context(), "other"); !errors.Is(err, storage.ErrNotFound) {
		t.Fatal("expected missing user")
	}
}

func TestMediaLifecycle(t *testing.T) {
	doc := posts + "/_doc/" + id
	s := stub(t,
		exchange{"POST", "/upload/storage/v1/b/test-bucket/o", 200, "", func(r *http.Request) {
			q := r.URL.Query()
			data, _ := io.ReadAll(r.Body)
			if q.Get("ifGenerationMatch") != "0" || q.Get("name") != "media/"+id ||
				q.Get("uploadType") != "media" || r.Header.Get("Content-Type") != "image/png" || string(data) != "bytes" {
				t.Error("incorrect GCS upload")
			}
		}},
		exchange{"PUT", posts + "/_create/" + id, 201, "", nil},
		exchange{"GET", doc, 200, source, nil},
		exchange{"GET", media, 200, "bytes", func(r *http.Request) {
			if r.URL.Query().Get("alt") != "media" {
				t.Error("expected media download")
			}
		}},
		exchange{"GET", doc, 200, source, nil},
		exchange{"GET", doc, 200, source, nil},
		exchange{"DELETE", doc, 200, "", func(r *http.Request) {
			q := r.URL.Query()
			if q.Get("if_seq_no") != "3" || q.Get("if_primary_term") != "2" || q.Get("refresh") != "wait_for" {
				t.Error("missing conditional delete")
			}
		}},
		exchange{"DELETE", media, 204, "", nil},
		exchange{"GET", doc, 404, "", nil},
	)
	post := model.Post{Id: id, User: "lee", ContentType: "image/png"}
	if err := s.SavePost(t.Context(), post, []byte("bytes")); err != nil {
		t.Fatal(err)
	}
	if b, typ, err := s.ReadMedia(t.Context(), id); err != nil || string(b) != "bytes" || typ != post.ContentType {
		t.Fatalf("read %s %s: %v", b, typ, err)
	}
	if err := s.DeletePost(t.Context(), id, "other"); !errors.Is(err, storage.ErrForbidden) {
		t.Fatal("expected forbidden")
	}
	if err := s.DeletePost(t.Context(), id, "lee"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ReadMedia(t.Context(), id); !errors.Is(err, storage.ErrNotFound) {
		t.Fatal("expected deleted post")
	}
}

func TestSaveRollback(t *testing.T) {
	s := stub(t,
		exchange{"POST", "/upload/storage/v1/b/test-bucket/o", 200, "", nil},
		exchange{"PUT", posts + "/_create/" + id, 400, "", nil},
		exchange{"DELETE", media, 204, "", nil},
		exchange{"POST", "/upload/storage/v1/b/test-bucket/o", 412, "", nil},
	)
	post := model.Post{Id: id, ContentType: "image/png"}
	if err := s.SavePost(t.Context(), post, []byte("a")); !errors.Is(err, statusError(400)) {
		t.Fatal("expected indexing error")
	}
	if err := s.SavePost(t.Context(), post, []byte("a")); !errors.Is(err, storage.ErrConflict) {
		t.Fatal("expected GCS conflict")
	}
}

func TestLiteralSearch(t *testing.T) {
	s := stub(t, exchange{"POST", posts + "/_search", 200, fmt.Sprintf(`{"hits":{"hits":[%s]}}`, source), func(r *http.Request) {
		var body struct {
			Query struct{ Wildcard struct{ Message struct{ Value string } } }
			Size  int
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Size != 100 || body.Query.Wildcard.Message.Value != `*c\*\?*` {
			t.Errorf("unexpected search body %+v %v", body, err)
		}
	}})
	if records, err := s.Search(t.Context(), "", "c*?"); err != nil || len(records) != 1 || records[0].Id != id {
		t.Fatalf("search %+v %v", records, err)
	}
}

func TestRuntimeSecret(t *testing.T) {
	resource := "projects/project/secrets/key/versions/1"
	s := stub(t,
		exchange{"GET", "/metadata", 200, `{"access_token":"short-token"}`, func(r *http.Request) {
			if r.Header.Get("Metadata-Flavor") != "Google" {
				t.Error("missing metadata header")
			}
		}},
		exchange{"GET", "/v1/" + resource + ":access", 200, `{"payload":{"data":"a2V5"}}`, nil},
	)
	t.Setenv("GOOGLE_OAUTH_ACCESS_TOKEN", "")
	if _, err := s.google.access(t.Context(), "../invalid"); err == nil {
		t.Fatal("invalid resource accepted")
	}
	if got, err := s.google.access(t.Context(), resource); err != nil || got != "key" {
		t.Errorf("failed secret access: %v", err)
	}
}

func TestRequireSecureEndpoint(t *testing.T) {
	t.Setenv("ELASTICSEARCH_URL", "http://example.invalid")
	if _, err := New(); err == nil || !strings.Contains(err.Error(), "HTTPS") {
		t.Fatal("plaintext remote endpoint accepted")
	}
}

func TestInitializeMappings(t *testing.T) {
	var created atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "ApiKey test" || (r.URL.Path != users && r.URL.Path != posts) {
			t.Error("unexpected startup request")
		}
		if r.Method == "HEAD" {
			w.WriteHeader(404)
			return
		}
		var body struct {
			Mappings struct {
				Dynamic    string
				Properties map[string]json.RawMessage
			}
		}
		if r.Method != "PUT" || json.NewDecoder(r.Body).Decode(&body) != nil || body.Mappings.Dynamic != "strict" {
			t.Error("bad index mapping")
		}
		key := "hash"
		if r.URL.Path == posts {
			key = "createdAt"
		}
		if _, ok := body.Mappings.Properties[key]; !ok {
			t.Errorf("missing %s mapping", key)
		}
		created.Add(1)
		w.WriteHeader(200)
	}))
	defer server.Close()
	t.Setenv("ELASTICSEARCH_URL", server.URL)
	t.Setenv("ELASTICSEARCH_API_KEY", "test")
	t.Setenv("ELASTICSEARCH_CA_FILE", "")
	t.Setenv("GCS_BUCKET", "test-bucket")
	if _, err := New(); err != nil || created.Load() != 2 {
		t.Errorf("expected both mappings: %v", err)
	}
}
