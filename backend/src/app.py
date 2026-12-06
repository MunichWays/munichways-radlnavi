from __future__ import annotations

import logging
import os
import sqlite3
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from threading import Event, Lock, Thread, local
from dataclasses import dataclass, field
from json import dumps, loads
from math import floor, isfinite
from time import monotonic, perf_counter
from typing import List, Optional, Literal

from pydantic import BaseModel, model_validator

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from geopy import distance
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.auth.exceptions import GoogleAuthError
from google.oauth2 import id_token
from requests import Response as RoutingResponse
from requests import Session
from requests.exceptions import RequestException, Timeout

from src.direct_proxy import DirectRouteProxy
from src.endpoint_access import bearing, deviation
from src.endpoint_routes import endpoint_route, start_heading
from src.big_junctions import add_guidance as add_big_junction_guidance
from src.shared_routes import router as shared_routes_router

from src.route_analysis import (
    AnalysisLeg,
    INTERESTING_TAGS,
    analysis_metadata,
    route_segments,
)

script_dir = os.path.dirname(os.path.abspath(__file__))
logger = logging.getLogger(__name__)


@dataclass
class Node(object):
    id: int
    lat: float
    lon: float
    tags: dict[str, str]

    @property
    def location(self) -> tuple[float, float]:
        return (self.lat, self.lon)

    @property
    def coord(self) -> tuple[float, float]:
        return (self.lon, self.lat)


@dataclass
class Way(object):
    id: int
    nodes: list[int]
    tags: dict[str, str]


def geo_region() -> str:
    """Geofabrik extract of the bundled geo.db, e.g. europe/germany/bayern."""
    try:
        with open(os.path.join(script_dir, "../geo/geo-source.txt"), encoding="utf-8") as source:
            for line in source:
                if line.startswith("region="):
                    return line.split("=", 1)[1].strip()
    except OSError:
        pass
    return ""


def warmup_routes(configured: str | None, region: str) -> tuple[str, ...]:
    """WARMUP_COORDINATES (routes separated by |), else by map region."""
    if configured:
        return tuple(route for route in configured.split("|") if route)
    return BAYERN_WARMUP if region == BAYERN_REGION else (MUNICH_WARMUP,)


def get_geo_store() -> sqlite3.Connection:
    geo_folder = os.path.join(script_dir, "../geo")
    geo_store_path = os.path.join(geo_folder, "geo.db")
    geo_store_exists = os.path.exists(geo_store_path)
    if not geo_store_exists:
        raise Exception(f"geo store '{geo_store_path}' does not exist!")
    else:
        db_con = sqlite3.connect(
            f"file:{geo_store_path}?mode=ro&nolock=1",
            uri=True,
            isolation_level="EXCLUSIVE",
        )
        return db_con


geo_store: Optional[sqlite3.Connection] = None
# #321: rating and source of every coloured way, from the weekly map build
# (routing/rating_report.py --tiles), as the RadlNavi map shows them. Without
# the file the comfort index uses class:bicycle only, as before.
RATING_WAYS_PATH = os.environ.get(
    "CYCLING_RATING_WAYS", os.path.join(script_dir, "../ratings/cycling-rating-ways.sqlite"))
rating_store: Optional[sqlite3.Connection] = None


def get_rating_store() -> Optional[sqlite3.Connection]:
    if not os.path.exists(RATING_WAYS_PATH):
        logger.info("No way ratings at %s: comfort index from class:bicycle only", RATING_WAYS_PATH)
        return None
    db_con = sqlite3.connect(f"file:{RATING_WAYS_PATH}?mode=ro&nolock=1", uri=True,
                             check_same_thread=False)
    meta = dict(db_con.execute("SELECT key, value FROM meta"))
    logger.info("Way ratings: rules %s, OSM %s", meta.get("rules_version"), meta.get("osm_timestamp"))
    return db_con
OSRM_BACKEND_URL = os.environ["OSRM_BACKEND_URL"]
OSRM_AUTH_AUDIENCE = os.environ.get("OSRM_AUTH_AUDIENCE")
ROUTING_VARIANT = os.environ.get("ROUTING_VARIANT", "standard")
DIRECT_API_URL = os.environ.get("DIRECT_API_URL")
PUBLIC_DIRECT_API_URL = os.environ.get("PUBLIC_DIRECT_API_URL")
DIRECT_API_AUTH_AUDIENCE = os.environ.get("DIRECT_API_AUTH_AUDIENCE")
DISCOVERY_API_URL = os.environ.get("DISCOVERY_API_URL")
PUBLIC_DISCOVERY_API_URL = os.environ.get("PUBLIC_DISCOVERY_API_URL")
DISCOVERY_API_AUTH_AUDIENCE = os.environ.get("DISCOVERY_API_AUTH_AUDIENCE")
discovery_proxy: Optional[DirectRouteProxy] = None
direct_proxy: Optional[DirectRouteProxy] = None
APP_VERSION = os.environ.get("APP_VERSION", "local")
APP_COMMIT = os.environ.get("APP_COMMIT", "")
ROUTING_VERSION = os.environ.get("ROUTING_VERSION", "unknown")
ROUTING_COMMIT = os.environ.get("ROUTING_COMMIT", "")
OSRM_VERSION = os.environ.get("OSRM_VERSION", "unknown")
# Seconds to wait for the routing service. A cold Bayern graph needs ~45 s to
# start (issue #55), so the Bayern services raise it; Oberbayern keeps 30 s.
ROUTING_TIMEOUT_SECONDS = float(os.environ.get("ROUTING_TIMEOUT_SECONDS", "30"))
# The route must not wait for the optional walking access at its ends: after
# this budget the plain bicycle route is answered. A large geo.db (Bayern) is
# read lazily from the image, so the first query in a new area can be slow.
ENDPOINT_BUDGET_SECONDS = float(os.environ.get("ENDPOINT_BUDGET_SECONDS", "2"))
# Short routes that start the routing service before the first real one.
# OSRM reads its mapped graph lazily: each route loads the graph of its own
# area. The Bayern services (whole state, issue #55) warm the large cities too.
MUNICH_WARMUP = "11.5755,48.1374;11.5650,48.1393"
BAYERN_WARMUP = (
    MUNICH_WARMUP,
    "11.0827,49.4456;11.0775,49.4540",  # Nuernberg Hbf -> Hauptmarkt
    "10.8940,48.3640;10.8970,48.3740",  # Augsburg Koenigsplatz -> Dom
    "12.0997,49.0119;12.0983,49.0196",  # Regensburg Hbf -> Dom
    "9.9353,49.8016;9.9320,49.7936",    # Wuerzburg Hbf -> Dom
)
BAYERN_REGION = "europe/germany/bayern"
WARMUP_INTERVAL_SECONDS = 60
# At most two warm-up routes at a time: routing keeps room for real routes.
WARMUP_PARALLEL = 2
WARMUP_ROUTES = warmup_routes(os.environ.get("WARMUP_COORDINATES"), geo_region())
ID_TOKEN_LIFETIME_SECONDS = 30 * 60

# One keep-alive session instead of a new TLS connection per routing request.
_routing_session = Session()
get = _routing_session.get

default_origins = [
    "http://localhost",
    "http://localhost:8000",
    "http://localhost:3000",
    "https://www.radlnavi.de",
    "https://radlnavi.de",
    "https://radlnavi.munichways.de",
]
origins = [
    origin.strip()
    for origin in os.environ.get("CORS_ORIGINS", ";".join(default_origins)).split(";")
    if origin.strip()
]


@asynccontextmanager
async def lifespan(_: FastAPI):
    global geo_store, rating_store, direct_proxy, discovery_proxy
    if ROUTING_VARIANT not in ("standard", "direct", "discovery"):
        raise ValueError("ROUTING_VARIANT must be standard, direct or discovery")
    geo_store = get_geo_store()
    try:
        rating_store = get_rating_store()
    except sqlite3.Error:
        # Optional data: a broken file must never stop the API.
        logger.exception("Way ratings unavailable: comfort index from class:bicycle only")
        rating_store = None
    if ROUTING_VARIANT == "standard" and DIRECT_API_URL:
        direct_proxy = DirectRouteProxy(DIRECT_API_URL, direct_auth_headers,
                                        timeout=ROUTING_TIMEOUT_SECONDS + 15)
    if ROUTING_VARIANT == "standard" and DISCOVERY_API_URL:
        discovery_proxy = DirectRouteProxy(DISCOVERY_API_URL, discovery_auth_headers, variant="discovery",
                                           timeout=ROUTING_TIMEOUT_SECONDS + 15)
    if os.environ.get("WARMUP_ON_START", "1") == "1":
        # The app's first request (e.g. /version) starts the routing service too.
        Thread(target=warm_routing, daemon=True).start()
    try:
        yield
    finally:
        if direct_proxy is not None:
            await direct_proxy.close()
            direct_proxy = None
        if discovery_proxy is not None:
            await discovery_proxy.close()
            discovery_proxy = None
        geo_store.close()
        geo_store = None
        if rating_store is not None:
            rating_store.close()
            rating_store = None


app = FastAPI(lifespan=lifespan)
app.include_router(shared_routes_router)

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["x-routing-variant", "x-direct-api-url", "x-discovery-api-url", "server-timing"],
)


@app.get("/route/v1/{profile}/{coordinates:path}")
async def osrm_route_proxy(
    request: Request, profile: str, coordinates: str
) -> Response:
    """Expose the private routing service through an OSRM-compatible API."""
    query_params = list(request.query_params.multi_items())
    instruction_guidance = request.headers.get('x-junction-guidance-version') == '3'
    sequence_guidance = request.headers.get('x-junction-guidance-version') in ('2', '3')
    variant = resolve_variant(request.query_params.get("variant"))
    if variant != ROUTING_VARIANT:
        return await forward_variant(variant,
            "GET", f"/route/v1/{profile}/{coordinates}", params=query_params,
            **({'sequence_guidance': True} if sequence_guidance else {}),
            **({'instruction_guidance': True} if instruction_guidance else {}),
        )
    query_params = [(key, value) for key, value in query_params if key != "variant"]
    comfort_requested = any(
        key == "comfort" and value.lower() == "true" for key, value in query_params
    )
    upstream_params = [(key, value) for key, value in query_params if key != "comfort"]
    original_annotations = next(
        (value for key, value in reversed(upstream_params) if key == "annotations"),
        None,
    )
    if comfort_requested and original_annotations != "true":
        upstream_params = [
            (key, value) for key, value in upstream_params if key != "annotations"
        ]
        requested_annotations = {
            annotation.strip()
            for annotation in (original_annotations or "").split(",")
            if annotation.strip() and annotation != "false"
        }
        requested_annotations.update(("nodes", "distance"))
        upstream_params.append(("annotations", ",".join(sorted(requested_annotations))))

    timings = {}
    response = get_endpoint_routing_response(profile, coordinates, upstream_params,
        **({'sequence_guidance': True} if sequence_guidance else {}),
        **({'instruction_guidance': True} if instruction_guidance else {}), timings=timings)
    headers = {"x-routing-variant": variant,
               "server-timing": ", ".join(f"{name};dur={value:.0f}" for name, value in timings.items())}
    if sum(timings.values()) > SLOW_ROUTE_MS:
        # Coordinate-free: durations and request shape only.
        logger.warning("Slow route: %s, bearings=%s, junction_guidance=%s",
                       headers["server-timing"], "bearings" in request.query_params,
                       request.query_params.get("junction_guidance") == "true")
    if variant == "standard" and response.status_code == 200:
        # Let clients start direct routing without queuing discovery behind
        # their subsequent comfort analysis. Never expose the internal proxy.
        # Empty explicitly withdraws a previously advertised public endpoint.
        headers["x-direct-api-url"] = PUBLIC_DIRECT_API_URL or ""
        headers["x-discovery-api-url"] = PUBLIC_DISCOVERY_API_URL or ""
    content_type = response.headers.get("content-type")
    if content_type:
        headers["content-type"] = content_type
    if not comfort_requested or response.status_code != 200:
        return Response(
            content=response.content,
            status_code=response.status_code,
            headers=headers,
        )

    try:
        payload = response.json()
        for route in payload.get("routes", []):
            try:
                analysis = analyze_route(
                    osrm_analysis_legs(route, payload.get("waypoints", []))
                )
                route["comfort"] = analysis["comfort"]
                route["comfortAnalysis"] = analysis["analysis"]
            except Exception:
                logger.exception(
                    "Could not add comfort information to routing response"
                )
            # Internal annotations must also be removed after analysis errors.
            if original_annotations != "true":
                keep = {
                    value.strip() for value in (original_annotations or "").split(",")
                } - {"", "false"}
                for leg in route.get("legs", []):
                    if not keep:
                        leg.pop("annotation", None)
                    elif "annotation" in leg:
                        leg["annotation"] = {
                            key: value
                            for key, value in leg["annotation"].items()
                            if key in keep
                            or (key == "metadata" and "datasources" in keep)
                        }
        return Response(
            content=dumps(payload, separators=(",", ":")),
            status_code=response.status_code,
            headers=headers,
        )
    except Exception:
        # Comfort data is optional metadata and must never make a valid route fail.
        logger.exception("Could not add comfort information to routing response")
        return Response(
            content=response.content,
            status_code=response.status_code,
            headers=headers,
        )


@app.get("/health")
async def health():
    return {"ok": True}


@app.get("/warmup", status_code=202)
async def warmup(variant: str | None = None):
    """Called when the app opens: start routing before the first route (#55).

    Answers after the warm-up: Cloud Run throttles the CPU of an instance
    without an open request, so a warm-up after the answer would stall.
    Callers do not wait for it.
    """
    selected = resolve_variant(variant)
    if selected != ROUTING_VARIANT:
        try:
            await forward_variant(selected, "GET", "/warmup")
        except HTTPException:
            pass  # Warming is best effort; the route request reports errors.
        return {"variant": selected}
    await run_in_threadpool(warm_routing_and_wait)
    return {"variant": selected}


@app.get("/routing_variants")
async def routing_variants():
    return {
        "default": ROUTING_VARIANT,
        "standard": {"available": ROUTING_VARIANT == "standard"},
        "discovery": {
            "available": ROUTING_VARIANT == "discovery" or bool(PUBLIC_DISCOVERY_API_URL or DISCOVERY_API_URL),
            "objective": "relaxed_cycling",
            "base_url": PUBLIC_DISCOVERY_API_URL,
        },
        "direct": {
            "available": ROUTING_VARIANT == "direct"
            or bool(PUBLIC_DIRECT_API_URL or DIRECT_API_URL),
            "objective": "fast_cycling",
            "base_url": PUBLIC_DIRECT_API_URL,
        },
    }


def resolve_variant(value):
    variant = value if value is not None else ROUTING_VARIANT
    if variant not in ("standard", "direct", "discovery"):
        raise HTTPException(400, "Unknown routing variant")
    if ROUTING_VARIANT != "standard" and variant != ROUTING_VARIANT:
        raise HTTPException(503, "Requested routing variant is not hosted by this service")
    return variant


async def forward_variant(variant, method, path, **kwargs):
    if variant == "direct":
        return await forward_direct(method, path, **kwargs)
    if variant != "discovery" or discovery_proxy is None:
        raise HTTPException(503, "Discovery routing is not configured")
    return await discovery_proxy.request(method, path, **kwargs)


def discovery_auth_headers():
    if not DISCOVERY_API_AUTH_AUDIENCE:
        return {}
    token = id_token.fetch_id_token(GoogleAuthRequest(), DISCOVERY_API_AUTH_AUDIENCE)
    return {"Authorization": f"Bearer {token}"}


async def forward_direct(method, path, **kwargs):
    if direct_proxy is None:
        raise HTTPException(503, "Direct routing is not configured")
    return await direct_proxy.request(method, path, **kwargs)


def direct_auth_headers():
    if not DIRECT_API_AUTH_AUDIENCE:
        return {}
    token = id_token.fetch_id_token(GoogleAuthRequest(), DIRECT_API_AUTH_AUDIENCE)
    return {"Authorization": f"Bearer {token}"}


@app.get("/version")
async def version():
    return {
        "backend": APP_VERSION,
        "backendCommit": APP_COMMIT,
        "routing": ROUTING_VERSION,
        "routingCommit": ROUTING_COMMIT,
        "osrm": OSRM_VERSION,
    }


_id_tokens: dict[str, tuple[float, str]] = {}


def cached_id_token(audience: str) -> str:
    """Identity tokens live one hour; reuse one instead of fetching per request."""
    cached = _id_tokens.get(audience)
    if cached and monotonic() - cached[0] < ID_TOKEN_LIFETIME_SECONDS:
        return cached[1]
    token = id_token.fetch_id_token(GoogleAuthRequest(), audience)
    _id_tokens[audience] = (monotonic(), token)
    return token


def routing_auth_headers() -> dict[str, str]:
    if not OSRM_AUTH_AUDIENCE:
        return {}

    return {"Authorization": f"Bearer {cached_id_token(OSRM_AUTH_AUDIENCE)}"}


_warmup_lock = Lock()
_last_warmup = None
# Set when no warm-up is running.
_warmup_done = Event()
_warmup_done.set()

# geo.db areas are read completely in the background after a route had to be
# answered without its walking access, so the next route there is complete.
# Own connection: sqlite connections stay in the thread that opened them.
_geo_warmer = ThreadPoolExecutor(max_workers=1, thread_name_prefix="geo-warm")
_geo_warm_local = local()
_geo_warm_pending: set[str] = set()
_geo_warm_lock = Lock()
GEO_WARM_QUEUE = 3


def _warm_area(profile, coordinates, params, original):
    try:
        db = getattr(_geo_warm_local, "db", None)
        if db is None:
            db = _geo_warm_local.db = get_geo_store()
        unavailable = RoutingResponse()
        unavailable.status_code = 503
        # Reads every walking-access page of both ends; no routing requests.
        endpoint_route(db, profile, coordinates, params, original,
                       lambda *_: unavailable, ROUTING_VARIANT)
    except Exception:  # Best effort: warming must never affect routing.
        logger.info("Background geo.db warm-up failed", exc_info=True)
    finally:
        with _geo_warm_lock:
            _geo_warm_pending.discard(coordinates)


def warm_area_later(profile, coordinates, params, original) -> bool:
    with _geo_warm_lock:
        if coordinates in _geo_warm_pending or len(_geo_warm_pending) >= GEO_WARM_QUEUE:
            return False
        _geo_warm_pending.add(coordinates)
    _geo_warmer.submit(_warm_area, profile, coordinates, params, original)
    return True


def _warm_route(coordinates):
    # Also the geo.db pages of the area, read lazily from the image.
    warm_area_later("bike", coordinates, [], {"code": "Ok"})
    try:
        get_routing_response(f"{OSRM_BACKEND_URL}/route/v1/bike/{coordinates}",
                             params={"overview": "false"})
    except HTTPException as error:
        logger.warning("Routing warm-up %s failed: %s", coordinates, error.detail)


def warm_routing() -> bool:
    """Start the routing service with short routes; at most once a minute.

    Munich comes first; on Bayern the other cities follow, two at a time.
    """
    global _last_warmup
    with _warmup_lock:
        if _last_warmup is not None and monotonic() - _last_warmup < WARMUP_INTERVAL_SECONDS:
            return False
        _last_warmup = monotonic()
        _warmup_done.clear()
    try:
        with ThreadPoolExecutor(max_workers=WARMUP_PARALLEL, thread_name_prefix="warm-up") as pool:
            list(pool.map(_warm_route, WARMUP_ROUTES))
    finally:
        _warmup_done.set()
    return True


def warm_routing_and_wait() -> bool:
    """Warm up, or wait for a warm-up that is already running.

    An API start warms up by itself, and the app's /warmup usually is that
    start's first request: it must keep the request open (and so the CPU)
    until that warm-up is done instead of answering at once.
    """
    if warm_routing():
        return True
    _warmup_done.wait(ROUTING_TIMEOUT_SECONDS * 2)
    return False


def get_routing_response(url, *, params, auth_context=None, timeout=None):
    """Expose recoverable upstream failures on both public routing APIs."""
    try:
        if auth_context is None:
            headers = routing_auth_headers()
        else:
            if "headers" not in auth_context:
                auth_context["headers"] = routing_auth_headers()
            headers = auth_context["headers"]
        return get(url, params=params, headers=headers,
                   timeout=ROUTING_TIMEOUT_SECONDS if timeout is None else timeout)
    except Timeout as error:
        raise HTTPException(504, "Routing timed out") from error
    except (RequestException, GoogleAuthError) as error:
        raise HTTPException(503, "Routing is unavailable") from error


def get_endpoint_routing_response(profile, coordinates, params, *, sequence_guidance=False,
                                  instruction_guidance=False, timings=None):
    """Optional pilot metadata is added after final endpoint-access geometry.

    `timings`, if given, receives coordinate-free durations in milliseconds
    ("routing", "junctions") for the Server-Timing header (issue #54).
    """
    timings = {} if timings is None else timings
    options = dict(params)
    requested = str(options.get("junction_guidance", "")).lower() == "true"
    upstream = ({k: v for k, v in params.items() if k != "junction_guidance"}
        if isinstance(params, dict) else [(k, v) for k, v in params if k != "junction_guidance"])
    started = perf_counter()
    response = _get_heading_routing_response(profile, coordinates, upstream)
    timings["routing"] = (perf_counter() - started) * 1000
    if (not requested or ROUTING_VARIANT not in ("standard", "direct", "discovery") or profile != "bike"
        or response.status_code != 200 or options.get("geometries") != "geojson"
        or options.get("overview") != "full" or options.get("steps") != "true"):
        return response
    try:
        started = perf_counter()
        try:
            payload = add_big_junction_guidance(response.json(),
                **({'sequence_guidance': True} if sequence_guidance else {}),
                **({'instruction_guidance': True} if instruction_guidance else {}))
        finally:
            timings["junctions"] = (perf_counter() - started) * 1000
        if payload is None:
            return response
        enriched = RoutingResponse()
        enriched.status_code = response.status_code
        enriched.headers["content-type"] = "application/json"
        enriched._content = dumps(payload, separators=(",", ":")).encode()
        return enriched
    except Exception:
        logger.exception("Could not add optional big-junction pilot metadata")
        return response


# Routes slower than this are logged with their (coordinate-free) timings.
SLOW_ROUTE_MS = 2000
# A route in the travel direction may be this much longer than turning around.
HEADING_DETOUR_SECONDS = 60
HEADING_DETOUR_SHARE = 0.2
# Only snap a travel direction to ways this close to the reported position.
HEADING_SNAP_METERS = 25
# A heading route that turns around this early only hides the turn (#53).
HEADING_UTURN_METERS = 150
# No second (heading) pass when the first one already took this long (#54):
# each pass may spend up to 8 s on endpoint access.
HEADING_SECOND_PASS_BUDGET_MS = 3000


def _first_route(response):
    if response.status_code != 200:
        return None
    try:
        payload = response.json()
    except ValueError:
        return None
    routes = payload.get("routes") if payload.get("code") == "Ok" else None
    return routes[0] if routes else None


def _initial_bearing(route):
    steps = (route.get("legs") or [{}])[0].get("steps")
    if steps:
        return steps[0].get("maneuver", {}).get("bearing_after")
    geometry = route.get("geometry")
    if isinstance(geometry, dict):
        points = geometry.get("coordinates", [])
        following = next((p for p in points[1:] if p != points[0]), None)
        if following is not None:
            return bearing(points[0], following)
    return None


def _early_uturn(route):
    """Whether a step turns around within HEADING_UTURN_METERS of the start.

    OSRM reverses at the next junction or around a turning loop for only its
    small U-turn penalty, e.g. "right, then turn around" at Bernhard-Wicki-Straße.
    """
    at = 0
    for leg in route.get("legs", []):
        for step in leg.get("steps") or []:
            if at > HEADING_UTURN_METERS:
                return False
            if step.get("maneuver", {}).get("modifier") == "uturn":
                return True
            at += step.get("distance", 0)
    return False


def _get_heading_routing_response(profile, coordinates, params):
    """Start a recalculation in the travel direction (OSRM `bearings`, issue #51).

    The route without a start heading comes first; it is kept when it already
    leaves in the travel direction. Otherwise the route restricted to the
    heading is used, unless it fails, finds no way within HEADING_SNAP_METERS,
    does not leave along the heading, turns around within HEADING_UTURN_METERS
    (#53) or is clearly longer than turning around. A heading never makes
    routing fail: every such case answers as without `bearings`.
    """
    items = list(params.items()) if isinstance(params, dict) else list(params)
    heading = start_heading(items)
    if heading is None:
        return _get_endpoint_routing_response(profile, coordinates, params)
    entries = dict(items)["bearings"].split(";")
    free = [(k, v) for k, v in items if k != "bearings"]
    if any(entries[1:]):
        free.append(("bearings", ";".join([""] + entries[1:])))
    started = perf_counter()
    response = _get_endpoint_routing_response(profile, coordinates, free)
    route = _first_route(response)
    initial = None if route is None else _initial_bearing(route)
    if initial is not None and deviation(initial, heading[0]) <= heading[1]:
        return response
    if route is not None and (perf_counter() - started) * 1000 > HEADING_SECOND_PASS_BUDGET_MS:
        return response
    restricted = items
    if "radiuses" not in dict(items):
        others = len(coordinates.split(";")) - 1
        restricted = items + [("radiuses", ";".join([str(HEADING_SNAP_METERS)] + ["unlimited"] * others))]
    try:
        candidate = _get_endpoint_routing_response(profile, coordinates, restricted)
    except HTTPException:
        return response
    along = _first_route(candidate)
    if along is None:
        return response
    # A nearby short edge can match the bearing while the route still leaves
    # against it; that only adds manoeuvres compared to the free route.
    departure = _initial_bearing(along)
    if departure is not None and deviation(departure, heading[0]) > heading[1]:
        return response
    # Turning around right after the start is no route along the heading;
    # the free route then announces the turn openly at the start instead.
    if route is not None and _early_uturn(along):
        return response
    if route is not None and along["duration"] > route["duration"] + max(
            HEADING_DETOUR_SECONDS, route["duration"] * HEADING_DETOUR_SHARE):
        return response
    return candidate


def _get_endpoint_routing_response(profile, coordinates, params):
    auth_context = {}
    response = get_routing_response(
        f"{OSRM_BACKEND_URL}/route/v1/{profile}/{coordinates}", params=params,
        auth_context=auth_context,
    )
    if geo_store is None or response.status_code not in (200, 400):
        return response
    deadline = perf_counter() + ENDPOINT_BUDGET_SECONDS

    def fetch_connection(points, query):
        remaining = deadline - perf_counter()
        if remaining > 0:
            try:
                return get_routing_response(
                    f"{OSRM_BACKEND_URL}/route/v1/{profile}/{points}",
                    params=query, auth_context=auth_context, timeout=min(remaining, 5),
                )
            except HTTPException as error:
                if error.status_code not in (503, 504):
                    raise
        unavailable = RoutingResponse()
        unavailable.status_code = 503
        return unavailable

    # Abort slow (cold) geo.db reads once the budget is spent.
    geo_store.set_progress_handler(lambda: int(perf_counter() > deadline), 1000)
    try:
        payload = endpoint_route(
            geo_store, profile, coordinates,
            list(params.items()) if isinstance(params, dict) else params, response.json(),
            fetch_connection, ROUTING_VARIANT,
        )
    except (sqlite3.Error, ValueError, KeyError, TypeError):
        if perf_counter() > deadline:
            logger.warning("Endpoint access over budget; plain route answered")
            warm_area_later(profile, coordinates,
                            list(params.items()) if isinstance(params, dict) else list(params),
                            response.json())
        else:
            logger.exception("Could not calculate endpoint pushing access")
        return response
    finally:
        geo_store.set_progress_handler(None, 0)
    if payload is None:
        return response
    augmented = RoutingResponse()
    augmented.status_code = 200
    augmented.headers["content-type"] = "application/json"
    augmented._content = dumps(payload, separators=(",", ":")).encode()
    return augmented


@dataclass
class LineStringGeometry(object):
    coordinates: list[tuple[float, float]]
    type: str = "LineString"


@dataclass
class WayInfo(object):
    name: str
    geometry: LineStringGeometry


@dataclass
class TagInfo(object):
    distance: float = 0.0
    ways: dict[int | str, WayInfo] = field(default_factory=lambda: dict())


MIN_COMFORT_COVERAGE = 0.7
COMFORT_SCORES = {
    "black": 0,
    "red": 35,
    "yellow": 70,
    "green": 100,
}
COMFORT_CLASSES = {
    "-3": "black",
    "-2": "black",
    "-1": "red",
    "1": "yellow",
    "2": "green",
    "3": "green",
}


# Share of the route by where its colour comes from (#321).
RATING_SOURCES = ("osm", "formula", "none")


def way_ratings(way_ids) -> dict[int, tuple[int, bool]]:
    """Way id -> (rating, rated by the formula) for the ways that have one."""
    store = rating_store
    if store is None or not way_ids:
        return {}
    result = {}
    try:
        for batch in lookup_batches(store, sorted(way_ids)):
            result.update(
                (row[0], (row[1], bool(row[2])))
                for row in store.execute(
                    f"SELECT id, rating, formula FROM way_rating WHERE id IN ({','.join('?' * len(batch))})",
                    batch,
                )
            )
    except sqlite3.Error:
        logger.exception("Way rating lookup failed: comfort index from class:bicycle only")
        return {}
    return result


def segment_rating(segment, ratings) -> tuple[str, str]:
    """Comfort class key (as class:bicycle) and source of one segment: the
    map's rating of its way, else its class:bicycle, else unrated."""
    rated = ratings.get(segment.way_id) if segment.way_id is not None else None
    if rated is not None:
        return str(rated[0]), "formula" if rated[1] else "osm"
    value = segment.tag_value("class:bicycle")
    if value in COMFORT_CLASSES:
        return value, "osm"
    return value, "none"


def percentages(distances: dict[str, float]) -> dict[str, int]:
    """Whole percentages that add up to 100 (largest remainders)."""
    total = sum(distances.values())
    if total <= 0:
        return {key: 0 for key in distances}
    exact = {key: value / total * 100 for key, value in distances.items()}
    result = {key: floor(value) for key, value in exact.items()}
    remainder = 100 - sum(result.values())
    for key in sorted(exact, key=lambda key: exact[key] - result[key], reverse=True)[:remainder]:
        result[key] += 1
    return result


def calculate_comfort_index(class_distribution: dict[str, TagInfo]) -> dict:
    """Aggregate an existing class:bicycle distribution without further I/O."""
    distances = {category: 0.0 for category in (*COMFORT_SCORES, "unrated")}
    for bicycle_class, tag_info in class_distribution.items():
        category = COMFORT_CLASSES.get(bicycle_class, "unrated")
        distances[category] += tag_info.distance

    total_distance = sum(distances.values())
    rated_distance = sum(distances[category] for category in COMFORT_SCORES)
    coverage_ratio = rated_distance / total_distance if total_distance > 0 else 0.0
    weighted_score = sum(
        distances[category] * score for category, score in COMFORT_SCORES.items()
    )
    index = int(weighted_score / rated_distance + 0.5) if rated_distance > 0 else None

    distribution = percentages(distances)

    return {
        "index": index if coverage_ratio >= MIN_COMFORT_COVERAGE else None,
        "coverage": int(coverage_ratio * 100 + 0.5),
        "sufficientCoverage": coverage_ratio >= MIN_COMFORT_COVERAGE,
        "distribution": distribution,
    }


def route_node_ids(route: dict) -> list[int]:
    """Combine OSRM leg annotations without duplicating waypoint nodes."""
    node_ids: list[int] = []
    for leg in route.get("legs", []):
        leg_nodes = leg.get("annotation", {}).get("nodes", [])
        if node_ids and leg_nodes and node_ids[-1] == leg_nodes[0]:
            node_ids.extend(leg_nodes[1:])
        else:
            node_ids.extend(leg_nodes)
    return node_ids


def osrm_analysis_legs(route: dict, waypoints: list[dict]) -> list[AnalysisLeg]:
    """Adapt OSRM 26.6.5 annotations without flattening waypoint boundaries."""
    legs = route.get("legs", [])
    result = []
    for index, leg in enumerate(legs):
        annotation = leg.get("annotation", {})
        endpoints = {}
        if len(waypoints) == len(legs) + 1:
            endpoints = {
                "start": waypoints[index].get("location"),
                "end": waypoints[index + 1].get("location"),
            }
        context = AnalysisLeg(
            nodes=annotation.get("nodes", []),
            distance=annotation.get("distance"),
            **endpoints,
        )
        # Mismatched annotations must not silently produce a different route.
        if "distance" in leg:
            if not isfinite(leg["distance"]) or leg["distance"] < 0:
                raise ValueError("Invalid OSRM leg distance")
            if leg["distance"] > 0 and len(context.nodes) < 2:
                raise ValueError("Missing OSRM leg nodes")
            if (
                context.distance is not None
                and abs(sum(context.distance) - leg["distance"]) > 0.2
            ):
                raise ValueError("OSRM leg distance does not match its annotations")
        result.append(context)
    return result


def retrieve_nodes_by_id(
    db_con: sqlite3.Connection, node_ids: list[int]
) -> dict[int, Node]:
    nodes_by_id = {}
    for batch in lookup_batches(db_con, node_ids):
        rows = db_con.execute(
            f"SELECT id, lat, lon, tags FROM nodes WHERE id IN ({','.join('?' * len(batch))})",
            batch,
        )
        for node in rows:
            nodes_by_id[node[0]] = Node(node[0], node[1], node[2], loads(node[3]))
    return nodes_by_id


def retrieve_ways_by_node_ids(
    db_con: sqlite3.Connection, node_ids: list[int]
) -> dict[int, Way]:
    # First select unique IDs using the node index, then read/decode each way
    # once. A long way can be encountered in several SQL batches.
    way_ids = set()
    for batch in lookup_batches(db_con, node_ids):
        way_ids.update(
            row[0]
            for row in db_con.execute(
                f"SELECT DISTINCT way_id FROM node_to_ways WHERE node_id IN ({','.join('?' * len(batch))})",
                batch,
            )
        )
    way_by_id = {}
    for batch in lookup_batches(db_con, sorted(way_ids)):
        for way in db_con.execute(
            f"SELECT id, node_list, tags FROM ways WHERE id IN ({','.join('?' * len(batch))})",
            batch,
        ):
            way_by_id[way[0]] = Way(way[0], loads(way[1]), loads(way[2]))
    return way_by_id


def lookup_batches(db_con, ids):
    ids = list(dict.fromkeys(ids))
    size = min(900, db_con.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER))
    for start in range(0, len(ids), size):
        yield ids[start : start + size]


def retrieve_route_segments(legs):
    assert geo_store is not None
    started = perf_counter()
    ids = [node for leg in legs for node in leg.nodes]
    nodes = retrieve_nodes_by_id(geo_store, ids)
    nodes_loaded = perf_counter()
    ways = retrieve_ways_by_node_ids(geo_store, ids)
    ways_loaded = perf_counter()
    segments = route_segments(legs, nodes, ways)
    finished = perf_counter()
    if finished - started >= 1:
        # Counts and timings only: never log coordinates, node IDs or geometry.
        logger.warning(
            "Slow route analysis lookup: variant=%s nodes=%d ways=%d "
            "nodes_ms=%.1f ways_ms=%.1f segments_ms=%.1f total_ms=%.1f",
            ROUTING_VARIANT,
            len(nodes),
            len(ways),
            (nodes_loaded - started) * 1000,
            (ways_loaded - nodes_loaded) * 1000,
            (finished - ways_loaded) * 1000,
            (finished - started) * 1000,
        )
    return segments


def analyze_route(legs: list[AnalysisLeg], *, details: bool = False):
    segments = retrieve_route_segments(legs)
    distributions = {tag: defaultdict(TagInfo) for tag in INTERESTING_TAGS}
    ratings = way_ratings({s.way_id for s in segments if s.way_id is not None})
    rated = defaultdict(TagInfo)
    sources = {source: 0.0 for source in RATING_SOURCES}
    previous = None
    geometry = None
    seen_ways = set()
    for segment in segments:
        if segment.distance is None or segment.distance == 0:
            previous = None
            continue
        for tag in INTERESTING_TAGS:
            distributions[tag][
                segment.tag_value(tag)
            ].distance += segment.distance
        rating, source = segment_rating(segment, ratings)
        rated[rating].distance += segment.distance
        sources[source] += segment.distance
        if details and segment.coordinates is not None:
            # Merge only consecutive occurrences of the same way within a leg.
            # Returning to a way after a detour must start a new LineString.
            if (
                previous is not None
                and geometry is not None
                and previous.leg_index == segment.leg_index
                and previous.segment_index + 1 == segment.segment_index
                and previous.way_id == segment.way_id
                and previous.status == segment.status
                and previous.surface == segment.surface
                and geometry.coordinates[-1] == segment.coordinates[0]
            ):
                geometry.coordinates.append(segment.coordinates[1])
            else:
                geometry = LineStringGeometry(list(segment.coordinates))
                occurrence = f"{segment.way_id if segment.way_id is not None else segment.status}:{segment.leg_index}:{segment.segment_index}"
                if segment.way_id is not None and segment.way_id not in seen_ways:
                    occurrence = segment.way_id
                    seen_ways.add(segment.way_id)
                info = WayInfo(segment.tags.get("name", ""), geometry)
                for tag in INTERESTING_TAGS:
                    distributions[tag][segment.tag_value(tag)].ways[
                        occurrence
                    ] = info
        else:
            geometry = None
        previous = segment
    metadata = analysis_metadata(legs, segments)
    comfort = calculate_comfort_index(rated)
    comfort["sources"] = percentages(sources)
    if not metadata["distanceComplete"]:
        # An absent node without an OSRM distance has unknown length. Do not
        # turn coverage of the remaining fragments into coverage of the route.
        comfort.update(index=None, coverage=0, sufficientCoverage=False)
    return {
        "ok": True,
        "tag_distribution": distributions,
        "comfort": comfort,
        "analysis": metadata,
    }


def calculate_comfort_for_node_ids(node_ids: list[int]) -> dict:
    if not node_ids:
        return calculate_comfort_index({})
    return analyze_route([AnalysisLeg(nodes=node_ids)])["comfort"]


class NodeList(BaseModel):
    node_ids: List[int] | None = None
    legs: list[AnalysisLeg] | None = None
    variant: Literal["standard", "direct", "discovery"] | None = None

    @model_validator(mode="after")
    def one_route_context(self):
        if (self.node_ids is None) == (self.legs is None):
            raise ValueError("Provide either node_ids or legs")
        return self


@app.post("/tag_distribution")
async def tag_distribution(node_list: NodeList):
    variant = resolve_variant(node_list.variant)
    if variant != ROUTING_VARIANT:
        return await forward_variant(variant,
            "POST", "/tag_distribution", json=node_list.model_dump(exclude_none=True)
        )
    legs = (
        node_list.legs
        if node_list.legs is not None
        else [AnalysisLeg(nodes=node_list.node_ids)]
    )
    return analyze_route(legs, details=True)


@app.get("/route")
async def route(
    start_lat: float,
    start_lon: float,
    target_lat: float,
    target_lon: float,
    variant: Literal["standard", "direct", "discovery"] | None = None,
    junction_guidance: bool = False,
    request: Request = None,
):
    instruction_guidance = request is not None and request.headers.get('x-junction-guidance-version') == '3'
    sequence_guidance = request is not None and request.headers.get('x-junction-guidance-version') in ('2', '3')
    selected = resolve_variant(variant)
    if selected != ROUTING_VARIANT:
        return await forward_variant(selected,
            "GET",
            "/route",
            params={
                "start_lat": start_lat,
                "start_lon": start_lon,
                "target_lat": target_lat,
                "target_lon": target_lon,
                "variant": selected,
                **({"junction_guidance": "true"} if junction_guidance else {}),
            },
            **({'sequence_guidance': True} if sequence_guidance else {}),
            **({'instruction_guidance': True} if instruction_guidance else {}),
        )
    print("request start")
    response = get_endpoint_routing_response(
        "bike", f"{start_lon},{start_lat};{target_lon},{target_lat}",
        params={
            "overview": "full",
            "alternatives": "true",
            "steps": "true",
            "geometries": "geojson",
            "annotations": "true",
            **({"junction_guidance": "true"} if junction_guidance else {}),
        },
        **({'sequence_guidance': True} if sequence_guidance else {}),
        **({'instruction_guidance': True} if instruction_guidance else {}),
    )

    if response.status_code != 200:
        return {"ok": False}

    print("response start")
    osrm_response = response.json()
    print("response end")

    first_route = osrm_response["routes"][0]
    analysis_context = {}
    try:
        analysis_context["analysis_legs"] = [
            leg.model_dump(exclude_none=True)
            for leg in osrm_analysis_legs(
                first_route, osrm_response.get("waypoints", [])
            )
        ]
    except Exception:
        # Optional analysis must not invalidate the navigable OSRM response.
        logger.exception("Could not prepare route analysis context")

    return {
        "ok": True,
        "route": {
            **analysis_context,
            **({"guidance": first_route["guidance"]} if "guidance" in first_route else {}),
            "annotation": osrm_response["routes"][0]["legs"][0]["annotation"],
            "steps": osrm_response["routes"][0]["legs"][0]["steps"],
            "geometry": osrm_response["routes"][0]["geometry"],
            "duration": osrm_response["routes"][0]["duration"],
            "distance": osrm_response["routes"][0]["distance"],
        },
    }
