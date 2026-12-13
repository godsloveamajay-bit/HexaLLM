"""Desktop entrypoint for the bundled HexaLLM backend.

This is the module PyInstaller freezes into the `hexallm-backend` sidecar that
ships inside the Tauri desktop app. It runs the exact same FastAPI app as the
server, but:

  * stores everything (SQLite DB, uploads, models, plugins, workspace) under a
    single per-user data directory supplied by the desktop shell, so the app
    does not depend on a hosted site or a source checkout;
  * persists the signing key so sessions survive restarts;
  * only binds to loopback.

Model inference still talks to whatever host (Ollama / vLLM / remote APIs) the
user configures — that is the one dependency we intentionally keep.
"""

from __future__ import annotations

import argparse
import os
import secrets
import sys


def _default_data_dir() -> str:
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or os.path.expanduser("~")
        return os.path.join(base, "HexaLLM")
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support/HexaLLM")
    base = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
    return os.path.join(base, "HexaLLM")


def _persisted_secret(data_dir: str) -> str:
    key_path = os.path.join(data_dir, "secret.key")
    try:
        with open(key_path, "r", encoding="utf-8") as fh:
            key = fh.read().strip()
            if key:
                return key
    except FileNotFoundError:
        pass
    key = secrets.token_hex(32)
    try:
        fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(key)
    except OSError:
        pass
    return key


def _configure_environment(data_dir: str) -> None:
    os.makedirs(data_dir, exist_ok=True)

    def _dir(name: str) -> str:
        path = os.path.join(data_dir, name)
        os.makedirs(path, exist_ok=True)
        return path

    db_path = os.path.join(data_dir, "hexallm.db")
    # SQLAlchemy wants forward slashes in SQLite URLs, including on Windows
    # (sqlite:///C:/Users/...).
    db_url = "sqlite:///" + db_path.replace("\\", "/")

    defaults = {
        "DATABASE_URL": db_url,
        "MODELS_DIR": _dir("models"),
        "DATASETS_DIR": _dir("datasets"),
        "UPLOADS_DIR": _dir("uploads"),
        "STORAGE_ROOT": _dir("storage"),
        "PLUGINS_DIR": _dir("plugins"),
        "MCP_SANDBOX_ROOT": _dir("workspace"),
    }
    # setdefault so power users can still override via the environment.
    for key, value in defaults.items():
        os.environ.setdefault(key, value)

    os.environ.setdefault("SECRET_KEY", _persisted_secret(data_dir))


def main() -> None:
    parser = argparse.ArgumentParser(description="HexaLLM embedded backend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--data-dir", default=None)
    args, _unknown = parser.parse_known_args()

    data_dir = args.data_dir or os.environ.get("HEXALLM_DATA_DIR") or _default_data_dir()
    _configure_environment(data_dir)

    # Import only after the environment is in place: Settings() is evaluated at
    # import time and would otherwise capture the wrong DATABASE_URL.
    import uvicorn  # noqa: WPS433 (deliberate late import)

    config = uvicorn.Config(
        "app.main:app",
        host=args.host,
        port=args.port,
        log_level=os.environ.get("HEXALLM_LOG_LEVEL", "info"),
        access_log=False,
        proxy_headers=False,
    )
    server = uvicorn.Server(config)
    print(f"hexallm-backend starting on http://{args.host}:{args.port}", flush=True)
    server.run()


if __name__ == "__main__":
    main()
