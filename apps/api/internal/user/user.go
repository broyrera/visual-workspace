package user

import "github.com/jackc/pgx/v5/pgtype"

type User struct {
	ID          pgtype.UUID `json:"id"`
	Email       string      `json:"email"`
	DisplayName string      `json:"displayName"`
}
