package storage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"socialai/model"
)

// Local is a single-process store for development. Every change is serialized
// and published in memory only after the complete new snapshot is on disk.
type Local struct {
	mu   sync.RWMutex
	dir  string
	data snapshot
}

type snapshot struct {
	Users map[string]model.User `json:"users"`
	Posts []model.Post          `json:"posts"`
	Seeds []string              `json:"seeds"`
}

func OpenLocal(dir string) (*Local, error) {
	if err := os.MkdirAll(filepath.Join(dir, "media"), 0700); err != nil {
		return nil, err
	}
	s := &Local{dir: dir, data: snapshot{Users: make(map[string]model.User)}}
	b, err := os.ReadFile(s.indexPath())
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, &s.data); err != nil {
		return nil, fmt.Errorf("read local store: %w", err)
	}
	if s.data.Users == nil {
		return nil, errors.New("missing user index")
	}
	return s, nil
}

func (s *Local) indexPath() string { return filepath.Join(s.dir, "store.json") }
func (s *Local) mediaPath(id string) string { return filepath.Join(s.dir, "media", id) }

func writeAtomic(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (s *Local) commit(next snapshot) error {
	b, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if err := writeAtomic(s.indexPath(), b); err != nil {
		return err
	}
	s.data = next
	return nil
}

func (s *Local) CreateUser(_ context.Context, user model.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.data.Users[user.Username]; exists {
		return ErrConflict
	}
	s.data.Users[user.Username] = user
	if err := s.commit(s.data); err != nil {
		delete(s.data.Users, user.Username)
		return err
	}
	return nil
}

func (s *Local) GetUser(_ context.Context, name string) (model.User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	user, ok := s.data.Users[name]
	if !ok {
		return model.User{}, ErrNotFound
	}
	return user, nil
}

func (s *Local) SavePost(_ context.Context, post model.Post, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := writeAtomic(s.mediaPath(post.Id), data); err != nil {
		return err
	}
	next := s.data
	next.Posts = append([]model.Post{post}, next.Posts...)
	if err := s.commit(next); err != nil {
		os.Remove(s.mediaPath(post.Id))
		return err
	}
	return nil
}

func (s *Local) Search(_ context.Context, user, keywords string) ([]model.Post, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	keywords = strings.ToLower(keywords)
	found := make([]model.Post, 0)
	for _, p := range s.data.Posts {
		if user != "" && p.User != user {
			continue
		}
		if user == "" && keywords != "" && !strings.Contains(strings.ToLower(p.Message), keywords) {
			continue
		}
		found = append(found, p)
		if len(found) == 100 {
			break
		}
	}
	return found, nil
}

func (s *Local) DeletePost(_ context.Context, id, username string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, p := range s.data.Posts {
		if p.Id != id {
			continue
		}
		if p.User != username {
			return ErrForbidden
		}
		next := s.data
		next.Posts = append(s.data.Posts[:i:i], s.data.Posts[i+1:]...)
		if err := s.commit(next); err != nil {
			return err
		}
		// A stale file is inaccessible because reads require a matching post.
		if err := os.Remove(s.mediaPath(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("media cleanup for post %s failed: %v", id, err)
		}
		return nil
	}
	return ErrNotFound
}

func (s *Local) ReadMedia(_ context.Context, id string) ([]byte, string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, p := range s.data.Posts {
		if p.Id == id {
			b, err := os.ReadFile(s.mediaPath(id))
			return b, p.ContentType, err
		}
	}
	return nil, "", ErrNotFound
}

// Seed runs once on an empty database. A seed account has no password hash
// and cannot sign in. It reserves that username against future signups.
func (s *Local) Seed(posts []model.Post, media [][]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.data.Users) > 0 || len(s.data.Posts) > 0 {
		return nil
	}
	next := snapshot{Users: make(map[string]model.User), Posts: posts}
	for i, post := range posts {
		next.Users[post.User] = model.User{Username: post.User}
		next.Seeds = append(next.Seeds, post.Id)
		if err := writeAtomic(s.mediaPath(post.Id), media[i]); err != nil {
			return err
		}
	}
	return s.commit(next)
}

func (s *Local) Featured() []model.Post {
	s.mu.RLock()
	defer s.mu.RUnlock()
	posts := make([]model.Post, 0, len(s.data.Seeds))
	for _, p := range s.data.Posts {
		if slices.Contains(s.data.Seeds, p.Id) {
			posts = append(posts, p)
		}
	}
	return posts
}
