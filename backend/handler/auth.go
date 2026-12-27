package handler

import (
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"socialai/model"
	"socialai/storage"
)

var validUsername = regexp.MustCompile("^[a-z0-9_.-]{3,32}$")
var b64 = base64.RawURLEncoding.Strict()

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func passwordHash(password, salt string) string {
	// The hash format carries the KDF parameters to allow future migrations.
	key, err := pbkdf2.Key(sha256.New, password, []byte(salt), 600000, 32)
	if err != nil {
		panic(err) // PBKDF2 with fixed, valid parameters cannot fail.
	}
	return "pbkdf2-sha256$600000$" + salt + "$" + b64.EncodeToString(key)
}

func matches(password, stored string) bool {
	parts := strings.Split(stored, "$")
	salt := "00000000000000000000000000000000"
	if len(parts) == 4 {
		salt = parts[2]
	}
	// Perform the same work when a user does not exist or is a seed author.
	return hmac.Equal([]byte(stored), []byte(passwordHash(password, salt)))
}

type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func readAccount(w http.ResponseWriter, r *http.Request) (credentials, bool) {
	var input credentials
	if typ, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); typ != "application/json" {
		fail(w, 415, "Send credentials as JSON.")
		return input, false
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if d.Decode(&input) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "Invalid credentials.")
		return input, false
	}
	input.Username = strings.ToLower(strings.TrimSpace(input.Username))
	if !validUsername.MatchString(input.Username) || strings.HasPrefix(input.Username, "guest-") {
		fail(w, 400, "Use 3–32 letters, numbers, underscores, dots or hyphens. The guest- prefix is reserved.")
		return input, false
	}
	n := utf8.RuneCountInString(input.Password)
	if n < 8 || n > 128 || strings.TrimSpace(input.Password) == "" {
		fail(w, 400, "Use a password with 8–128 characters.")
		return input, false
	}
	return input, true
}

func (a *API) signup(w http.ResponseWriter, r *http.Request) {
	in, ok := readAccount(w, r)
	if !ok {
		return
	}
	user := model.User{Username: in.Username, Hash: passwordHash(in.Password, randomHex(16))}
	if err := a.db.CreateUser(r.Context(), user); err != nil {
		dbError(w, err)
		return
	}
	jsonResponse(w, 201, map[string]string{"username": user.Username})
}

func (a *API) login(w http.ResponseWriter, r *http.Request) {
	in, ok := readAccount(w, r)
	if !ok {
		return
	}
	user, err := a.db.GetUser(r.Context(), in.Username)
	if err != nil && !errors.Is(err, storage.ErrNotFound) {
		dbError(w, err)
		return
	}
	if !matches(in.Password, user.Hash) || err != nil {
		fail(w, 401, "Incorrect username or password.")
		return
	}
	a.writeToken(w, user.Username, 24*time.Hour)
}

func (a *API) demo(w http.ResponseWriter, r *http.Request) {
	a.writeToken(w, "guest-"+randomHex(8), 2*time.Hour)
}

type claims struct {
	Username string `json:"username"`
	Expiry   int64  `json:"exp"`
	Issuer   string `json:"iss"`
}

var header = b64.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))

func (a *API) sign(input string) []byte {
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte(input))
	return mac.Sum(nil)
}

func (a *API) token(username string, expiry time.Time) string {
	payload, _ := json.Marshal(claims{username, expiry.Unix(), "echosocial"})
	input := header + "." + b64.EncodeToString(payload)
	return input + "." + b64.EncodeToString(a.sign(input))
}

func (a *API) writeToken(w http.ResponseWriter, username string, ttl time.Duration) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	io.WriteString(w, a.token(username, time.Now().Add(ttl)))
}

func (a *API) verify(token string) string {
	if len(token) > 1024 {
		return ""
	}
	parts := strings.Split(token, ".")
	// Require the exact header issued above. Never select an algorithm from input.
	if len(parts) != 3 || parts[0] != header {
		return ""
	}
	sig, err := b64.DecodeString(parts[2])
	if err != nil || !hmac.Equal(sig, a.sign(parts[0]+"."+parts[1])) {
		return ""
	}
	b, err := b64.DecodeString(parts[1])
	var c claims
	if err != nil || json.Unmarshal(b, &c) != nil || c.Expiry <= time.Now().Unix() ||
		c.Issuer != "echosocial" || !validUsername.MatchString(c.Username) {
		return ""
	}
	return c.Username
}

func (a *API) protected(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, bearer := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if bearer {
			if user := a.verify(token); user != "" {
				next(w, r, user)
				return
			}
		}
		w.Header().Set("WWW-Authenticate", "Bearer")
		fail(w, 401, "Sign in again.")
	}
}
