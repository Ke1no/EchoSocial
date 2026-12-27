package cloud

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"socialai/storage"
)

type googleAPI struct {
	client                            *http.Client
	metadataURL, storageURL, secretURL string
}

func newGoogleAPI() googleAPI {
	return googleAPI{
		client:      &http.Client{Timeout: 30 * time.Second, CheckRedirect: noRedirect},
		metadataURL: "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
		storageURL:  "https://storage.googleapis.com",
		secretURL:   "https://secretmanager.googleapis.com/v1/",
	}
}

func (g googleAPI) token(ctx context.Context) (string, error) {
	if token := os.Getenv("GOOGLE_OAUTH_ACCESS_TOKEN"); token != "" {
		return token, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", g.metadataURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Metadata-Flavor", "Google")
	resp, err := g.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("Google metadata server: %w", err)
	}
	defer resp.Body.Close()
	var payload struct {
		Token string `json:"access_token"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 16384)).Decode(&payload) != nil || payload.Token == "" {
		return "", errors.New("unable to obtain a Google access token")
	}
	return payload.Token, nil
}

func (g googleAPI) do(req *http.Request) (*http.Response, error) {
	token, err := g.token(req.Context())
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	return g.client.Do(req)
}

func (s *Store) object(ctx context.Context, method, id, contentType string, data []byte) ([]byte, error) {
	path := "/storage/v1/b/" + s.bucket + "/o"
	key := "media/" + id
	if method == "POST" {
		// Refuse overwrites. The object belongs to this upload only.
		path = "/upload" + path + "?uploadType=media&ifGenerationMatch=0&name=" + url.QueryEscape(key)
	} else {
		path += "/" + url.PathEscape(key)
		if method == "GET" {
			path += "?alt=media"
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, s.google.storageURL+path, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if method == "POST" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := s.google.do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 404 && method != "POST" {
		return nil, storage.ErrNotFound
	}
	if resp.StatusCode == 412 {
		return nil, storage.ErrConflict
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("Cloud Storage returned HTTP %d", resp.StatusCode)
	}
	if method != "GET" {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 16384))
		return nil, nil
	}
	const max = 20 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if len(body) > max {
		return nil, errors.New("Cloud Storage object too large")
	}
	return body, err
}

var resourceName = regexp.MustCompile("^projects/[a-zA-Z0-9-]+/secrets/[a-zA-Z0-9_-]+/versions/[a-zA-Z0-9_-]+$")

// LoadSecrets runs before the server starts. Secret Manager resource names can
// be kept in the deploy descriptor without embedding the secrets themselves.
func LoadSecrets() error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return newGoogleAPI().loadSecrets(ctx)
}

func (g googleAPI) loadSecrets(ctx context.Context) error {
	for _, name := range []string{"JWT_SECRET", "ELASTICSEARCH_API_KEY", "ELASTICSEARCH_PASSWORD"} {
		resource := os.Getenv(name + "_RESOURCE")
		if resource == "" {
			continue
		}
		value, err := g.access(ctx, resource)
		if err != nil {
			return fmt.Errorf("loading %s from Secret Manager: %w", name, err)
		}
		if err := os.Setenv(name, value); err != nil {
			return err
		}
	}
	return nil
}

func (g googleAPI) access(ctx context.Context, resource string) (string, error) {
	if !resourceName.MatchString(resource) {
		return "", errors.New("invalid secret version resource")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", g.secretURL+resource+":access", nil)
	if err != nil {
		return "", err
	}
	resp, err := g.do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var result struct{ Payload struct{ Data []byte } }
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("Secret Manager returned HTTP %d", resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 128<<10)).Decode(&result); err != nil {
		return "", errors.New("invalid secret response")
	}
	value := strings.TrimSpace(string(result.Payload.Data))
	if value == "" {
		return "", errors.New("secret is empty")
	}
	return value, nil
}
