package storage

import (
	"context"
	"errors"

	"socialai/model"
)

var (
	ErrConflict  = errors.New("username already taken")
	ErrNotFound  = errors.New("record not found")
	ErrForbidden = errors.New("post belongs to another user")
)

// Store couples each mutation with its ownership or uniqueness check.
// Media remains private to the storage implementation, including in GCS.
type Store interface {
	CreateUser(context.Context, model.User) error
	GetUser(ctx context.Context, username string) (model.User, error)
	SavePost(context.Context, model.Post, []byte) error
	Search(ctx context.Context, user, keywords string) ([]model.Post, error)
	DeletePost(ctx context.Context, id, username string) error
	ReadMedia(ctx context.Context, id string) ([]byte, string, error)
}
