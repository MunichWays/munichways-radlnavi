#!/usr/bin/env bash
# One-time setup of the public bucket for the #57 rating map
# (cloudbuild-tiles.yaml): gs://munichways-radlnavi-prod-tiles in europe-west3,
# readable by anyone, with CORS for range requests (PMTiles) from any site,
# writable by the Cloud Build service account. Safe to run again.
set -euo pipefail

PROJECT=munichways-radlnavi-prod
BUCKET=gs://$PROJECT-tiles
BUILD_SA=radlnavi-build@$PROJECT.iam.gserviceaccount.com

if ! gcloud storage buckets describe "$BUCKET" --project="$PROJECT" > /dev/null 2>&1; then
  gcloud storage buckets create "$BUCKET" --project="$PROJECT" \
    --location=europe-west3 --uniform-bucket-level-access
fi

cors="$(mktemp)"
trap 'rm -f "$cors"' EXIT
cat > "$cors" <<'JSON'
[{"origin": ["*"], "method": ["GET", "HEAD"],
  "responseHeader": ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges",
                     "ETag", "Range", "If-Match", "Cache-Control"],
  "maxAgeSeconds": 3600}]
JSON
gcloud storage buckets update "$BUCKET" --project="$PROJECT" --cors-file="$cors"
gcloud storage buckets add-iam-policy-binding "$BUCKET" --project="$PROJECT" \
  --member=allUsers --role=roles/storage.objectViewer > /dev/null
gcloud storage buckets add-iam-policy-binding "$BUCKET" --project="$PROJECT" \
  --member="serviceAccount:$BUILD_SA" --role=roles/storage.objectAdmin > /dev/null
echo "$BUCKET ready: https://storage.googleapis.com/$PROJECT-tiles/cycling-rating.pmtiles"
