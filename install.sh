#!/usr/bin/env bash
set -Eeuo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v docker >/dev/null 2>&1; then
  if [[ ! -r /etc/os-release ]]; then
    echo "Cannot identify this Linux distribution to install Docker." >&2
    exit 1
  fi
  . /etc/os-release
  if [[ "$ID" != "debian" && "$ID" != "ubuntu" ]]; then
    echo "Automatic Docker installation supports Debian/Ubuntu only; install Docker Engine and Compose v2 first." >&2
    exit 1
  fi
  if [[ "$(id -u)" -eq 0 ]]; then
    SUDO=()
  elif command -v sudo >/dev/null 2>&1; then
    SUDO=(sudo)
  else
    echo "Install Docker as root or install sudo and rerun." >&2
    exit 1
  fi
  "${SUDO[@]}" apt-get update
  "${SUDO[@]}" apt-get install -y ca-certificates curl
  "${SUDO[@]}" install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/$ID/gpg" |
    "${SUDO[@]}" tee /etc/apt/keyrings/docker.asc >/dev/null
  "${SUDO[@]}" chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' \
    "$(dpkg --print-architecture)" "$ID" "$VERSION_CODENAME" |
    "${SUDO[@]}" tee /etc/apt/sources.list.d/docker.list >/dev/null
  "${SUDO[@]}" apt-get update
  "${SUDO[@]}" apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "Install openssl before running this script so it can safely generate credentials." >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  umask 077
  postgres_password="$(openssl rand -hex 32)"
  app_owner_password="$(openssl rand -hex 32)"
  app_rw_password="$(openssl rand -hex 32)"
  cat > .env <<EOF
DB_NAME=pharma
POSTGRES_PASSWORD=$postgres_password
APP_OWNER_PASSWORD=$app_owner_password
APP_RW_PASSWORD=$app_rw_password
DATABASE_URL=postgresql://app_rw:$app_rw_password@db:5432/pharma?schema=public&connection_limit=8&pool_timeout=5
MIGRATE_DATABASE_URL=postgresql://app_owner:$app_owner_password@db:5432/pharma?schema=public&connection_limit=2&pool_timeout=5
SHADOW_DATABASE_URL=postgresql://app_owner:$app_owner_password@db:5432/pharma_shadow?schema=public&connection_limit=2&pool_timeout=5
EOF
  chmod 600 .env
  echo "Created .env with fresh credentials. Back it up securely before deployment."
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose v2 is required; install the Docker Compose plugin and retry." >&2
  exit 1
fi
docker info >/dev/null

if [[ "$(id -u)" -eq 0 ]]; then
  mkdir -p /srv/pgdata
else
  sudo mkdir -p /srv/pgdata
fi

docker compose -f docker-compose.yml up -d --build --wait --wait-timeout 180
docker compose -f docker-compose.yml ps
