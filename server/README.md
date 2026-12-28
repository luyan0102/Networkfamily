# NetworkFamily M0 backend

FastAPI + SQLAlchemy 2 backend with local authentication, role-based access control, project CRUD, file storage, and audit logging. The existing frontend is not coupled to this package in M0.

## Requirements

- Python 3.9+ (Python 3.12 recommended)
- PostgreSQL for deployed environments; SQLite can be used locally and in tests

## Install and run

From the repository root:

```bash
python3 -m venv server/.venv
server/.venv/bin/pip install -r server/requirements.txt
cd server
../server/.venv/bin/alembic upgrade head
BOOTSTRAP_ADMIN_USERNAME=admin BOOTSTRAP_ADMIN_PASSWORD='replace-this-password' \
  ../server/.venv/bin/uvicorn app.main:app --reload
```

Alternatively, after migrating, create an administrator explicitly:

```bash
python -m app.cli create-admin --username admin --password 'replace-this-password'
```

Set `DATABASE_URL` to a PostgreSQL URL such as `postgresql://user:password@host/networkfamily` in deployed environments. Set a random `APP_SECRET_KEY` whenever `APP_ENV` is not local development. Cookies default to non-Secure for local HTTP; set `SESSION_COOKIE_SECURE=true` behind HTTPS. Uploaded files are stored below `UPLOAD_DIR`.

The API listens on `http://localhost:8000`; health probes are `/healthz` and `/readyz`, and build metadata is available at `/api/version`.

## Tests

```bash
cd server
python -m pytest -q
```

Tests use a temporary SQLite database and upload directory. They also exercise the Alembic migration against a separate SQLite database. The container layout mirrors this directory: copy the contents of `server/` to `/app`, then run `alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000`.
