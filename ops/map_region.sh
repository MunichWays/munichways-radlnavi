#!/bin/sh
# Map region key (#55) -> Geofabrik extract path. Used by the Cloud Build
# configs, so every build agrees on what "oberbayern" and "bayern" mean.
case "$1" in
  oberbayern) echo "europe/germany/bayern/oberbayern/oberbayern" ;;
  bayern) echo "europe/germany/bayern" ;;
  *) echo "Unknown map region '$1' (expected oberbayern or bayern)" >&2; exit 1 ;;
esac
