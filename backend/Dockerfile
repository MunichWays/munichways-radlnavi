# Releases build on the "geo-base" image (cloudbuild-geo.yaml): the Python
# environment plus geo.db. Its layers are reused byte for byte, so a release
# neither downloads Geofabrik nor uploads the ~1 GB database again. Without
# GEO_BASE the base, including the database, is built here (local builds).
ARG GEO_BASE=geo-base
# The shared map image (cloudbuild-map.yaml, /data/map.osm.pbf); without it the
# extract is downloaded here.
ARG MAP_SOURCE=map-download

FROM alpine:latest AS map-download
ARG GEO_REGION="europe/germany/bayern/oberbayern/oberbayern"
RUN mkdir /data && printf 'local' > /data/snapshot && printf '%s' "$GEO_REGION" > /data/region && \
    wget "https://download.geofabrik.de/${GEO_REGION}-latest.osm.pbf" -O /data/map.osm.pbf

FROM ${MAP_SOURCE} AS map

FROM python:3.12.2-bookworm AS python-env

RUN apt-get clean && apt-get update && \
    apt-get install -y libosmium-dev cmake

WORKDIR /opt/app

COPY poetry.lock poetry.lock
COPY poetry.toml poetry.toml
COPY pyproject.toml pyproject.toml
RUN pip install poetry
RUN poetry install && \
    sha256sum poetry.lock poetry.toml pyproject.toml > /opt/app/deps.sha256

FROM python-env AS geo-build

ARG GEO_SNAPSHOT=local

RUN mkdir geo
COPY src/geo_store.py src/geo_store.py
COPY --from=map /data/ /tmp/map/

WORKDIR /opt/app/src
RUN poetry run python geo_store.py /tmp/map/map.osm.pbf && \
    chmod 0444 ../geo/geo.db && \
    printf 'region=%s\nmap_snapshot=%s\nsnapshot=%s\nbuilt=%s\n' "$(cat /tmp/map/region 2>/dev/null)" "$(cat /tmp/map/snapshot)" "$GEO_SNAPSHOT" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > ../geo/geo-source.txt && \
    rm -rf /tmp/map

FROM python-env AS geo-base
COPY --from=geo-build /opt/app/geo/geo.db /opt/app/geo/geo-source.txt /opt/app/geo/

FROM ${GEO_BASE}

ARG OSRM_BACKEND_URL="https://routing.radlnavi.de"
ARG VERSION="local"
ARG COMMIT=""
ENV OSRM_BACKEND_URL=${OSRM_BACKEND_URL}
ENV APP_VERSION=${VERSION}
ENV APP_COMMIT=${COMMIT}
ENV OSRM_VERSION=26.6.5
LABEL org.opencontainers.image.revision=$VERSION

WORKDIR /opt/app

# Dependencies changed since the base image was built: install them on top.
COPY poetry.lock poetry.toml pyproject.toml /opt/app/
RUN sha256sum --check --status /opt/app/deps.sha256 || poetry install

RUN test -s /opt/app/geo/geo.db && cat /opt/app/geo/geo-source.txt

# #321: way ratings (cloudbuild-api.yaml fetches them; locally only the README).
COPY ratings/ /opt/app/ratings/

COPY src/app.py src/route_analysis.py src/cycling_attributes.py src/direct_proxy.py src/endpoint_access.py src/endpoint_routes.py src/shared_routes.py src/big_junctions.py src/junction_sequences.py src/big_junctions.json src/__init__.py /opt/app/src/

# Validate the actual packaged catalog, including optional sequence imports.
RUN /opt/app/.venv/bin/python -c "from src.big_junctions import catalog; catalog()"

ENV PORT 8000

CMD ["/bin/sh", "-c", "exec /opt/app/.venv/bin/python -m uvicorn src.app:app --host=0.0.0.0 --port=\"$PORT\""]
