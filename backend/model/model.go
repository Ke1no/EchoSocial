package model

import "time"

// The hash includes the password algorithm, work factor and per-user salt.
// User records never cross the public API boundary.
type User struct {
	Username string `json:"username"`
	Hash     string `json:"hash"`
}

type Post struct {
	Id          string    `json:"id"`
	User        string    `json:"user"`
	Message     string    `json:"message"`
	Url         string    `json:"url"`
	Type        string    `json:"type"`
	ContentType string    `json:"contentType"`
	CreatedAt   time.Time `json:"createdAt"`
}
