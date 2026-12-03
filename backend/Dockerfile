# The geo database is built in its own stage and published as the small "geo"
# image (cloudbuild-geo.yaml). Releases pass that image as GEO_SOURCE and skip
# the Geofabrik download; without GEO_SOURCE the database is built here.
ARG GEO_SOURCE=geo-data

FROM python:3.12.2-bookworm AS python-env

RUN apt-get clean && apt-get update && \
    apt-get install -y libosmium-dev cmake

WORKDIR /opt/app

COPY poetry.lock poetry.lock
COPY poetry.toml poetry.toml
COPY pyproject.toml pyproject.toml
RUN pip install poetry
RUN poetry install

FROM python-env AS geo-build

ARG GEO_REGION="europe/germany/bayern/oberbayern/oberbayern"
ARG GEO_SNAPSHOT=local

RUN mkdir geo
COPY src/geo_store.py src/geo_store.py

WORKDIR /opt/app/src
RUN wget "https://download.geofabrik.de/${GEO_REGION}-latest.osm.pbf" -O ../geo/map.osm.pbf && \
    poetry run python geo_store.py ../geo/map.osm.pbf && \
    chmod 0444 ../geo/geo.db && \
    rm ../geo/map.osm.pbf && \
    printf 'region=%s\nsnapshot=%s\nbuilt=%s\n' "$GEO_REGION" "$GEO_SNAPSHOT" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > ../geo/geo-source.txt

# Data-only image: only the files the API reads.
FROM scratch AS geo-data
COPY --from=geo-build /opt/app/geo/geo.db /opt/app/geo/geo-source.txt /opt/app/geo/

FROM ${GEO_SOURCE} AS geo

FROM python-env

ARG OSRM_BACKEND_URL="https://routing.radlnavi.de"
ARG VERSION="local"
ARG COMMIT=""
ENV OSRM_BACKEND_URL=${OSRM_BACKEND_URL}
ENV APP_VERSION=${VERSION}
ENV APP_COMMIT=${COMMIT}
ENV OSRM_VERSION=26.6.5
LABEL org.opencontainers.image.revision=$VERSION

COPY --from=geo /opt/app/geo/ /opt/app/geo/
RUN test -s /opt/app/geo/geo.db && cat /opt/app/geo/geo-source.txt

COPY src/app.py src/route_analysis.py src/cycling_attributes.py src/direct_proxy.py src/endpoint_access.py src/endpoint_routes.py src/shared_routes.py src/big_junctions.py src/junction_sequences.py src/big_junctions.json src/__init__.py /opt/app/src/

WORKDIR /opt/app

# Validate the actual packaged catalog, including optional sequence imports.
RUN /opt/app/.venv/bin/python -c "from src.big_junctions import catalog; catalog()"

ENV PORT 8000

CMD ["/bin/sh", "-c", "exec /opt/app/.venv/bin/python -m uvicorn src.app:app --host=0.0.0.0 --port=\"$PORT\""]
