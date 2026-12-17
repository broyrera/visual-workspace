package workspace

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/mail"
	"strings"
	"time"

	"github.com/broyrera/visual-workspace/apps/api/internal/database"
	"github.com/broyrera/visual-workspace/apps/api/internal/database/queries"
	"github.com/broyrera/visual-workspace/apps/api/internal/user"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

var ErrInvitation = errors.New("this invitation has expired, been revoked, or already been used")
var ErrInvitationEmail = errors.New("sign in with the email address this invitation was issued to")
var ErrOwnerProtected = errors.New("the workspace owner cannot be removed or have their role changed")
var ErrPersonalSharing = errors.New("Personal workspaces are private")

type Member struct {
	ID          pgtype.UUID `json:"id"`
	DisplayName string      `json:"displayName"`
	Role        string      `json:"role"`
}

type Invitation struct {
	ID        pgtype.UUID        `json:"id"`
	Role      string             `json:"role"`
	Email     string             `json:"email,omitempty"`
	ExpiresAt pgtype.Timestamptz `json:"expiresAt"`
}

type Sharing struct {
	Workspace   Workspace    `json:"workspace"`
	Members     []Member     `json:"members"`
	Invitations []Invitation `json:"invitations"`
}

func (s Service) Sharing(ctx context.Context, id, actor pgtype.UUID) (Sharing, error) {
	q := queries.New(s.Pool)
	w, err := Check(ctx, q, id, actor)
	if err != nil {
		return Sharing{}, err
	}
	result := Sharing{Workspace: w, Members: []Member{}, Invitations: []Invitation{}}
	members, err := q.ListMembers(ctx, queries.ListMembersParams{WorkspaceID: id, UserID: actor})
	if err != nil {
		return Sharing{}, err
	}
	for _, m := range members {
		result.Members = append(result.Members, Member(m))
	}
	if w.Role == "owner" && !w.Personal {
		rows, err := q.ListInvitations(ctx, queries.ListInvitationsParams{WorkspaceID: id, UserID: actor})
		if err != nil {
			return Sharing{}, err
		}
		for _, row := range rows {
			result.Invitations = append(result.Invitations, Invitation(row))
		}
	}
	return result, nil
}

func validMemberRole(role string) bool { return role == "editor" || role == "viewer" }

func (s Service) Invite(ctx context.Context, id, actor pgtype.UUID, role, email string, hours int) (Invitation, string, error) {
	if hours == 0 {
		hours = 168
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email != "" {
		address, err := mail.ParseAddress(email)
		if err != nil || address.Address != email || len(email) > 254 {
			return Invitation{}, "", database.ErrInvalid
		}
	}
	if !validMemberRole(role) || hours < 1 || hours > 720 {
		return Invitation{}, "", database.ErrInvalid
	}
	token := base64.RawURLEncoding.EncodeToString(randBytes())
	hash := sha256.Sum256([]byte(token))
	var result Invitation
	err := s.administer(ctx, id, actor, func(q *queries.Queries, w Workspace) error {
		if w.Personal {
			return ErrPersonalSharing
		}
		row, err := q.CreateInvitation(ctx, queries.CreateInvitationParams{
			WorkspaceID: id, CreatedBy: actor, TokenHash: hash[:], Role: role, Email: email,
			ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(time.Duration(hours) * time.Hour), Valid: true},
		})
		result = Invitation(row)
		return err
	})
	if err != nil {
		return Invitation{}, "", err
	}
	return result, token, nil
}

func randBytes() []byte {
	data := make([]byte, 32)
	_, _ = rand.Read(data)
	return data
}

func (s Service) RevokeInvite(ctx context.Context, id, actor, invite pgtype.UUID) error {
	return s.administer(ctx, id, actor, func(q *queries.Queries, _ Workspace) error {
		n, err := q.RevokeInvitation(ctx, queries.RevokeInvitationParams{WorkspaceID: id, ID: invite})
		if err == nil && n == 0 {
			return database.ErrNotFound
		}
		return err
	})
}

func (s Service) Accept(ctx context.Context, actor user.User, token string) (result Workspace, err error) {
	if len(token) != 43 {
		return result, ErrInvitation
	}
	data, decodeErr := base64.RawURLEncoding.Strict().DecodeString(token)
	if decodeErr != nil || len(data) != 32 {
		return result, ErrInvitation
	}
	hash := sha256.Sum256([]byte(token))
	id, err := queries.New(s.Pool).FindInvitationWorkspace(ctx, hash[:])
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrInvitation
	}
	if err != nil {
		return result, err
	}
	var changed bool
	err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
		if _, err := q.LockWorkspaceForAdministration(ctx, id); err != nil {
			return database.NotFound(err)
		}
		invite, err := q.LockInvitation(ctx, hash[:])
		if err != nil {
			return err
		}
		if invite.AcceptedBy.Valid && invite.AcceptedBy == actor.ID {
			result, err = Check(ctx, q, id, actor.ID)
			return err
		}
		if invite.RevokedAt.Valid || invite.AcceptedBy.Valid || !invite.Valid {
			return ErrInvitation
		}
		if invite.Email != "" && invite.Email != actor.Email {
			return ErrInvitationEmail
		}
		count, err := q.AddWorkspaceMember(ctx, queries.AddWorkspaceMemberParams{WorkspaceID: id, UserID: actor.ID, Role: invite.Role})
		if err != nil {
			return err
		}
		if count > 0 {
			if err := q.AcceptInvitation(ctx, queries.AcceptInvitationParams{ID: invite.ID, AcceptedBy: actor.ID}); err != nil {
				return err
			}
			changed = true
		}
		result, err = Check(ctx, q, id, actor.ID)
		return err
	})
	if err == nil && changed {
		s.notifyAccess(id)
	}
	return result, err
}

func (s Service) ChangeRole(ctx context.Context, id, actor, target pgtype.UUID, role string) error {
	if !validMemberRole(role) {
		return database.ErrInvalid
	}
	err := s.administer(ctx, id, actor, func(q *queries.Queries, _ Workspace) error {
		member, err := Check(ctx, q, id, target)
		if err != nil {
			return err
		}
		if member.Role == "owner" {
			return ErrOwnerProtected
		}
		_, err = q.UpdateMemberRole(ctx, queries.UpdateMemberRoleParams{WorkspaceID: id, UserID: target, Role: role})
		return err
	})
	if err == nil {
		s.notifyAccess(id)
	}
	return err
}

func (s Service) Remove(ctx context.Context, id, actor, target pgtype.UUID) error {
	remove := func(q *queries.Queries, member Workspace) error {
		if member.Role == "owner" {
			return ErrOwnerProtected
		}
		if member.Personal {
			return ErrPersonalSharing
		}
		_, err := q.RemoveMember(ctx, queries.RemoveMemberParams{WorkspaceID: id, UserID: target})
		return err
	}
	var err error
	if actor == target {
		if _, err := s.Read(ctx, id, actor); err != nil {
			return err
		}
		err = database.Transaction(ctx, s.Pool, func(q *queries.Queries) error {
			if _, err := q.LockWorkspaceForAdministration(ctx, id); err != nil {
				return database.NotFound(err)
			}
			member, err := Check(ctx, q, id, actor)
			if err != nil {
				return err
			}
			return remove(q, member)
		})
	} else {
		err = s.administer(ctx, id, actor, func(q *queries.Queries, _ Workspace) error {
			member, err := Check(ctx, q, id, target)
			if err != nil {
				return err
			}
			return remove(q, member)
		})
	}
	if err == nil {
		s.notifyAccess(id)
	}
	return err
}
