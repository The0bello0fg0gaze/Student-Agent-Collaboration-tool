"""Phase 2 compression helpers: partial index, unique digest per room, RLS-safe scheduler scan.

Revision ID: 0002_phase2_compression_helpers
Revises: 0001_initial_schema_and_rls
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_phase2_compression_helpers"
down_revision: str | None = "0001_initial_schema_and_rls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Fast lookup for uncompressed event counts and oldest-batch compression fetches.
    op.create_index(
        "ix_events_room_uncompressed",
        "events",
        ["room_id", "created_at"],
        postgresql_where=sa.text("compressed = false"),
    )

    # Ensure at most one digest row per room so INSERT ... ON CONFLICT (room_id) DO UPDATE works.
    op.execute(
        """
        DELETE FROM digests d
        USING (
            SELECT
                id,
                ROW_NUMBER() OVER (PARTITION BY room_id ORDER BY updated_at DESC, id DESC) AS rn
            FROM digests
        ) ranked
        WHERE d.id = ranked.id AND ranked.rn > 1
        """
    )
    op.create_unique_constraint("uq_digests_room_id", "digests", ["room_id"])

    # SECURITY DEFINER helper so the periodic scheduler runs as `board_app` without bypassing RLS.
    op.execute(
        """
        CREATE OR REPLACE FUNCTION list_rooms_with_uncompressed_events(
            p_min_events integer DEFAULT 1
        )
        RETURNS TABLE (
            room_id uuid,
            plan_tier varchar,
            uncompressed_count bigint,
            oldest_event_at timestamptz,
            last_compressed_at timestamptz
        )
        LANGUAGE sql
        SECURITY DEFINER
        STABLE
        SET search_path = public, pg_temp
        AS $$
            SELECT
                r.id AS room_id,
                r.plan_tier,
                COUNT(e.id) AS uncompressed_count,
                MIN(e.created_at) AS oldest_event_at,
                MAX(d.updated_at) AS last_compressed_at
            FROM rooms r
            JOIN events e ON e.room_id = r.id AND e.compressed = false
            LEFT JOIN digests d ON d.room_id = r.id
            GROUP BY r.id, r.plan_tier
            HAVING COUNT(e.id) >= p_min_events
            ORDER BY
                CASE r.plan_tier
                    WHEN 'team' THEN 1
                    WHEN 'pro' THEN 2
                    ELSE 3
                END,
                MIN(e.created_at) ASC
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION list_rooms_with_uncompressed_events(integer) FROM PUBLIC")

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'board_app') THEN
                GRANT EXECUTE ON FUNCTION list_rooms_with_uncompressed_events(integer) TO board_app;
            END IF;
        END
        $$
        """
    )


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS list_rooms_with_uncompressed_events(integer)")
    op.drop_constraint("uq_digests_room_id", "digests", type_="unique")
    op.drop_index("ix_events_room_uncompressed", table_name="events")
