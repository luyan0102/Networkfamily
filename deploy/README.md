# NetworkFamily deployment (10.22.10.27)

The stack exposes only host port **18080**. Existing services on ports 80 and 443 are not changed.

## Initial deployment

1. Copy or rsync the repository, including `server/` and `deploy/`, to `/opt/networkfamily` on the server.
2. Create the local environment file without committing it:

   ```bash
   cd /opt/networkfamily/deploy
   cp .env.example .env
   chmod 600 .env
   nano .env
   ```

   Replace every `CHANGE_ME` value. Generate `APP_SECRET_KEY` with `openssl rand -hex 32`, and URL-encode reserved characters in `POSTGRES_PASSWORD` for `DATABASE_URL`.

3. Build and start the stack:

   ```bash
   docker compose --env-file .env up -d --build
   docker compose --env-file .env ps
   ```

   Alternatively, run `./deploy.sh` from `deploy/` to perform these steps and a health check.

4. Open `http://10.22.10.27:18080/` and verify `http://10.22.10.27:18080/healthz`.

## Update

From a Git checkout, run `git pull` from `/opt/networkfamily`. For rsync-based updates, run the following from the source repository root (the remote `.env` is preserved):

```bash
rsync -av --delete --exclude '.git/' --exclude 'deploy/.env' ./ <USER>@10.22.10.27:/opt/networkfamily/
```

Then rebuild on the server:

```bash
cd /opt/networkfamily/deploy
docker compose --env-file .env up -d --build
docker compose --env-file .env ps
```

The API command applies `alembic upgrade head` before starting Uvicorn. PostgreSQL data and uploaded files persist in the named volumes `pgdata` and `uploads` during rebuilds.

## Backup

Run backups from `/opt/networkfamily/deploy`; copy the resulting files to separate backup storage.

```bash
# Load PostgreSQL names from the local environment.
set -a
. ./.env
set +a

# Consistent online PostgreSQL dump (plain SQL).
docker compose exec -T db pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > backup.sql

# Archive the uploads volume through the running API container's mounts.
API_CONTAINER="$(docker compose ps -q api)"
docker run --rm --volumes-from "$API_CONTAINER" \
  -v "$PWD":/backup alpine:3.21 \
  tar -C /data/nf/uploads -czf /backup/uploads.tar.gz .
```

For a point-in-time file archive, stop or quiesce upload traffic while creating `uploads.tar.gz`.

## Troubleshooting

```bash
docker compose --env-file .env ps
docker compose --env-file .env logs --tail=200 api web db
curl --fail http://127.0.0.1:18080/healthz
```

Never commit `deploy/.env`, database dumps, or real passwords, API keys, and session secrets.

## TACACS+ collector (host systemd timer)

The collector runs on the host as `aolani` and pushes parsed TACACS+ logs to the API; it is not part of the Docker stack.

```bash
# 1) Collector environment (same token as TACACS_INGEST_TOKEN in deploy/.env)
cat > /opt/networkfamily/deploy/.collector-env <<'EOF'
TACACS_INGEST_TOKEN=<same value as deploy/.env>
NF_API_URL=http://127.0.0.1:18080
TACACS_LOG_DIR=/var/log/tac_plus-ng
TACACS_CONFIG_PATH=/usr/local/etc/tac_plus-ng.cfg
EOF
chmod 600 /opt/networkfamily/deploy/.collector-env

# 2) Read-only ACLs for the aolani user (requires the acl package)
sudo setfacl -m u:aolani:r-x /var/log/tac_plus-ng
sudo setfacl -R -m u:aolani:rX /var/log/tac_plus-ng
sudo setfacl -d -m u:aolani:r-- /var/log/tac_plus-ng
sudo setfacl -m u:aolani:r-- /usr/local/etc/tac_plus-ng.cfg

# 3) Install and start the timer (runs every 60 seconds)
sudo install -m 644 /opt/networkfamily/deploy/systemd/nf-tacacs-collector.service /etc/systemd/system/
sudo install -m 644 /opt/networkfamily/deploy/systemd/nf-tacacs-collector.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nf-tacacs-collector.timer
sudo systemctl start nf-tacacs-collector.service

# 4) Verify
systemctl is-active nf-tacacs-collector.timer
journalctl -u nf-tacacs-collector.service -n 20 --no-pager
```
