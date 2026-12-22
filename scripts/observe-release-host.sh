#!/bin/bash
# Install as a root-owned, read-only forced SSH command. Never run candidate code here.
set -euo pipefail

export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset DOCKER_HOST DOCKER_CONTEXT

applications=$(/usr/bin/docker exec coolify php artisan tinker --execute='
  $result = [];
  foreach (["staging"=>"ycwockksogkgk00cckgog80k","production"=>"gks4ws0oc0ckswosowcs80cg"] as $stage => $uuid) {
    $app = App\Models\Application::whereUuid($uuid)->firstOrFail();
    $queue = App\Models\ApplicationDeploymentQueue::where("application_id",$app->id);
    $last = $queue->clone()->latest("id")->firstOrFail(["commit","status","deployment_uuid"]);
    $result[$stage] = [
      "source"=>$app->git_repository,"branch"=>$app->git_branch,"selector"=>$app->git_commit_sha,
      "health"=>$app->status,"autoDeploy"=>$app->settings->is_auto_deploy_enabled,
      "previews"=>$app->settings->is_preview_deployments_enabled,
      "active"=>$queue->clone()->whereNotIn("status",["finished","failed","cancelled-by-user"])->count(),
      "deployment"=>$last->deployment_uuid,"revision"=>$last->commit,"status"=>$last->status,
    ];
  }
  echo json_encode($result, JSON_THROW_ON_ERROR).PHP_EOL;
')

stage_prefix=ycwockksogkgk00cckgog80k
mapfile -t containers < <(/usr/bin/docker ps --filter "name=^/${stage_prefix}-" --format '{{.ID}}')
[[ ${#containers[@]} == 1 && ${containers[0]} =~ ^[0-9a-f]{12}$ ]]
container=$(/usr/bin/docker inspect --format   '{"containerId":{{json .Id}},"tag":{{json .Config.Image}},"image":{{json .Image}},"restarts":{{json .RestartCount}},"health":{{json .State.Health.Status}},"startedAt":{{json .State.StartedAt}},"oom":{{json .State.OOMKilled}}}'   "${containers[0]}")
processes=$(/usr/bin/docker top "${containers[0]}" | awk '
  /build\/server\.js/ { web++ }
  /build\/worker\.js/ { worker++ }
  END { printf "%d %d", web, worker }
')
logs=$(/usr/bin/docker logs --tail 2000 "${containers[0]}" 2>&1 | awk '
  tolower($0) ~ /unhandled.{0,30}rejection|\[start\].*exited|fatal error|out of memory|uncaught exception|error: p[0-9][0-9][0-9][0-9]|migration failed/ { errors++ }
  END { printf "%d", errors }
')
read -r web worker <<< "$processes"
/usr/bin/jq -cen --argjson apps "$applications" --argjson runtime "$container"   --argjson web "$web" --argjson worker "$worker" --argjson errors "$logs"   '$apps + {runtime: ($runtime + {web: $web, worker: $worker, errors: $errors})}'
