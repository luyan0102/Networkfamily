#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
    printf 'Missing %s/.env. Copy .env.example to .env and replace every CHANGE_ME value.\n' "$SCRIPT_DIR" >&2
    exit 1
fi

if [[ -z "${APP_COMMIT:-}" || "${APP_COMMIT}" == local* ]]; then
    if command -v git >/dev/null 2>&1 && git -C .. rev-parse --short=12 HEAD >/dev/null 2>&1; then
        APP_COMMIT="$(git -C .. rev-parse --short=12 HEAD)"
    else
        APP_COMMIT="release-$(date -u +%Y%m%d%H%M%S)"
    fi
fi
APP_BUILD_TIME="${APP_BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
export APP_COMMIT APP_BUILD_TIME
printf 'Building release commit=%s buildTime=%s\n' "$APP_COMMIT" "$APP_BUILD_TIME"

docker compose --env-file .env up -d --build
docker compose --env-file .env ps

if command -v curl >/dev/null 2>&1; then
    printf 'Checking http://127.0.0.1:18080/healthz\n'
    if curl --fail --silent --show-error --max-time 10 http://127.0.0.1:18080/healthz; then
        printf '\nHealth check passed.\n'
    else
        printf '\nWarning: health check failed; inspect docker compose logs api web.\n' >&2
    fi
    VERSION_BODY="$(curl --fail --silent --show-error --max-time 10 http://127.0.0.1:18080/api/version || true)"
    printf 'Runtime version: %s\n' "$VERSION_BODY"
    if [[ -n "$VERSION_BODY" ]] && (printf '%s' "$VERSION_BODY" | grep -Fq "\"commit\":\"$APP_COMMIT\"" || printf '%s' "$VERSION_BODY" | grep -Fq "\"commit\": \"$APP_COMMIT\""); then
        printf 'Version metadata matches release.\n'
    else
        printf 'Release metadata mismatch: expected commit %s\n' "$APP_COMMIT" >&2
        exit 1
    fi
else
    printf 'curl is not installed; skipping the HTTP health check.\n'
fi
