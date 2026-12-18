package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/broyrera/visual-workspace/apps/api/internal/workspace"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const SessionLifetime = 7 * 24 * time.Hour
const passwordCost = 12

type Service struct {
	pool              *pgxpool.Pool
	dummyPasswordHash []byte
	SessionRevoked    func(pgtype.UUID)
}

func New(pool *pgxpool.Pool) (*Service, error) {
	dummy, err := bcrypt.GenerateFromPassword([]byte("unused-dummy-password"), passwordCost)
	return &Service{pool: pool, dummyPasswordHash: dummy}, err
}

func digest(token string) []byte {
	hash := sha256.Sum256([]byte(token))
	return hash[:]
}

func token() (string, []byte) {
	var data [32]byte
	_, _ = rand.Read(data[:])
	value := base64.RawURLEncoding.EncodeToString(data[:])
	return value, digest(value)
}

func session(ctx context.Context, q *queries.Queries, id pgtype.UUID, hash []byte) error {
	return q.CreateSession(ctx, queries.CreateSessionParams{
		UserID: id, TokenHash: hash, ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(SessionLifetime), Valid: true},
	})
}

func (s *Service) Register(ctx context.Context, email, name, password string) (user.User, string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	name = strings.TrimSpace(name)
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || len(email) > 254 || name == "" || utf8.RuneCountInString(name) > 120 ||
		strings.ContainsRune(name, 0) || utf8.RuneCountInString(password) < 12 || len(password) > 72 {
		return user.User{}, "", database.ErrInvalid
	}
	passwordHash, err := bcrypt.GenerateFromPassword([]byte(password), passwordCost)
	if err != nil {
		return user.User{}, "", err
	}
	result := user.User{Email: email, DisplayName: name}
	value, hash := token()
	err = database.Transaction(ctx, s.pool, func(q *queries.Queries) error {
		id, err := q.CreateUser(ctx, queries.CreateUserParams{Email: email, DisplayName: name, PasswordHash: string(passwordHash)})
		if err != nil {
			return err
		}
		result.ID = id
		if _, err := workspace.Create(ctx, q, id, "Personal", "", true); err != nil {
			return err
		}
		return session(ctx, q, id, hash)
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.ConstraintName == "users_email_key" {
		err = database.ErrConflict
	}
	return result, value, err
}

func (s *Service) Login(ctx context.Context, email, password string) (user.User, string, error) {
	if len(email) > 254 || len(password) > 72 || strings.ContainsRune(email, 0) {
		return user.User{}, "", database.ErrUnauthenticated
	}
	q := queries.New(s.pool)
	row, err := q.FindCredentials(ctx, strings.ToLower(strings.TrimSpace(email)))
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return user.User{}, "", err
	}
	hash := s.dummyPasswordHash
	if err == nil {
		hash = []byte(row.PasswordHash)
	}
	if bcrypt.CompareHashAndPassword(hash, []byte(password)) != nil || err != nil {
		return user.User{}, "", database.ErrUnauthenticated
	}
	value, tokenHash := token()
	if err := session(ctx, q, row.ID, tokenHash); err != nil {
		return user.User{}, "", err
	}
	current, err := s.Authenticate(ctx, value)
	return current, value, err
}

type Session struct {
	User user.User
	ID   pgtype.UUID
}

func (s *Service) Authenticate(ctx context.Context, value string) (user.User, error) {
	session, err := s.AuthenticateSession(ctx, value)
	return session.User, err
}

func (s *Service) AuthenticateSession(ctx context.Context, value string) (Session, error) {
	if len(value) != 43 {
		return Session{}, database.ErrUnauthenticated
	}
	row, err := queries.New(s.pool).Authenticate(ctx, digest(value))
	if errors.Is(err, pgx.ErrNoRows) {
		return Session{}, database.ErrUnauthenticated
	}
	return Session{User: user.User{ID: row.ID, Email: row.Email, DisplayName: row.DisplayName}, ID: row.SessionID}, err
}

func (s *Service) Revoke(ctx context.Context, value string) error {
	if len(value) != 43 {
		return nil
	}
	id, err := queries.New(s.pool).RevokeSession(ctx, digest(value))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err == nil && s.SessionRevoked != nil {
		s.SessionRevoked(id)
	}
	return err
}
