ARG OSRM_IMAGE=ghcr.io/project-osrm/osrm-backend:v26.6.5-debian
ARG MAP_SOURCE=download

FROM alpine:latest AS download

ARG REGION="europe/germany/bayern/oberbayern/oberbayern"
ARG MAP_SNAPSHOT=local

RUN mkdir /data && printf '%s' "$MAP_SNAPSHOT" > /data/snapshot && printf '%s' "$REGION" > /data/region && \
    wget "https://download.geofabrik.de/${REGION}-latest.osm.pbf" -O /data/map.osm.pbf

# Build this stage once and supply its image as MAP_SOURCE to both profiles.
FROM ${MAP_SOURCE} AS map

FROM python:3.12-alpine AS discovery-data
ARG ROUTING_PROFILE=bike
ARG V20_SNAPSHOT=local
COPY build_secret_tips.py /build_secret_tips.py
RUN printf '%s\n' "$V20_SNAPSHOT" > /v20-snapshot && \
    if [ "$ROUTING_PROFILE" = discovery ]; then \
      python /build_secret_tips.py --output /secret_tips.lua; \
    else printf 'return {}\n' > /secret_tips.lua; fi

# #57 comparison builds: sidepaths, tram rails and bus routes per way for the
# formula test profile. Production (use) gets an empty table and never reads it.
# pyosmium needs libexpat, which the slim image lacks.
FROM python:3.12-slim AS rating-context
ARG RADLNAVI_CLASS_BICYCLE
COPY cycling_rating.lua rating_report.py /build/
RUN --mount=type=bind,from=map,source=/data,target=/map \
    mkdir /out && \
    if [ "$RADLNAVI_CLASS_BICYCLE" = formula ]; then \
      apt-get update && apt-get install -y --no-install-recommends libexpat1 && \
      rm -rf /var/lib/apt/lists/* && \
      pip install --no-cache-dir lupa==2.6 osmium==3.7.0 && \
      python /build/rating_report.py /map/map.osm.pbf --bbox all --context-only --out /out; \
    else printf 'return {}\n' > /out/cycling_context.lua; fi

# #57 rating map: every coloured way of the map as one PMTiles file plus
# cycling-rating.json (rules version, OSM timestamp, km per colour), built by
# cloudbuild-tiles.yaml with --target=tiles --output. Not part of the routing image.
FROM python:3.12-slim AS rating-tiles
ARG TIPPECANOE_VERSION=2.79.0
RUN apt-get update && \
    apt-get install -y --no-install-recommends build-essential git libsqlite3-dev zlib1g-dev libexpat1 && \
    rm -rf /var/lib/apt/lists/* && \
    git clone -q --depth 1 --branch "$TIPPECANOE_VERSION" https://github.com/felt/tippecanoe /tippecanoe && \
    make -C /tippecanoe -j"$(nproc)" tippecanoe && \
    pip install --no-cache-dir lupa==2.6 osmium==3.7.0
COPY cycling_rating.lua rating_report.py /build/
RUN --mount=type=bind,from=map,source=/data,target=/map \
    python /build/rating_report.py /map/map.osm.pbf --bbox all --tiles --out /work && \
    mkdir /out && mv /work/cycling-rating.json /work/cycling-rating-ways.sqlite /out/ && \
    /tippecanoe/tippecanoe -q -o /out/cycling-rating.pmtiles -l cycling_rating -Z10 -z14 \
      -n "MunichWays Radbewertung" --attribution "© OpenStreetMap contributors, MunichWays" \
      --maximum-tile-bytes=1048576 --drop-densest-as-needed /work/cycling-rating.geojsonl && \
    rm -rf /work

FROM scratch AS tiles
COPY --from=rating-tiles /out/ /

FROM ${OSRM_IMAGE} AS builder

ARG RADLNAVI_ROUTING_DATE
ARG ROUTING_PROFILE=bike
ARG BUILD_THREADS=2
# Comparison builds only (#57): use (empty = default) | ignore | formula.
ARG RADLNAVI_CLASS_BICYCLE
ENV RADLNAVI_ROUTING_DATE=$RADLNAVI_ROUTING_DATE
ENV RADLNAVI_CLASS_BICYCLE=$RADLNAVI_CLASS_BICYCLE
ENV TZ=Europe/Berlin

COPY --from=map /data/map.osm.pbf /data/map.osm.pbf
COPY bike.lua /opt/bike.lua
COPY direct.lua /opt/direct.lua
COPY discovery.lua /opt/discovery.lua
COPY --from=discovery-data /secret_tips.lua /opt/secret_tips.lua
COPY conditional_access.lua /opt/conditional_access.lua
COPY guidance_way_type.lua /opt/guidance_way_type.lua
COPY cycling_attributes.lua /opt/cycling_attributes.lua
COPY cycling_rating.lua /opt/cycling_rating.lua
COPY --from=rating-context /out/cycling_context.lua /opt/cycling_context.lua
RUN test "$ROUTING_PROFILE" = bike -o "$ROUTING_PROFILE" = direct -o "$ROUTING_PROFILE" = discovery && \
    cp /opt/secret_tips.lua /data/secret_tips.lua && \
    sha256sum /data/map.osm.pbf > /data/map.sha256 && \
    osrm-extract --threads ${BUILD_THREADS} -p /opt/${ROUTING_PROFILE}.lua /data/map.osm.pbf
RUN osrm-partition --threads ${BUILD_THREADS} /data/map.osm.pbf
RUN osrm-customize --threads ${BUILD_THREADS} /data/map.osm.pbf

FROM ${OSRM_IMAGE}

ARG VERSION="local"
LABEL org.opencontainers.image.revision=$VERSION

COPY --from=builder /data /data

ENV PORT=8080
# OSRM_MMAP=1 maps the graph instead of loading it (#55): ready in ~1 s instead
# of ~40 s for Bayern, data is read when a route needs it, far less memory.
ENV OSRM_MMAP=0

CMD ["sh", "-c", "exec osrm-routed --algorithm mld --port 8080 --mmap=${OSRM_MMAP} /data/map.osrm"]
