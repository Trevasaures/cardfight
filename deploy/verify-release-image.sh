#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || -z $1 ]]; then
  echo 'Usage: bash deploy/verify-release-image.sh <loaded-image-tag>' >&2
  exit 2
fi

image=$1
docker image inspect -- "$image" >/dev/null

name="cardfight-release-${BASHPID}-${RANDOM}-${RANDOM}"
network_id=
postgres_id=
app_id=
phase='creating the isolated network'

cleanup() {
  local status=$?
  if (( status != 0 )); then
    echo "Release image verification failed while ${phase}." >&2
    if [[ -n $app_id ]]; then
      docker logs --tail 80 "$app_id" >&2 || true
    fi
    if [[ -n $postgres_id ]]; then
      docker logs --tail 40 "$postgres_id" >&2 || true
    fi
  fi
  if [[ -n $app_id ]]; then
    docker rm -fv "$app_id" >/dev/null || status=1
  fi
  if [[ -n $postgres_id ]]; then
    docker rm -fv "$postgres_id" >/dev/null || status=1
  fi
  if [[ -n $network_id ]]; then
    docker network rm "$network_id" >/dev/null || status=1
  fi
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

network_id=$(docker network create --internal "$name")
phase='starting PostgreSQL 18'
postgres_id=$(docker run --detach --name "${name}-postgres" --network "$name" \
  --network-alias postgres --tmpfs /var/lib/postgresql \
  -e POSTGRES_USER=cardfight_release -e POSTGRES_PASSWORD=test-only \
  -e POSTGRES_DB=cardfight_release postgres:18)

for (( attempt=1; attempt<=60; attempt++ )); do
  if docker exec "$postgres_id" pg_isready -q -h 127.0.0.1 \
    -U cardfight_release -d cardfight_release; then
    break
  fi
  if [[ $(docker inspect --format '{{.State.Running}}' "$postgres_id") != true ]] || (( attempt == 60 )); then
    exit 1
  fi
  sleep 1
done

# These values belong only to the isolated rehearsal. No provider is contacted.
database_url='postgresql://cardfight_release:test-only@postgres:5432/cardfight_release'
phase='initializing the schema with the packaged operator command'
docker run --rm --network "$name" -e "DATABASE_URL=$database_url" "$image" \
  python -m backend.postgres upgrade

phase='starting the hosted application'
app_id=$(docker run --detach --name "${name}-app" --network "$name" \
  -e "DATABASE_URL=$database_url" -e PORT=8080 \
  -e CARDFIGHT_AUTH_MODE=oidc \
  -e CARDFIGHT_AUTH_PUBLIC_ORIGIN=https://cardfight.example.invalid \
  -e CARDFIGHT_AUTH_ISSUER=https://issuer.example.invalid/ \
  -e CARDFIGHT_AUTH_CLIENT_ID=release-test-client \
  -e CARDFIGHT_AUTH_CLIENT_SECRET=release-test-secret \
  -e CARDFIGHT_AUTH_TRANSACTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= \
  -e CARDFIGHT_AUTH_RESTORE_EPOCH=release-test-epoch -e CARDFIGHT_AUTH_ADMISSION_HOLD=true \
  "$image")

phase='waiting for the HTTP readiness check'
for (( attempt=1; attempt<=60; attempt++ )); do
  if docker exec "$app_id" python -c \
    'import urllib.request; urllib.request.urlopen("http://127.0.0.1:8080/api/ready", timeout=2)' \
    >/dev/null 2>&1; then
    break
  fi
  if [[ $(docker inspect --format '{{.State.Running}}' "$app_id") != true ]] || (( attempt == 60 )); then
    exit 1
  fi
  sleep 1
done

phase='verifying the hosted frontend and API'
docker exec -i "$app_id" python - <<'PY'
from http.client import HTTPConnection
import json
import re


def request(path):
    connection = HTTPConnection("127.0.0.1", 8080, timeout=5)
    try:
        connection.request("GET", path, headers={"Host": "cardfight.example.invalid"})
        response = connection.getresponse()
        return response.status, response.getheader("Content-Type", ""), response.read()
    finally:
        connection.close()


status, content_type, body = request("/api/ready")
assert status == 200 and "application/json" in content_type and json.loads(body)["status"] == "ready", (
    f"Expected database readiness JSON, received HTTP {status} {content_type}."
)

status, content_type, body = request("/decks")
assert status == 200 and "text/html" in content_type and b'<div id="root">' in body, (
    f"Expected the built frontend at /decks, received HTTP {status} {content_type}."
)
script = re.search(rb'<script\b[^>]*\bsrc="(/assets/[^"\s]+\.js)"', body)
assert script, "The document did not reference a built JavaScript asset."
status, content_type, body = request(script[1].decode("ascii"))
assert status == 200 and "javascript" in content_type and body, (
    f"Expected the JavaScript asset, received HTTP {status} {content_type}."
)

status, content_type, body = request("/api/decks")
assert status == 401 and "application/json" in content_type and json.loads(body)["code"] == "auth_required", (
    f"Expected the anonymous API request to be denied, received HTTP {status} {content_type}."
)
print("Loaded release image passed PostgreSQL readiness, frontend routing, and anonymous API checks.")
PY
