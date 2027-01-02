#!/usr/bin/env bash
# Installs the host-side systemd path watcher and Compose override so the izipply web app can
# trigger safe, zero-Docker-socket self-updates on a Raspberry Pi or VPS.
# Run once on the host as root (sudo bash deploy/install-pi-updater.sh). Safe to run again.
# Only the installation needs root: updates run as the user who owns the app folder, like the cron job.
set -euo pipefail

APP_DIR=${JOBFILL_APP_DIR:-/opt/jobfill/app}
BACKUP_DIR=${JOBFILL_BACKUP_DIR:-/opt/jobfill/backups}
TRIGGER_DIR=${JOBFILL_UPDATE_TRIGGER_DIR:-/opt/jobfill/update-trigger}
CONTAINER_UID=${JOBFILL_CONTAINER_UID:-1000}
SYSTEMD_DIR=${JOBFILL_SYSTEMD_DIR:-/etc/systemd/system}

if [[ $(id -u) -ne 0 ]]; then
  echo "Run this script as root: sudo bash deploy/install-pi-updater.sh" >&2
  exit 1
fi

APP_USER=$(stat -c %U "$APP_DIR")
APP_GROUP=$(stat -c %G "$APP_DIR")
if ! runuser -u "$APP_USER" -- docker info >/dev/null 2>&1; then
  echo "$APP_USER owns $APP_DIR but cannot use Docker. Run: sudo usermod -aG docker $APP_USER" >&2
  exit 1
fi
owned=("$APP_DIR")
if [[ -d $BACKUP_DIR ]]; then owned+=("$BACKUP_DIR"); fi
if [[ -n $(find "${owned[@]}" ! -user "$APP_USER" -print -quit) ]]; then
  echo "Some files belong to another user, so updates by $APP_USER would fail. Run:" >&2
  echo "  sudo chown -R $APP_USER:$APP_GROUP ${owned[*]}" >&2
  exit 1
fi

# The container writes requests here, and the app's owner reads and answers them through the group.
install -d -o "$CONTAINER_UID" -g "$APP_GROUP" -m 2770 "$TRIGGER_DIR"

cat >"$APP_DIR/compose.updater.yml" <<EOF
services:
  web:
    environment:
      JOBFILL_UPDATE_TRIGGER_DIR: /run/update-trigger
    volumes:
      - type: bind
        source: $TRIGGER_DIR
        target: /run/update-trigger
EOF
chown "$APP_USER:$APP_GROUP" "$APP_DIR/compose.updater.yml"

cat >"$SYSTEMD_DIR/izipply-update.service" <<EOF
[Unit]
Description=Run izipply host update requested from the web app
After=docker.service network-online.target

[Service]
Type=oneshot
User=$APP_USER
Environment=JOBFILL_APP_DIR=$APP_DIR
Environment=JOBFILL_BACKUP_DIR=$BACKUP_DIR
Environment=JOBFILL_UPDATE_TRIGGER_DIR=$TRIGGER_DIR
ExecStart=/usr/bin/env bash $APP_DIR/deploy/pi-update-trigger.sh
EOF

cat >"$SYSTEMD_DIR/izipply-update.path" <<EOF
[Unit]
Description=Watch for izipply in-app update requests

[Path]
PathExists=$TRIGGER_DIR/request
Unit=izipply-update.service

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now izipply-update.path

echo "Installed izipply-update.path watching $TRIGGER_DIR/request."
echo "Recreating the web container so it picks up compose.updater.yml…"
cd "$APP_DIR"
compose=(docker compose -f docker-compose.prod.yml)
if [[ -f compose.loopback.yml ]]; then compose+=(-f compose.loopback.yml); fi
compose+=(-f compose.updater.yml)
"${compose[@]}" up -d --no-build web
echo "Done. The 'Update now' button is now enabled in izipply."
