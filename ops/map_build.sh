#!/usr/bin/env bash
# Map, geo database and routing builds for one target (#55).
#
#   TARGET=produktion|bayern-test|formel-test  COMMIT_SHA=<sha>
#   DO_MAP DO_GEO DO_STANDARD DO_TILES DO_API DO_DIRECT DO_DISCOVERY = true|false
#
# Order: map -> ((rating map -> geo) || standard routing) -> API -> (direct || discovery).
# The rating map (#57, cloudbuild-tiles.yaml) goes to gs://<project>-tiles as
# cycling-rating<suffix>.pmtiles.
# produktion builds the map region in ops/production-region into the
# production services; the API is only deployed by the backend workflow, and
# Direct/Discovery only if production has them enabled. bayern-test builds
# Bayern into the separate test services munichways-radlnavi-bayern-*,
# formel-test the #57 comparison services munichways-radlnavi-formel-*.
# Settings per target and map region: ops/build_target.sh.
set -euo pipefail

: "${TARGET:?}" "${COMMIT_SHA:?}"
PROJECT=munichways-radlnavi-prod
LOCATION=europe-west3
PROD_API=https://api.radlnavi.munichways.de
LOGS="$(mktemp -d)"

source "$(dirname "$0")/build_target.sh"

# Cloud Build rejects substitutions a config does not use: pass only these.
# An empty suffix is the configs' default, so production passes a no-op instead.
images="_IMAGE_SUFFIX=$suffix"
[ -n "$suffix" ] || images="_REPOSITORY=radlnavi"
sizes="_ROUTING_MEMORY=$routing_memory,_ROUTING_CPU=$routing_cpu,_API_MEMORY=$api_memory,_OSRM_MMAP=$osrm_mmap"
# #57 comparison services: Standard routing without class:bicycle.
rating=''
[ -z "$class_bicycle" ] || rating=",_CLASS_BICYCLE=$class_bicycle"
timeouts="_ROUTING_TIMEOUT=$routing_timeout,_REQUEST_TIMEOUT=$request_timeout,_API_EXECUTION_ENV=$api_env"

# submit <name> <config> <substitutions> [gcloud flags...]: one Cloud Build in
# $BUILD_REGION (default europe-west3), output kept in $LOGS/<name>.log and
# shown on failure.
submit() {
  local name=$1 config=$2 substitutions=$3; shift 3
  local start=$SECONDS
  echo "::group::$TARGET ($MAP_REGION) $name started"; echo "::endgroup::"
  if gcloud builds submit --no-source --project="$PROJECT" --region="${BUILD_REGION:-$LOCATION}" \
      --config="$config" --timeout="$timeout" "$@" \
      --substitutions="COMMIT_SHA=$COMMIT_SHA,$substitutions" > "$LOGS/$name.log" 2>&1; then
    echo "$TARGET ($MAP_REGION) $name: ok in $(( (SECONDS - start) / 60 )) min"
  else
    echo "::error::$TARGET ($MAP_REGION) $name failed after $(( (SECONDS - start) / 60 )) min"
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
tiles() {
  submit rating-map cloudbuild-tiles.yaml "_MAP_REGION=$MAP_REGION,_TILES_NAME=cycling-rating$suffix" \
    "${tiles_machine[@]}"
}
# The project's Cloud Build quota in europe-west3 runs only one e2-highcpu-8
# build at a time. Submitted together, the rating map (~20 min) sometimes
# waited for geo (~70 min) and expired in the queue after 60 min. So one after
# the other, the short one first; geo is built even if the rating map fails.
tiles_then_geo() {
  local failed=0
  if [ "${DO_TILES:-false}" = true ]; then tiles || failed=1; fi
  if [ "${DO_GEO:-false}" = true ]; then geo || failed=1; fi
  return $failed
}
standard() {
  BUILD_REGION=$routing_region submit standard-routing routing/cloudbuild.yaml \
    "_MAP_REGION=$MAP_REGION,_ROUTING_SERVICE=$prefix-routing,_API_SERVICE=$prefix-api,$images,_ROUTING_MEMORY=$routing_memory,_ROUTING_CPU=$routing_cpu,_REQUEST_TIMEOUT=$request_timeout,_OSRM_MMAP=$osrm_mmap$rating" \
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

if [ "$TARGET" = produktion ]; then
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
if [ "${DO_TILES:-false}" = true ] || [ "${DO_GEO:-false}" = true ]; then step+=(tiles_then_geo); fi
[ "${DO_STANDARD:-false}" = true ] && step+=(standard)
[ ${#step[@]} -gt 0 ] && parallel "${step[@]}"
[ "${DO_API:-false}" = true ] && api
step=()
[ "${DO_DIRECT:-false}" = true ] && step+=(direct)
[ "${DO_DISCOVERY:-false}" = true ] && step+=(discovery)
[ ${#step[@]} -gt 0 ] && parallel "${step[@]}"
echo "$TARGET ($MAP_REGION): done"
