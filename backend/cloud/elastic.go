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
	"strings"

	"socialai/model"
	"socialai/storage"
)

const (
	users = "/echosocial-users-v1"
	posts = "/echosocial-posts-v1"
)

type statusError int

func (s statusError) Error() string { return fmt.Sprintf("Elasticsearch returned HTTP %d", s) }

func (s *Store) elastic(ctx context.Context, method, path string, input, output any) error {
	var body bytes.Buffer
	if input != nil {
		if err := json.NewEncoder(&body).Encode(input); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, s.endpoint+path, &body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", s.auth)
	if input != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := s.es.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusNotFound:
		return storage.ErrNotFound
	case http.StatusConflict:
		return storage.ErrConflict
	}
	if resp.StatusCode/100 != 2 {
		return statusError(resp.StatusCode)
	}
	reader := io.LimitReader(resp.Body, 4<<20)
	if output != nil {
		return json.NewDecoder(reader).Decode(output)
	}
	_, err = io.Copy(io.Discard, reader)
	return err
}

// Explicit mappings keep account hashes out of the inverted index, usernames
// exact, timestamps sortable and caption fragments searchable.
func (s *Store) ensureIndices(ctx context.Context) error {
	for index, properties := range map[string]json.RawMessage{
		users: json.RawMessage(`{
			"username":{"type":"keyword"},
			"hash":{"type":"keyword","index":false,"doc_values":false}
		}`),
		posts: json.RawMessage(`{
			"id":{"type":"keyword"},"user":{"type":"keyword"},
			"message":{"type":"wildcard"},"createdAt":{"type":"date_nanos"},
			"url":{"type":"keyword","index":false},"type":{"type":"keyword"},
			"contentType":{"type":"keyword"}
		}`),
	} {
		err := s.elastic(ctx, "HEAD", index, nil, nil)
		if errors.Is(err, storage.ErrNotFound) {
			payload := map[string]any{"mappings": map[string]any{"dynamic": "strict", "properties": properties}}
			err = s.elastic(ctx, "PUT", index, payload, nil)
			// Another instance may have won startup.
			if errors.Is(err, statusError(400)) && s.elastic(ctx, "HEAD", index, nil, nil) == nil {
				continue
			}
		}
		if err != nil {
			return fmt.Errorf("%s: %w", index, err)
		}
	}
	return nil
}

func (s *Store) CreateUser(ctx context.Context, u model.User) error {
	return s.elastic(ctx, "PUT", users+"/_create/"+url.PathEscape(u.Username), u, nil)
}

func (s *Store) GetUser(ctx context.Context, username string) (model.User, error) {
	var u model.User
	err := s.elastic(ctx, "GET", users+"/_source/"+url.PathEscape(username), nil, &u)
	return u, err
}

type document struct {
	Source model.Post `json:"_source"`
	Seq    int64      `json:"_seq_no"`
	Term   int64      `json:"_primary_term"`
}

func (s *Store) getPost(ctx context.Context, id string) (document, error) {
	if !postID.MatchString(id) {
		return document{}, storage.ErrNotFound
	}
	var doc document
	err := s.elastic(ctx, "GET", posts+"/_doc/"+id, nil, &doc)
	return doc, err
}

func (s *Store) Search(ctx context.Context, user, keywords string) ([]model.Post, error) {
	type obj = map[string]any
	query := obj{"match_all": obj{}}
	switch {
	case user != "":
		query = obj{"term": obj{"user": strings.ToLower(user)}}
	case keywords != "":
		escaped := strings.NewReplacer("\\", "\\\\", "?", "\\?", "*", "\\*").Replace(keywords)
		query = obj{"wildcard": obj{"message": obj{"value": "*" + escaped + "*", "case_insensitive": true}}}
	}
	payload := obj{
		"query": query, "size": 100, "track_total_hits": false,
		"sort": []obj{{"createdAt": "desc"}, {"id": "asc"}},
	}
	var response struct {
		TimedOut bool `json:"timed_out"`
		Hits     struct{ Hits []document }
	}
	if err := s.elastic(ctx, "POST", posts+"/_search?allow_partial_search_results=false", payload, &response); err != nil {
		return nil, err
	}
	if response.TimedOut {
		return nil, errors.New("Elasticsearch query timed out")
	}
	result := make([]model.Post, 0, len(response.Hits.Hits))
	for _, hit := range response.Hits.Hits {
		result = append(result, hit.Source)
	}
	return result, nil
}
