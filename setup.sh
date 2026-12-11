#!/usr/bin/env bash
# Set up the ledger and start the API and frontend (XRPL Testnet) with Docker in one command
set -euo pipefail
cd "$(dirname "$0")"

if docker compose version >/dev/null 2>&1; then
  dc() { docker compose "$@"; }
else
  dc() { docker-compose "$@"; }
fi

[[ -f .state/local-faucet.json ]] || { echo ".state/local-faucet.json がありません（README の Local faucet を見てください）" >&2; exit 1; }
mkdir -p codes/.state codes/api/data

dc up --build -d --wait api frontend

cat <<MSG

起動しました。
  画面: http://localhost:5173
  API : http://localhost:8787
ログ：docker compose logs -f
止める：docker compose down
MSG
