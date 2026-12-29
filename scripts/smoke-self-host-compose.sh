#!/usr/bin/env bash
# Run only against a disposable Compose project.
set -euo pipefail

: "${COMPOSE_PROJECT_NAME:?select a disposable Compose project}"
: "${SOURCE_COMMIT:?set the expected application revision}"
compose=(docker compose -f docker-compose.self-host.yml)

"${compose[@]}" up -d --no-build --wait --wait-timeout 180
test "$(docker inspect -f '{{.State.ExitCode}}' "$("${compose[@]}" ps -aq migrate)")" = 0

# Exercise a real image operation through the architecture-specific Sharp addon.
"${compose[@]}" exec -T web node --input-type=module -e '
  import sharp from "sharp";
  await sharp({create:{width:2,height:2,channels:3,background:"red"}}).png().toBuffer();
'

curl -fsS -H 'Accept: application/json' http://127.0.0.1:3080/healthcheck |
  node -e '
    const expected = {
      status: "ok", deploymentMode: "self-hosted", publisherBackend: "internal",
      nostrReadBackend: "internal", sourceCommit: process.env.SOURCE_COMMIT,
    };
    const body = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    for (const [key, value] of Object.entries(expected)) {
      if (body[key] !== value) throw new Error(`${key}: expected ${value}, got ${body[key]}`);
    }
    console.log(expected);
  '

"${compose[@]}" exec -T worker wget -q -O /dev/null http://127.0.0.1:3011/healthcheck
for service in web worker; do
  test "$("${compose[@]}" exec -T "$service" id -u)" != 0
done
for service in postgres redis worker; do
  test -z "$(docker inspect -f '{{range .HostConfig.PortBindings}}{{.}}{{end}}' "$("${compose[@]}" ps -q "$service")")"
done
test "$(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{$p}}={{range $b}}{{.HostIp}}:{{.HostPort}}{{end}}{{end}}' "$("${compose[@]}" ps -q web)")" = 3000/tcp=127.0.0.1:3080
