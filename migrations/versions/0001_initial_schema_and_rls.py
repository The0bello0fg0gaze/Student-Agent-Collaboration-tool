"""Initial multi-tenant schema with PostgreSQL Row-Level Security.

Revision ID: 0001_initial_schema_and_rls
Revises: None
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial_schema_and_rls"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROOM_SCOPED_TABLES = ("api_tokens", "tasks", "leases", "events", "digests")


def upgrade() -> None:
    op.create_table(
        "rooms",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("plan_tier", sa.String(length=20), nullable=False),
        sa.Column("max_seats", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("plan_tier IN ('starter', 'pro', 'team')", name="ck_rooms_plan_tier"),
        sa.CheckConstraint("max_seats > 0", name="ck_rooms_max_seats_positive"),
    )

    op.create_table(
        "api_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "room_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("member_name", sa.String(length=120), nullable=False),
        sa.Column("role", sa.String(length=20), nullable=False, server_default="member"),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("role IN ('owner', 'member')", name="ck_api_tokens_role"),
    )
    op.create_index("ix_api_tokens_room_id", "api_tokens", ["room_id"])
    op.create_index("ix_api_tokens_room_revoked", "api_tokens", ["room_id", "revoked_at"])

    op.create_table(
        "tasks",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "room_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="todo"),
        sa.Column("assignee", sa.String(length=120), nullable=True),
        sa.Column("repo", sa.String(length=200), nullable=True),
        sa.Column("branch", sa.String(length=200), nullable=True),
        sa.Column(
            "contracts",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("summary", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('todo', 'claimed', 'in_review', 'blocked', 'done')",
            name="ck_tasks_status",
        ),
    )
    op.create_index("ix_tasks_room_id", "tasks", ["room_id"])
    op.create_index("ix_tasks_room_status", "tasks", ["room_id", "status"])
    op.create_index("ix_tasks_room_repo", "tasks", ["room_id", "repo"])

    op.create_table(
        "leases",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "room_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "task_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tasks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("owner", sa.String(length=120), nullable=False),
        sa.Column(
            "paths",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "contracts",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "mode",
            sa.String(length=30),
            nullable=False,
            server_default="exclusive_intent",
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "last_heartbeat",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("override_reason", sa.Text(), nullable=True),
        sa.CheckConstraint("mode IN ('exclusive_intent', 'shared_read')", name="ck_leases_mode"),
    )
    op.create_index("ix_leases_room_id", "leases", ["room_id"])
    op.create_index("ix_leases_task_id", "leases", ["task_id"])
    op.create_index("ix_leases_room_expires", "leases", ["room_id", "expires_at"])
    op.create_index("ix_leases_room_task", "leases", ["room_id", "task_id"])

    op.create_table(
        "events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "room_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "task_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tasks.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("actor", sa.String(length=120), nullable=False),
        sa.Column("event_type", sa.String(length=20), nullable=False),
        sa.Column(
            "payload",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("compressed", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "event_type IN ('claim', 'activity', 'blocker', 'handoff', 'release')",
            name="ck_events_event_type",
        ),
    )
    op.create_index("ix_events_room_id", "events", ["room_id"])
    op.create_index("ix_events_task_id", "events", ["task_id"])
    op.create_index("ix_events_room_created", "events", ["room_id", "created_at"])
    op.create_index("ix_events_room_task_type", "events", ["room_id", "task_id", "event_type"])

    op.create_table(
        "digests",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "room_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("rooms.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("token_estimate", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_index("ix_digests_room_id", "digests", ["room_id"])
    op.create_index("ix_digests_room_updated", "digests", ["room_id", "updated_at"])

    # Enable Row-Level Security keyed on transaction-local `app.current_room_id`.
    op.execute("ALTER TABLE rooms ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE rooms FORCE ROW LEVEL SECURITY")
    op.execute(
        """
        CREATE POLICY rooms_tenant_isolation ON rooms
        USING (id = NULLIF(current_setting('app.current_room_id', true), '')::uuid)
        WITH CHECK (id = NULLIF(current_setting('app.current_room_id', true), '')::uuid)
        """
    )

    for table in _ROOM_SCOPED_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY {table}_tenant_isolation ON {table}
            USING (room_id = NULLIF(current_setting('app.current_room_id', true), '')::uuid)
            WITH CHECK (room_id = NULLIF(current_setting('app.current_room_id', true), '')::uuid)
            """
        )

    # SECURITY DEFINER helper for pre-auth token lookup before `app.current_room_id` is known.
    op.execute(
        """
        CREATE OR REPLACE FUNCTION resolve_api_token(p_token_hash text)
        RETURNS TABLE (
            token_id uuid,
            room_id uuid,
            member_name varchar,
            role varchar,
            revoked_at timestamptz,
            max_seats integer,
            plan_tier varchar
        )
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public, pg_temp
        AS $$
            SELECT
                t.id AS token_id,
                t.room_id,
                t.member_name,
                t.role,
                t.revoked_at,
                r.max_seats,
                r.plan_tier
            FROM api_tokens t
            JOIN rooms r ON r.id = t.room_id
            WHERE t.token_hash = p_token_hash
            LIMIT 1
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION resolve_api_token(text) FROM PUBLIC")

    # Grant least-privilege DML + function execute to `board_app` when role exists.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'board_app') THEN
                GRANT USAGE ON SCHEMA public TO board_app;
                GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO board_app;
                GRANT EXECUTE ON FUNCTION resolve_api_token(text) TO board_app;
            END IF;
        END
        $$
        """
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS resolve_api_token(text)")
    for table in _ROOM_SCOPED_TABLES:
        op.execute(f"DROP POLICY IF EXISTS {table}_tenant_isolation ON {table}")
    op.execute("DROP POLICY IF EXISTS rooms_tenant_isolation ON rooms")

    op.drop_table("digests")
    op.drop_table("events")
    op.drop_table("leases")
    op.drop_table("tasks")
    op.drop_table("api_tokens")
    op.drop_table("rooms")
