"""Exercise invitation races against the real PostgreSQL schema."""

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from urllib.parse import parse_qs, urlsplit

import pytest

from backend.app import create_app
from backend.auth_admin import create_invitation, revoke_invitation
from backend.auth_models import AuthAccount, AuthAuditEvent, AuthInvitation, ExternalIdentity, utcnow
from backend.database import db
from test_auth import (
    ValidatedProvider,
    auth_configuration,
    finish_login,
    session_state,
    start_login,
)
from test_postgres_transfer import disposable_postgres_engine


ORIGIN = "https://cardfight.example"


@pytest.fixture()
def postgres_invitation_app(disposable_postgres_engine):
    with disposable_postgres_engine() as engine:
        application = create_app(
            auth_configuration(
                SQLALCHEMY_DATABASE_URI=engine.url,
                AUTH_MODE="oidc",
                AUTH_PUBLIC_ORIGIN=ORIGIN,
            )
        )
        try:
            yield application
        finally:
            with application.app_context():
                db.engine.dispose()


def _prepare_login(browser, invite_url=None):
    if invite_url:
        joined = browser.get(invite_url, base_url=ORIGIN)
        assert joined.status_code == 302
        assert joined.location == "/sign-in"
    response = start_login(browser)
    assert response.status_code == 302
    return parse_qs(urlsplit(response.location).query)["state"][0]


def test_postgres_enforces_expiry_revocation_and_verified_recipient(postgres_invitation_app):
    application = postgres_invitation_app
    provider = ValidatedProvider()
    application.extensions["cardfight_auth"]["protocol"] = provider
    recipient = provider.claims["email"]
    with application.app_context():
        expired = create_invitation(email=recipient, days=1)
        db.session.get(AuthInvitation, expired["invitation_id"]).expires_at = utcnow() - timedelta(seconds=1)
        db.session.commit()
        revoked = create_invitation(email=recipient, days=1)
    revoked_browser = application.test_client()
    revoked_state = _prepare_login(revoked_browser, revoked["url"])
    with application.app_context():
        revoke_invitation(revoked["invitation_id"])
        live = create_invitation(email=recipient, days=1)

    expired_browser = application.test_client()
    wrong_browser = application.test_client()
    for browser, state, verified_email in (
        (expired_browser, _prepare_login(expired_browser, expired["url"]), recipient),
        (revoked_browser, revoked_state, recipient),
        (wrong_browser, _prepare_login(wrong_browser, live["url"]), "other@example.com"),
    ):
        provider.claims["email"] = verified_email
        denied = finish_login(browser, state)
        assert parse_qs(urlsplit(denied.location).query) == {"auth_error": ["invitation_required"]}
        assert not session_state(browser)["authenticated"]
    with application.app_context():
        assert AuthAccount.query.count() == 0
        assert ExternalIdentity.query.count() == 0
        assert all(row.consumed_at is None for row in AuthInvitation.query.all())

    provider.claims["email"] = recipient
    invited = application.test_client()
    finish_login(invited, _prepare_login(invited, live["url"]))
    assert session_state(invited)["authenticated"]
    with application.app_context():
        consumed = AuthInvitation.query.filter(AuthInvitation.consumed_at.is_not(None)).one()
        assert consumed.id == live["invitation_id"]


def test_concurrent_issuance_creates_only_one_live_invitation(postgres_invitation_app):
    barrier = Barrier(2, timeout=15)

    def issue(email):
        with postgres_invitation_app.app_context():
            barrier.wait()
            try:
                return create_invitation(email=email, days=1)
            except ValueError as exc:
                assert "active invitation already exists" in str(exc)
                return None

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(issue, ["player@example.com", "PLAYER@example.com"]))

    result, = [result for result in results if result is not None]
    with postgres_invitation_app.app_context():
        invitation = AuthInvitation.query.one()
        assert invitation.id == result["invitation_id"]
        assert invitation.revoked_at is None
        assert invitation.consumed_at is None


@pytest.mark.parametrize("same_identity", [True, False], ids=["same-identity", "different-subject"])
def test_concurrent_callback_redeems_an_invitation_only_once(postgres_invitation_app, same_identity):
    barrier = Barrier(2, timeout=15)

    class CompetingProvider(ValidatedProvider):
        def exchange_code(self, **values):
            claims = super().exchange_code(**values)
            if not same_identity:
                claims["sub"] = "google-oauth2|" + values["code"]
            return claims

    application = postgres_invitation_app
    provider = CompetingProvider()
    application.extensions["cardfight_auth"]["protocol"] = provider
    with application.app_context():
        invitation = create_invitation(email=provider.claims["email"], days=1)

    attempts = []
    for code in ["first-subject", "second-subject"]:
        browser = application.test_client()
        attempts.append((browser, _prepare_login(browser, invitation["url"]), code))

    # Both browser transactions reach the provider before either can redeem.
    provider.on_exchange = barrier.wait

    def complete(attempt):
        browser, state, code = attempt
        return finish_login(browser, state, code=code)

    with ThreadPoolExecutor(max_workers=2) as executor:
        callbacks = list(executor.map(complete, attempts))
    provider.on_exchange = None

    assert all(response.status_code == 302 for response in callbacks)
    assert all(invitation["invitation"] not in response.location for response in callbacks)
    sessions = [session_state(browser) for browser, _, _ in attempts]
    assert sum(state["authenticated"] for state in sessions) == (2 if same_identity else 1)
    for callback, state in zip(callbacks, sessions, strict=True):
        if state["authenticated"]:
            assert callback.location == "/"
        else:
            assert parse_qs(urlsplit(callback.location).query) == {"auth_error": ["method_conflict"]}

    with application.app_context():
        account = AuthAccount.query.one()
        identity = ExternalIdentity.query.one()
        saved = AuthInvitation.query.one()
        audit = AuthAuditEvent.query.filter_by(category="invitation_redeemed", outcome="accepted").one()
        assert saved.id == invitation["invitation_id"]
        assert saved.consumed_at is not None and saved.revoked_at is None
        assert saved.account_id == identity.account_id == audit.account_id == account.id
        assert invitation["invitation"] not in repr(vars(audit))
        assert provider.claims["email"] not in repr(vars(audit))
        account_id = account.id

    # The verified identity can return without an invite, with the same workspace.
    winning_code = next(
        code for (_, _, code), state in zip(attempts, sessions, strict=True) if state["authenticated"]
    )
    returning = application.test_client()
    finish_login(returning, _prepare_login(returning), code=winning_code)
    assert session_state(returning)["account"]["id"] == account_id
    with application.app_context():
        assert AuthAuditEvent.query.filter_by(category="invitation_redeemed").count() == 1
