#!/usr/bin/env bash
set -eu

ROOT="${1:-/home/zspace/services/calends-asset-ledger}"
REPO="${REPO:-https://github.com/houskii/calends-asset-ledger.git}"
BRANCH="${BRANCH:-feature/asset-ledger-core}"
NODE_IMAGE="${NODE_IMAGE:-registry.zenithspace.net/library/node:24-bookworm-slim}"

if [ -d "$ROOT/.git" ]; then
  git -C "$ROOT" fetch --depth 1 origin "$BRANCH"
  git -C "$ROOT" checkout -B "$BRANCH" "origin/$BRANCH"
else
  mkdir -p "$(dirname "$ROOT")"
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$ROOT"
fi

cd "$ROOT/docker"
# Compose project name calends intentionally reuses the existing calends_calends-data volume.
sudo docker compose -p calends build --build-arg "NODE_IMAGE=$NODE_IMAGE"
sudo docker compose -p calends up -d
sudo docker compose -p calends ps
