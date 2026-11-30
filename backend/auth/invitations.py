"""Transaction locks for invitation issuance and admission."""

from hashlib import sha256

from sqlalchemy import text

from backend.database import db


def lock_invitation_recipient(email_key):
    """Serialize PostgreSQL invitation writes for one normalized recipient."""
    connection = db.session.connection()
    if connection.dialect.name == "postgresql":
        digest = sha256(f"cardfight:invitation:{email_key}".encode()).digest()
        lock_key = int.from_bytes(digest[:8], "big", signed=True)
        connection.execute(
            text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key}
        )


def lock_invitation_issuance(email_key):
    """Acquire a write lock before the CLI checks invitations and accounts."""
    connection = db.session.connection()
    if connection.dialect.name == "sqlite":
        # Admission already writes the bound browser session before resolving
        # an invitation. Issuance must acquire the SQLite writer lock explicitly.
        if not connection.connection.driver_connection.in_transaction:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
    else:
        lock_invitation_recipient(email_key)
