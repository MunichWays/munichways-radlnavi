FROM node:18.16-buster AS map-builder

ARG BACKEND_URL="https://backend.radlnavi.de"
ARG VERSION="local"
ARG COMMIT=""
ARG REGION="europe/germany/bayern/oberbayern/oberbayern"

COPY package.json package.json
COPY package-lock.json package-lock.json
COPY tsconfig.json tsconfig.json
COPY build_junction_review.mjs build_junction_review.mjs

RUN npm install --verbose --force

COPY public public
COPY make_region.mjs make_region.mjs

# Routing area for the app (/region.json). The class:bicycle overlay
# /layers/munichways is gone: ratings come from the rating map tiles (#57).
RUN wget "https://download.geofabrik.de/${REGION}.poly" -O ./map.poly
RUN node make_region.mjs ./map.poly

FROM node:18.16-buster AS street-details-builder
WORKDIR /data
COPY build_street_details.mjs build_route_files.mjs street-details-source.json ./
ARG STREET_DETAILS_BUILD_ID=local
RUN echo "V20 refresh: $STREET_DETAILS_BUILD_ID" && node build_street_details.mjs && node build_route_files.mjs

FROM map-builder AS app-builder

ARG BACKEND_URL="https://backend.radlnavi.de"
ARG VERSION="local"
ARG COMMIT=""
# Nominatim preference area for stop search; empty keeps the Munich default (#55).
ARG SEARCH_VIEWBOX=""

COPY src src

RUN GENERATE_SOURCEMAP=false REACT_APP_BACKEND_URL="$BACKEND_URL" REACT_APP_VERSION="$VERSION" REACT_APP_COMMIT="$COMMIT" REACT_APP_SEARCH_VIEWBOX="$SEARCH_VIEWBOX" npm run build

FROM ubuntu/nginx

ARG VERSION="local"
LABEL org.opencontainers.image.revision=$VERSION

ENV PORT 80

COPY --from=street-details-builder /data/public/street-details /var/www/html/street-details
COPY --from=street-details-builder /data/public/strecken /var/www/html/strecken
COPY --from=app-builder build /var/www/html
COPY nginx-route-sharing.conf /etc/nginx/nginx.conf

EXPOSE 80

CMD ["nginx","-g","daemon off;"]
