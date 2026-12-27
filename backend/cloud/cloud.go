// Package cloud implements the Elasticsearch + private Cloud Storage backend.
package cloud

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"socialai/model"
	"socialai/storage"
)

type Store struct {
	es             *http.Client
	endpoint, auth string
	google         googleAPI
	bucket         string
}

var _ storage.Store = (*Store)(nil)

// Do not forward credentials to redirects, even within the same host.
func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

var bucketName = regexp.MustCompile("^[a-z0-9][a-z0-9_.-]{1,220}[a-z0-9]$")
var postID = regexp.MustCompile("^[a-f0-9]{32}$")

func New() (*Store, error) {
	u, err := url.Parse(strings.TrimRight(os.Getenv("ELASTICSEARCH_URL"), "/"))
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("set ELASTICSEARCH_URL without credentials, query or fragment")
	}
	if u.Scheme != "https" && !(u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback()) {
		return nil, errors.New("Elasticsearch requires HTTPS except on loopback IPs")
	}
	bucket := os.Getenv("GCS_BUCKET")
	if !bucketName.MatchString(bucket) {
		return nil, errors.New("set GCS_BUCKET to the bucket name without gs://")
	}
	key := os.Getenv("ELASTICSEARCH_API_KEY")
	user, password := os.Getenv("ELASTICSEARCH_USERNAME"), os.Getenv("ELASTICSEARCH_PASSWORD")
	var auth string
	switch {
	case key != "":
		auth = "ApiKey " + key
	case user != "" && password != "":
		req := &http.Request{Header: make(http.Header)}
		req.SetBasicAuth(user, password)
		auth = req.Header.Get("Authorization")
	default:
		return nil, errors.New("set ELASTICSEARCH_API_KEY or Elasticsearch username and password")
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if path := os.Getenv("ELASTICSEARCH_CA_FILE"); path != "" {
		cert, err := os.ReadFile(path)
		pool := x509.NewCertPool()
		if err != nil || !pool.AppendCertsFromPEM(cert) {
			return nil, errors.New("cannot load ELASTICSEARCH_CA_FILE")
		}
		transport.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	}
	s := &Store{
		endpoint: u.String(), auth: auth, bucket: bucket, google: newGoogleAPI(),
		es: &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: noRedirect},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := s.ensureIndices(ctx); err != nil {
		return nil, fmt.Errorf("initializing Elasticsearch: %w", err)
	}
	return s, nil
}

func (s *Store) SavePost(ctx context.Context, post model.Post, media []byte) error {
	if !postID.MatchString(post.Id) {
		return errors.New("invalid post ID")
	}
	if _, err := s.object(ctx, "POST", post.Id, post.ContentType, media); err != nil {
		if !errors.Is(err, storage.ErrConflict) {
			log.Printf("verify private object media/%s after failed upload", post.Id)
		}
		return err
	}
	err := s.elastic(ctx, "PUT", posts+"/_create/"+post.Id+"?refresh=wait_for", post, nil)
	if err != nil {
		// A lost response is ambiguous. Never delete a blob referenced by a
		// committed or conflicting record. Leave uncertain outcomes for review.
		var status statusError
		if errors.As(err, &status) && status >= 400 && status < 500 && status != 408 {
			s.removeObject(ctx, post.Id)
		} else {
			log.Printf("check index and media for post %s after uncertain create", post.Id)
		}
	}
	return err
}

func (s *Store) ReadMedia(ctx context.Context, id string) ([]byte, string, error) {
	// An orphaned or deleted object must never be accessible by guessing its ID.
	doc, err := s.getPost(ctx, id)
	if err != nil {
		return nil, "", err
	}
	data, err := s.object(ctx, "GET", id, "", nil)
	return data, doc.Source.ContentType, err
}

func (s *Store) DeletePost(ctx context.Context, id, username string) error {
	doc, err := s.getPost(ctx, id)
	if err != nil {
		return err
	}
	if doc.Source.User != username {
		return storage.ErrForbidden
	}
	// Delete exactly the version whose ownership was checked.
	path := fmt.Sprintf("%s/_doc/%s?refresh=wait_for&if_seq_no=%d&if_primary_term=%d", posts, id, doc.Seq, doc.Term)
	if err := s.elastic(ctx, "DELETE", path, nil, nil); err != nil {
		return err
	}
	s.removeObject(ctx, id)
	return nil
}

func (s *Store) removeObject(ctx context.Context, id string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if _, err := s.object(ctx, "DELETE", id, "", nil); err != nil && !errors.Is(err, storage.ErrNotFound) {
		log.Printf("private object media/%s needs cleanup: %v", id, err)
	}
}
