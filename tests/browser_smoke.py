"""Run browser checks against an owned PostgreSQL database and production build.

Invoke from the repository root with ``python -m tests.browser_smoke``. Additional
arguments are forwarded to Playwright. The required bootstrap connection belongs
to a disposable PostgreSQL service, never the normal application database.
"""

from contextlib import contextmanager
import json
import multiprocessing
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener
from uuid import uuid4

from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.pool import NullPool

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend-web"
BOOTSTRAP = "cardfight_browser_test"


class SmokeError(Exception):
    """An operator-facing error whose message contains no connection secrets."""


def _test_url(value):
    error = (
        "Set CARDFIGHT_BROWSER_TEST_POSTGRES_URL to a postgresql+psycopg URL "
        "for user/database cardfight_browser_test at 127.0.0.1 on an explicit "
        "mapped port other than 5432, with a password and no URL query."
    )
    try:
        url = make_url(value or "")
        valid = (
            url.drivername == "postgresql+psycopg"
            and url.host == "127.0.0.1"
            and url.port is not None
            and 1 <= url.port <= 65535
            and url.port != 5432
            and url.username == BOOTSTRAP
            and url.database == BOOTSTRAP
            and bool(url.password)
            and not url.query
        )
    except (ArgumentError, TypeError, ValueError):
        # SQLAlchemy URL parse errors can include the supplied URL.
        raise SmokeError(error) from None
    if not valid:
        raise SmokeError(error)
    return url


@contextmanager
def _isolated_environment(url):
    original = os.environ.copy()
    try:
        for key in list(os.environ):
            if key.startswith(
                ("CARDFIGHT_", "CARD_IMAGE_ANALYZER_", "PG", "OPENAI_", "FLASK_")
            ) or key in {"DATABASE_URL", "VITE_CARDFIGHT_API_URL"}:
                del os.environ[key]
        os.environ.update(
            PYTHON_DOTENV_DISABLED="1",
            DATABASE_URL=url.render_as_string(hide_password=False),
            CARDFIGHT_AUTH_MODE="local",
            CARDFIGHT_AUTH_PUBLIC_ORIGIN="http://127.0.0.1:1",
            CARDFIGHT_AUTH_ADMISSION_HOLD="true",
            CARD_IMAGE_ANALYZER_PROVIDER="mock",
            VITE_CARDFIGHT_API_URL="",
        )
        yield
    finally:
        os.environ.clear()
        os.environ.update(original)


def _tooling():
    node = shutil.which("node")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    playwright = FRONTEND / "node_modules" / "@playwright" / "test" / "cli.js"
    if not node or not npm or not playwright.is_file():
        raise SmokeError(
            "Install supported Node.js and run npm ci in frontend-web first."
        )
    version = subprocess.run(
        [node, "--version"], capture_output=True, text=True, check=True
    ).stdout.strip()
    try:
        major, minor, _ = (int(part) for part in version.removeprefix("v").split("."))
    except ValueError:
        raise SmokeError("Could not determine the Node.js version.") from None
    if not (major >= 24 or major == 22 and minor >= 13 or major == 20 and minor >= 19):
        raise SmokeError(
            "Use Node.js 24, or a version supported by frontend-web/package.json."
        )
    if os.name == "nt":
        npm_cli = Path(npm).parent / "node_modules" / "npm" / "bin" / "npm-cli.js"
        if not npm_cli.is_file():
            raise SmokeError(
                "Could not locate npm's JavaScript entrypoint beside npm.cmd."
            )
        npm_command = [node, str(npm_cli)]
    else:
        npm_command = [npm]
    return node, npm_command, playwright


def _run(command):
    options = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
        if os.name == "nt"
        else {"start_new_session": True}
    )
    process = subprocess.Popen(command, cwd=FRONTEND, **options)
    try:
        return process.wait()
    finally:
        if process.poll() is None:
            if os.name == "nt":
                # Only this runner's own process tree is eligible for cleanup.
                subprocess.run(
                    ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
            else:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


@contextmanager
def _scratch_database(url):
    # Import only after dotenv and inherited connection options are disabled.
    from backend.postgres import PG_CONNECTION_ARGS, upgrade_postgres

    name = BOOTSTRAP + "_" + uuid4().hex
    admin = create_engine(
        url,
        connect_args=PG_CONNECTION_ARGS,
        poolclass=NullPool,
        isolation_level="AUTOCOMMIT",
        hide_parameters=True,
    )
    created = False
    engine = None
    try:
        with admin.connect() as connection:
            actual = connection.exec_driver_sql(
                "SELECT current_database(), current_user"
            ).one()
            if tuple(actual) != (BOOTSTRAP, BOOTSTRAP):
                raise SmokeError(
                    "The browser-test bootstrap database or role did not match."
                )
            connection.exec_driver_sql("SET statement_timeout = '10s'")
            connection.exec_driver_sql(f'CREATE DATABASE "{name}"')
            created = True
        target = url.set(database=name)
        engine = create_engine(
            target,
            connect_args=PG_CONNECTION_ARGS,
            poolclass=NullPool,
            hide_parameters=True,
        )
        upgrade_postgres(engine)
        yield target
    finally:
        if engine is not None:
            engine.dispose()
        try:
            if created:
                try:
                    with admin.connect() as connection:
                        connection.exec_driver_sql("SET statement_timeout = '10s'")
                        connection.exec_driver_sql(
                            f'DROP DATABASE "{name}" WITH (FORCE)'
                        )
                except Exception:
                    raise SmokeError(
                        f"Could not remove owned test database {name}; review the disposable service."
                    ) from None
        finally:
            admin.dispose()


def _serve(listener, dist):
    try:
        from waitress import create_server

        from backend.app import app
        from backend.frontend import register_frontend

        register_frontend(app, dist)
        create_server(app, sockets=[listener], threads=4, expose_tracebacks=False).run()
    except Exception:
        print("The isolated browser-test server could not start.", file=sys.stderr)
        raise SystemExit(1) from None


def _wait_ready(process, origin):
    # A workstation's proxy settings must never route this probe off loopback.
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + 45
    while process.is_alive() and time.monotonic() < deadline:
        try:
            with opener.open(origin + "/api/ready", timeout=1) as response:
                payload = json.load(response)
                if response.status == 200 and payload == {
                    "status": "ready",
                    "service": "cardfight-api",
                }:
                    return
        except (HTTPError, URLError, OSError, ValueError):
            pass
        time.sleep(0.1)
    raise SmokeError("The owned server did not pass database/schema readiness.")


def main(argv=None):
    phase = "configuration"
    try:
        url = _test_url(os.getenv("CARDFIGHT_BROWSER_TEST_POSTGRES_URL"))
        with _isolated_environment(url), TemporaryDirectory(
            prefix="cardfight-browser-"
        ) as temporary:
            node, npm, playwright = _tooling()
            dist = Path(temporary) / "dist"
            phase = "production build"
            if _run(
                [*npm, "run", "build", "--", "--outDir", str(dist), "--emptyOutDir"]
            ):
                raise SmokeError("The production frontend build failed.")
            phase = "disposable database setup"
            with _scratch_database(url) as target, socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
                os.environ.update(
                    DATABASE_URL=target.render_as_string(hide_password=False),
                    CARDFIGHT_AUTH_PUBLIC_ORIGIN=origin,
                    CARDFIGHT_CORS_ORIGINS=origin,
                    CARDFIGHT_BROWSER_TEST_ORIGIN=origin,
                )
                server = multiprocessing.get_context("spawn").Process(
                    target=_serve,
                    args=(listener, str(dist)),
                    name="cardfight-browser-api",
                )
                phase = "isolated server startup"
                try:
                    server.start()
                    _wait_ready(server, origin)
                    print(
                        f"Isolated browser-test service ready at {origin}", flush=True
                    )
                    phase = "browser tests"
                    return _run(
                        [
                            node,
                            str(playwright),
                            "test",
                            *(sys.argv[1:] if argv is None else argv),
                        ]
                    )
                finally:
                    if server.pid is not None:
                        if server.is_alive():
                            server.terminate()
                        server.join(timeout=10)
                        if server.is_alive():
                            server.kill()
                            server.join(timeout=5)
                        if server.is_alive():
                            raise SmokeError(
                                "The owned test server could not be stopped."
                            )
                        server.close()
        return 0
    except SmokeError as error:
        print(str(error), file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print(
            "Browser smoke interrupted; owned resources were cleaned up.",
            file=sys.stderr,
        )
        return 130
    except Exception as error:
        print(
            f"Browser smoke failed during {phase} ({type(error).__name__}).",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
