#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

# 1. Create 1 GB swapfile on low-RAM Lightsail instances so Docker builds never OOM
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 2. Install base tools + official Docker Engine & Compose plugin
apt-get update -y
apt-get install -y ca-certificates curl gnupg git sqlite3 unattended-upgrades

install -m 0755 -d /etc/apt/keyrings
if [ ! -f /etc/apt/keyrings/docker.asc ]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
fi

ARCH="$(dpkg --print-architecture)"
CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
echo "deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list

apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
usermod -aG docker ubuntu

# 3. Prepare empty /opt/fishtank (so `git clone <repo> .` succeeds cleanly) and separate backup dir
mkdir -p /opt/fishtank /var/backups/fishtank
chown -R ubuntu:ubuntu /opt/fishtank /var/backups/fishtank

# 4. Install daily online SQLite WAL backup script using VACUUM INTO
# Runs inside the app container as USER node (UID 1000) so WAL/SHM ownership is never corrupted by root!
cat <<'EOF' > /usr/local/bin/fishtank-backup.sh
#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="/var/backups/fishtank"
mkdir -p "${BACKUP_DIR}"

STAMP="$(date -u +%Y%m%d-%H%M%S)"
TMP_OUT="${BACKUP_DIR}/fishtank-${STAMP}.sqlite"
CONTAINER_TMP="/tmp/fishtank-backup-${STAMP}.sqlite"

cleanup() {
  rm -f "${TMP_OUT}"
  docker exec -u node fishtank-app rm -f "${CONTAINER_TMP}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [ "$(docker inspect -f '{{.State.Running}}' fishtank-app 2>/dev/null || echo false)" = "true" ]; then
  # Online WAL-safe backup executed inside container as UID 1000 (`node`) using bundled better-sqlite3
  docker exec -u node fishtank-app node --input-type=module -e \
    "import Database from 'better-sqlite3'; const db = new Database('/data/fishtank.sqlite', { timeout: 5000 }); db.exec(\"VACUUM INTO '${CONTAINER_TMP}'\"); db.close();"
  docker cp "fishtank-app:${CONTAINER_TMP}" "${TMP_OUT}"
  docker exec -u node fishtank-app rm -f "${CONTAINER_TMP}"
else
  # Fallback when container is stopped: locate Docker volume and preserve UID 1000 ownership on WAL/SHM
  VOL_NAME="$(docker volume ls --format '{{.Name}}' | grep -E '(^|_)fishtank_data$' | head -n 1 || true)"
  if [ -z "${VOL_NAME}" ]; then
    exit 0
  fi
  VOL_PATH="$(docker volume inspect --format '{{.Mountpoint}}' "${VOL_NAME}")"
  DB_FILE="${VOL_PATH}/fishtank.sqlite"
  if [ ! -f "${DB_FILE}" ]; then
    exit 0
  fi
  sqlite3 "${DB_FILE}" "PRAGMA busy_timeout=5000; VACUUM INTO '${TMP_OUT}';"
  chown 1000:1000 "${VOL_PATH}"/fishtank.sqlite*
fi

gzip -f "${TMP_OUT}"
chown ubuntu:ubuntu "${TMP_OUT}.gz"

# Keep last 7 days of compressed backups
find "${BACKUP_DIR}" -name 'fishtank-*.sqlite.gz' -type f -mtime +7 -delete
EOF

chmod 750 /usr/local/bin/fishtank-backup.sh

# Run daily at 20:00 UTC (03:00 UTC+7)
cat <<'EOF' > /etc/cron.d/fishtank-backup
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
0 20 * * * root /usr/local/bin/fishtank-backup.sh >> /var/log/fishtank-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/fishtank-backup
