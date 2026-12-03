#!/bin/sh
# Prints <image>@<digest> of <image>:latest, or nothing if it does not exist.
# Builds pin the digest, so all stages of one build use the same image.
digest="$(gcloud artifacts docker images describe "$1:latest" \
  --format='value(image_summary.digest)' 2>/dev/null || true)"
if [ -n "$digest" ]; then printf '%s@%s' "$1" "$digest"; fi
