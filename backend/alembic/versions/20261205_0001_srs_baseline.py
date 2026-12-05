"""SRS v1.0 Baseline Schema

Revision ID: 20261205_0001
Revises:
Create Date: 2026-12-05 14:00:00.000000
"""
from alembic import op
from app.core.database import Base
import app.models  # noqa: F401

revision = "20261205_0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind, checkfirst=True)
