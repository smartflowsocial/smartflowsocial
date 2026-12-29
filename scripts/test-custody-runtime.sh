#!/usr/bin/env bash
# Exercise the candidate image UID against a private, disposable PostgreSQL Unix socket.
set -euo pipefail

image=${1:?candidate image is required}
fixture="sfs-custody-fixture-$$"
volume="$fixture"
socket_dir="/run/nostrmash-evidence"
socket="$socket_dir/.s.PGSQL.5432"
cleanup() {
  docker rm -fv "$fixture" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker volume create "$volume" >/dev/null
docker run --detach --name "$fixture" --network none \
  --mount "type=volume,source=$volume,target=$socket_dir" \
  --env POSTGRES_PASSWORD=custody-fixture-password \
  --env "POSTGRES_INITDB_ARGS=--auth-local=scram-sha-256 --auth-host=scram-sha-256" \
  --entrypoint bash postgres:17 -ec '
    install -d -o postgres -g postgres -m 0711 /run/nostrmash-evidence
    exec docker-entrypoint.sh postgres -c listen_addresses= -c unix_socket_directories=/var/run/postgresql,/run/nostrmash-evidence
  ' >/dev/null

for attempt in $(seq 1 50); do
  if docker exec "$fixture" sh -c 'test "$(cat /proc/1/comm)" = postgres' &&
     docker exec "$fixture" pg_isready -q -h "$socket_dir"; then break; fi
  if ! test "$attempt" -lt 50 || [ "$(docker inspect --format '{{.State.Running}}' "$fixture")" != true ]; then
    docker logs "$fixture" >&2
    exit 1
  fi
  sleep 0.4
done

digest=$(printf '%064d' 1)
options=(--rm --network none --mount "type=volume,source=$volume,target=$socket_dir,readonly")
for role in CREATOR USER FINANCIAL; do
  role_name="fixture_$(printf %s "$role" | tr '[:upper:]' '[:lower:]')"
  role_password="isolated-$role_name"
  docker exec --env PGPASSWORD=custody-fixture-password "$fixture" \
    psql -h "$socket_dir" -U postgres -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE $role_name LOGIN PASSWORD '$role_password'" >/dev/null
  options+=(
    --env "NOSTRMASH_${role}_CUSTODY_DATABASE_URL=postgresql://$role_name:$role_password@localhost/postgres?host=%2Frun%2Fnostrmash-evidence"
    --env "NOSTRMASH_${role}_CUSTODY_GENERATION=1"
    --env "NOSTRMASH_${role}_CUSTODY_DIGEST=$digest"
  )
done

probe() {
  docker run "${options[@]}" --entrypoint node "$image" scripts/custody-runtime.mjs
}

runtime_uid=$(docker run --rm --entrypoint node "$image" -p 'process.getuid()')
test "$runtime_uid" -gt 0
docker exec "$fixture" chmod 0600 "$socket"
if output=$(probe); then
  echo "Expected the candidate to reject an inaccessible custody socket" >&2
  exit 1
else
  test "$?" -eq 78
fi
test "$(jq '[.custody[] | select(.status=="configuration_error")] | length' <<<"$output")" -eq 3

docker exec "$fixture" chown "$runtime_uid" "$socket"
output=$(probe)
test "$(jq '[.custody[] | select(.status=="healthy")] | length' <<<"$output")" -eq 3

docker stop "$fixture" >/dev/null
output=$(probe)
test "$(jq '[.custody[] | select(.status=="unavailable")] | length' <<<"$output")" -eq 3

printf 'Custody runtime checks passed as UID %s\n' "$runtime_uid"
