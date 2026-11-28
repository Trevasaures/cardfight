"""WSGI entry point for public HTTPS deployments with OIDC and optional React."""

import os

from dotenv import load_dotenv

from backend.config import PROJECT_ROOT
from backend.frontend import register_frontend


def _load_application():
    load_dotenv(PROJECT_ROOT / ".env")
    error = "Hosted startup requires CARDFIGHT_AUTH_MODE=oidc."
    if os.getenv("CARDFIGHT_AUTH_MODE") != "oidc":
        raise ValueError(error)

    from backend.app import app

    # The process may have imported the local entry point before this module.
    if app.extensions["cardfight_auth"]["settings"].mode != "oidc":
        raise ValueError(error)
    frontend_dist = os.getenv("CARDFIGHT_FRONTEND_DIST")
    if frontend_dist:
        register_frontend(app, frontend_dist)
    return app


app = _load_application()
