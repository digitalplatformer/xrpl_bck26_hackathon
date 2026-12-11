#!/usr/bin/env bash
# コマンド1つで、Testnet につながる API と画面を Docker で立ち上げる
set -euo pipefail
cd "$(dirname "$0")"

if docker compose version >/dev/null 2>&1; then
  dc() { docker compose "$@"; }
else
  dc() { docker-compose "$@"; }
fi

for f in codes/.state/world.json codes/.state/keys.json .state/local-faucet.json; do
  [[ -f "$f" ]] || { echo "$f がありません（README の「Testnet で動かす」を見てください）" >&2; exit 1; }
done
mkdir -p codes/api/data

dc up --build -d --wait

cat <<MSG

起動しました。
  画面: http://localhost:5173
  API : http://localhost:8787
ログ：docker compose logs -f
止める：docker compose down
MSG
