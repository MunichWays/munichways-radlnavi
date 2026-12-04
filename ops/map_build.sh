#!/usr/bin/env bash
# Map, geo database and routing builds for one map region (#55).
#
#   MAP_REGION=oberbayern|bayern  COMMIT_SHA=<sha>
#   DO_MAP DO_GEO DO_STANDARD DO_API DO_DIRECT DO_DISCOVERY = true|false
#
# Order: map -> (geo || standard routing) -> API -> (direct || discovery).
# Oberbayern deploys the production services; the API is only deployed by the
# backend workflow, and Direct/Discovery only if production has them enabled.
# Bayern deploys the separate test services munichways-radlnavi-bayern-*.
set -euo pipefail

: "${MAP_REGION:?}" "${COMMIT_SHA:?}"
PROJECT=munichways-radlnavi-prod
LOCATION=europe-west3
PROD_API=https://api.radlnavi.munichways.de
LOGS="$(mktemp -d)"

case "$MAP_REGION" in
  oberbayern)
    prefix=munichways-radlnavi; suffix=''
    routing_memory=2Gi; routing_cpu=1; api_memory=1Gi; api_env=gen1
    routing_timeout=30; request_timeout=60; osrm_mmap=0
    routing_machine=(); geo_machine=(); routing_region=$LOCATION; timeout=3600s ;;
  bayern)
    # Separate test services; measurements in issue #55.
    prefix=munichways-radlnavi-bayern; suffix=-bayern
    # Graph mapped instead of loaded (#55): ~1.2 GiB used; the first reads
    # after a start need the second CPU.
    routing_memory=2Gi; routing_cpu=2; api_memory=2Gi; osrm_mmap=1
    # The 11.4 GB geo.db is read lazily from the image; gen2 reads it faster.
    api_env=gen2
    # Safety margin: the first route after a start can take ~15 s.
    routing_timeout=90; request_timeout=150
    routing_machine=(--machine-type=e2-highcpu-32 --disk-size=200)
    # Cloud Build allows e2-highcpu-32 only in the global region for this
    # project (quota); images and services stay in europe-west3.
    routing_region=global
    geo_machine=(--machine-type=e2-highcpu-8 --disk-size=200)
    timeout=7200s ;;
  *) echo "Unknown MAP_REGION '$MAP_REGION'" >&2; exit 1 ;;
esac

# Cloud Build rejects substitutions a config does not use: pass only these.
# An empty suffix is the configs' default, so Oberbayern passes a no-op instead.
images="_IMAGE_SUFFIX=$suffix"
[ -n "$suffix" ] || images="_REPOSITORY=radlnavi"
sizes="_ROUTING_MEMORY=$routing_memory,_ROUTING_CPU=$routing_cpu,_API_MEMORY=$api_memory,_OSRM_MMAP=$osrm_mmap"
timeouts="_ROUTING_TIMEOUT=$routing_timeout,_REQUEST_TIMEOUT=$request_timeout,_API_EXECUTION_ENV=$api_env"

# submit <name> <config> <substitutions> [gcloud flags...]: one Cloud Build in
# $BUILD_REGION (default europe-west3), output kept in $LOGS/<name>.log and
# shown on failure.
submit() {
  local name=$1 config=$2 substitutions=$3; shift 3
  local start=$SECONDS
  echo "::group::$MAP_REGION $name started"; echo "::endgroup::"
  if gcloud builds submit --no-source --project="$PROJECT" --region="${BUILD_REGION:-$LOCATION}" \
      --config="$config" --timeout="$timeout" "$@" \
      --substitutions="COMMIT_SHA=$COMMIT_SHA,$substitutions" > "$LOGS/$name.log" 2>&1; then
    echo "$MAP_REGION $name: ok in $(( (SECONDS - start) / 60 )) min"
  else
    echo "::error::$MAP_REGION $name failed after $(( (SECONDS - start) / 60 )) min"
    tail -n 80 "$LOGS/$name.log"
    return 1
  fi
}

# Run the given "name" functions in parallel; fail if any fails.
parallel() {
  local pids=() failed=0
  for task in "$@"; do "$task" & pids+=($!); done
  for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
  return $failed
}

map() { submit map cloudbuild-map.yaml "_MAP_REGION=$MAP_REGION"; }
geo() { submit geo cloudbuild-geo.yaml "_MAP_REGION=$MAP_REGION" "${geo_machine[@]}"; }
standard() {
  BUILD_REGION=$routing_region submit standard-routing routing/cloudbuild.yaml \
    "_MAP_REGION=$MAP_REGION,_ROUTING_SERVICE=$prefix-routing,_API_SERVICE=$prefix-api,$images,_ROUTING_MEMORY=$routing_memory,_ROUTING_CPU=$routing_cpu,_REQUEST_TIMEOUT=$request_timeout,_OSRM_MMAP=$osrm_mmap" \
    "${routing_machine[@]}"
}
api() {
  submit api cloudbuild-api.yaml \
    "_MAP_REGION=$MAP_REGION,_ROUTING_SERVICE=$prefix-routing,_API_SERVICE=$prefix-api,_DIRECT_API_SERVICE=$prefix-direct-api,_DISCOVERY_API_SERVICE=$prefix-discovery-api,_FRONTEND_SERVICE=$prefix-frontend,$images,_API_MEMORY=$api_memory,$timeouts"
}
direct() {
  BUILD_REGION=$routing_region submit direct cloudbuild-direct.yaml \
    "_ROUTING_SERVICE=$prefix-routing,_API_SERVICE=$prefix-api,_DIRECT_ROUTING_SERVICE=$prefix-direct-routing,_DIRECT_API_SERVICE=$prefix-direct-api,$images,$sizes,$timeouts" \
    "${routing_machine[@]}"
}
discovery() {
  BUILD_REGION=$routing_region submit discovery cloudbuild-discovery.yaml \
    "_ROUTING_SERVICE=$prefix-routing,_API_SERVICE=$prefix-api,_DISCOVERY_ROUTING_SERVICE=$prefix-discovery-routing,_DISCOVERY_API_SERVICE=$prefix-discovery-api,$images,$sizes,$timeouts" \
    "${routing_machine[@]}"
}

if [ "$MAP_REGION" = oberbayern ]; then
  if [ "${DO_API:-false}" = true ]; then
    echo "::warning::The production API is deployed by the backend workflow; skipped."
    DO_API=false
  fi
  if [ "${DO_DIRECT:-false}" = true ] && [ "$(python3 backend/check_direct_enabled.py --base-url=$PROD_API)" != true ]; then
    echo "Direct is not enabled in production; skipped."; DO_DIRECT=false
  fi
  if [ "${DO_DISCOVERY:-false}" = true ] && [ "$(python3 backend/check_discovery_enabled.py --base-url=$PROD_API)" != true ]; then
    echo "Discovery is not enabled in production; skipped."; DO_DISCOVERY=false
  fi
fi

step=()
[ "${DO_MAP:-false}" = true ] && map
[ "${DO_GEO:-false}" = true ] && step+=(geo)
[ "${DO_STANDARD:-false}" = true ] && step+=(standard)
[ ${#step[@]} -gt 0 ] && parallel "${step[@]}"
[ "${DO_API:-false}" = true ] && api
step=()
[ "${DO_DIRECT:-false}" = true ] && step+=(direct)
[ "${DO_DISCOVERY:-false}" = true ] && step+=(discovery)
[ ${#step[@]} -gt 0 ] && parallel "${step[@]}"
echo "$MAP_REGION: done"
