// @ts-nocheck
import React, { useRef, useState, useEffect, useCallback, useMemo } from "react";
import "./App.css";
import { coordinateSuggestion } from "./coordinateSuggestion";
import { fetchRoute, fetchRouteAnalysis, normalizeRouteResponse } from "./routingRequests";
import { routeDisplaySections, withoutPushing } from "./routeDisplay";
import RouteInspector from './RouteInspector';
import {
  MapContainer as LeafletMap,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Tooltip as LeafletTooltip,
} from "react-leaflet";
import { LatLngBounds, LeafletEvent, LeafletMouseEvent, Map as LMap, Icon as LeafletIcon } from "leaflet";
import { throttle } from "lodash";
import { ToggleButtonGroup, ToggleButton, TextField, IconButton, LinearProgress, Button, createTheme, ThemeProvider, Autocomplete, Tooltip, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Link, Typography, Drawer, Fab } from "@mui/material";
import { CenterFocusWeak, Directions, Download, FitScreen, GpsFixed, GpsNotFixed, GpsOff, LocationSearching, MenuOpen, PlayArrow, SwapVert } from "@mui/icons-material";
import lineSlice from "@turf/line-slice";
import { point, lineString } from "@turf/helpers";
import length from "@turf/length";
import lineSliceAlong from "@turf/line-slice-along";
import RotatedMarker from './RotatedMarker';
import textInstructions from 'osrm-text-instructions';
import "leaflet.vectorgrid";

import RouteStops from './RouteStops';
import RouteShare from './RouteShare';
import { fetchLinkedRoute, linkedRouteName, opensLinkedRoute } from './routeLink';
import StreetDetailsControl from './StreetDetailsDialog';
import { StreetFeature, streetOsmText } from './streetDetails';
import PriorityNetworkLayer from './PriorityNetworkLayer';
import RvRouteBar from './RvRouteBar';
import { RvClass, RvRoute } from './rvRoutes';
import AboutDialog from './AboutDialog';
import SourcesDialog from './SourcesDialog';
import { aboutHidden } from './aboutPreference';
import DistrictLayer from './DistrictLayer';
import RegionLayer from './RegionLayer';
import MapBackgroundControl, { ALL_BOUNDARY_LAYERS, ALL_RATING_LAYERS, BoundaryLayer, RatingLayer } from './MapBackgroundControl';
import { createCyclingRatingLayer, RatingSource } from './cyclingRatingLayer';
import RadkarteBackground from './RadkarteBackground';
import { useMapBackground } from './mapBackground';
import { readMapView, rememberMapView } from './mapView';
import { loadRoutingArea, RoutingArea } from './routingArea';
import { appLink, mobilePlatform } from './appLink';
import { FORMULA_LINK, formulaPage } from './ratingReason';
import { ComfortSources, comfortSourceParts } from './comfortSources';
import { createTransfer, transferGpx, readTransferGpx, trackGpx, validateTransfer, gpxFilename, MAX_STOPS, MAX_TRANSFER_BYTES } from './routeTransfer';
import { chooseLanguage, LANGUAGES, language, locale, t } from './i18n';
import { useLanguage } from './useLanguage';
import { setVisibleSearchArea } from './searchArea';
import { emptySearchText, insideRoutingArea, searchPlaces } from './placeSearch';
import { placeOptionRenderer } from './PlaceOption';
import { BRouterError, fetchBRouterRoute } from './brouterRoute';
import { compactPlaceName } from './placeName';
import { destinationMarkerIcon, startMarkerIcon, stopMarkerIcon } from './routeMarkers';

// Closest zoom for every background. Without a limit the Radkarte could be
// zoomed in without end: MapLibre stops at its maximum while the overlays go
// on, so the picture no longer matches and street names break. 21 is MapLibre
// zoom 20 there, well below its maximum of 22.
const MAP_MAX_ZOOM = 21;

const RADLNAVI_BLUE = "#00BCF2";
const ROUTE_BLUE = "#0057D9";

const RATING_COLORS = {
  black: "#4D4D4D",
  green: "#298A63",
  yellow: "#E6B800",
  red: "#F44336",
  grey: "#9C9D9F",
  brown: "#8D6E63",
};

const COMFORT_CATEGORIES = [
  { key: "black", labelKey: "comfort.veryStressful", color: RATING_COLORS.black, classes: ["-3", "-2"] },
  { key: "red", labelKey: "comfort.stressful", color: RATING_COLORS.red, classes: ["-1"] },
  { key: "yellow", labelKey: "comfort.average", color: RATING_COLORS.yellow, classes: ["1"] },
  { key: "green", labelKey: "comfort.comfortable", color: RATING_COLORS.green, classes: ["2", "3"] },
  { key: "unrated", labelKey: "comfort.unrated", color: RATING_COLORS.brown, classes: ["0", "unknown"] },
];

function comfortCategoryForClass(bicycleClass: string): string {
  return COMFORT_CATEGORIES.find(category => category.classes.includes(bicycleClass))?.key || "unrated";
}


const RADLNAVI_THEME = createTheme({
  palette: {
    primary: {
      main: RADLNAVI_BLUE,
    },
  },
});

type LineGeo = Array<{ lat: number, lng: number }>;

interface NavigationStep {
  distance: number;
  maneuver: {
    type: "turn" | "arrive" | "end of road" | "continue",
    modifier: "left" | "slight left" | "straight" | "slight right" | "right",
  };
  geometry: LineGeo;
  description: string;
}

interface NominatimItem {
  display_name: string;
  place_id: number;
  lat: string;
  lon: string;
}

interface RouteMetadata {
  distance: number;
  duration: number;
}

interface VersionInfo {
  backend: string;
  backendCommit: string;
  routing: string;
  routingCommit: string;
  osrm: string;
}

interface ComfortInfo {
  index: number | null;
  coverage: number;
  sufficientCoverage: boolean;
  distribution: Record<string, number>;
  sources?: ComfortSources;
}

function shortVersion(version: string): string {
  return /^[0-9a-f]{7,40}$/i.test(version) ? version.substring(0, 7) : version;
}

function VersionLink({label, version, commit}: {label: string, version: string, commit?: string}) {
  const displayVersion = /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(version)
    ? `v${version}`
    : shortVersion(version);
  const text = `${label} ${displayVersion}`;
  const targetCommit = commit || (/^[0-9a-f]{7,40}$/i.test(version) ? version : "");
  if (!/^[0-9a-f]{7,40}$/i.test(targetCommit)) {
    return <span>{text}</span>;
  }
  return <Link
    href={`https://github.com/MunichWays/munichways-radlnavi/commit/${targetCommit}`}
    target="_blank"
    rel="noreferrer"
  >{text}</Link>;
}

interface QueryItem {
  distance: number;
  start: number;
  end: number;
  surface: string | undefined;
}

// Worldwide; the visible map area first (#55). Outside Bayern BRouter routes (#66).
const geocode = (value: string) => searchPlaces<NominatimItem>(value);

function displayDistance(distance: number): string {
  if (distance > 1000) {
    return `${(distance / 1000).toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;
  } else {
    return `${Math.round(distance)} m`;
  }
}

function download(filename: string, xml: string): void {
  var element = document.createElement("a");
  element.setAttribute(
    "href",
    "data:application/gpx+xml;charset=utf-8," + encodeURIComponent(xml)
  );
  element.setAttribute("download", filename);

  element.style.display = "none";
  document.body.appendChild(element);

  element.click();

  document.body.removeChild(element);
}

function translateBicycleClass(bicycleClass: string): string {
  switch (bicycleClass) {
    case "-3":
    case "-2":
    case "-1":
    case "1":
    case "2":
    case "3":
      return t(`class.${bicycleClass}`);
    default:
      return t("comfort.unrated");
  }
}

function translateSurface(surface: string): string {
  return streetOsmText('osm_surface', surface) || t('common.unknown');
}

const BICYCLE_CLASSES_COLORS = new Map([
  ["-3", RATING_COLORS.black],
  ["-2", RATING_COLORS.black],
  ["-1", RATING_COLORS.red],
  ["0", RATING_COLORS.brown],
  ["1", RATING_COLORS.yellow],
  ["2", RATING_COLORS.green],
  ["3", RATING_COLORS.green],
  ["unknown", RATING_COLORS.brown],
])

const DASHED_BICYCLE_CLASSES = new Set(["-3", "-2", "-1"]);
const RATING_LEGEND = [
  { color: RATING_COLORS.green, labelKey: "comfort.comfortable", dashed: false },
  { color: RATING_COLORS.yellow, labelKey: "comfort.average", dashed: false },
  { color: RATING_COLORS.red, labelKey: "comfort.stressful", dashed: true },
  { color: RATING_COLORS.black, labelKey: "comfort.veryStressful", dashed: true },
];

// Legend button: the four rating lines as the map draws them, green to black.
function LegendColorsIcon() {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {RATING_LEGEND.map(({ color, dashed }, i) =>
      <line key={color} x1="3" x2="21" y1={4.5 + i * 5} y2={4.5 + i * 5} stroke={color} strokeWidth="2.6"
        strokeDasharray={dashed ? "4 3" : undefined} />)}
  </svg>;
}

function appRatingColor(color: string): string {
  switch (color.toLowerCase()) {
    case "black":
    case "schwarz": return RATING_COLORS.black;
    case "green":
    case "grün": return RATING_COLORS.green;
    case "yellow":
    case "gelb": return RATING_COLORS.yellow;
    case "red":
    case "rot": return RATING_COLORS.red;
    case "grey":
    case "gray":
    case "grau": return RATING_COLORS.grey;
    default: return color;
  }
}

function isStressfulRatingColor(color: string): boolean {
  const normalizedColor = appRatingColor(color).toUpperCase();
  return normalizedColor === RATING_COLORS.red || normalizedColor === RATING_COLORS.black;
}

const SURFACE_COLORS = new Map([
  ["asphalt", "#4682B4"],
  ["concrete", "#336187"],
  ["paved", "#385a75"],
  ["concrete:lanes", "#ADD8E6"],
  ["concrete:plates", "#B0C4DE"],
  ["paving_stones", "#C0C0C0"],
  ["sett", "#A9A9A9"],
  ["cobblestone", "#A9A9A9"],
  ["unhewn_cobblestone", "#808080"],
  ["unpaved", "#FFA07A"],
  ["compacted", "#006400"],
  ["fine_gravel", "#708090"],
  ["pebblestone", "#708090"],
  ["gravel", "#696969"],
  ["earth", "#CD853F"],
  ["dirt", "#CD853F"],
  ["ground", "#CD853F"],
  ["grass", "#228B22"],
  ["grass_paver", "#8FBC8F"],
  ["mud", "#BDB76B"],
  ["sand", "#F4A460"],
  ["woodchips", "#DEB887"],
]);

function translateLit(lit: string): string {
  if (lit === "no") {
    return t("lit.no");
  } else if (lit === "yes") {
    return t("lit.yes");
  } else {
    return t("common.unknown");
  }
}

const LIT_COLORS = new Map([
  ["yes", "yellow"],
  ["no", "black"],
  ["unknown", "grey"],
]);

const inspectMarkerIcon = new LeafletIcon({
  iconUrl: "marker-inspect.svg",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

const userMarkerIcon = new LeafletIcon({
  iconUrl: "marker-user.svg",
  iconSize: [48, 48],
  iconAnchor: [24, 24],
});

L.DomEvent.fakeStop = function () {
  return true;
}

let posChangeInterval = null;

// Rating -2..2 of the #57 map layer to the app's colour names.
const RATING_COLOR_NAMES = new Map([[2, "green"], [1, "yellow"], [-1, "red"], [-2, "black"]]);

const cyclingRatingLayer = createCyclingRatingLayer(({ rating }) => {
  const color = appRatingColor(RATING_COLOR_NAMES.get(rating) || "grey");
  return { color, weight: 1.5, dashArray: isStressfulRatingColor(color) ? "6 5" : undefined };
}, {
  // Keep ratings above replacement base tiles, regardless of insertion order.
  zIndex: 2,
  interactive: false,
  rendererFactory: L.canvas.tile,
});

// Fixed for this page load: reloading with ?variant=direct starts a separate
// test session, so route and delayed comfort requests cannot switch variants.
const requestedRoutingVariant = new URLSearchParams(window.location.search).get("variant");
const routingVariant = requestedRoutingVariant === "direct" || requestedRoutingVariant === "discovery"
  ? requestedRoutingVariant : "standard";

function App() {
  const lang = useLanguage();
  const [startSuggestions, setStartSuggestions] = useState<
    Array<NominatimItem>
  >(new Array<NominatimItem>());
  const [endSuggestions, setEndSuggestions] = useState<Array<NominatimItem>>(
    new Array<NominatimItem>()
  );
  const [startValue, setStartValue] = useState("");
  const [endValue, setEndValue] = useState("");
  const [startPosition, setStartPosition] = useState<NominatimItem | null>(
    null
  );
  const [endPosition, setEndPosition] = useState<NominatimItem | null>(null);
  // The query the shown suggestions belong to: "no results" only after a search.
  const [startSearchedFor, setStartSearchedFor] = useState<string | null>(null);
  const [endSearchedFor, setEndSearchedFor] = useState<string | null>(null);
  const [stops, setStops] = useState<any[]>([]);
  // Empty stop fields do not count. The list stays the same object while they
  // come and go, so the route is only recalculated when a place changes.
  const plannedStopsRef = useRef<any[]>([]);
  const filledStops = stops.filter(Boolean);
  if (filledStops.length !== plannedStopsRef.current.length || filledStops.some((p, i) => p !== plannedStopsRef.current[i])) {
    plannedStopsRef.current = filledStops;
  }
  const plannedStops = plannedStopsRef.current;
  const [routeName, setRouteName] = useState('RadlNavi-Route');
  const [imported, setImported] = useState<any>(null);
  const [pendingImport, setPendingImport] = useState<any>(null);
  const [importError, setImportError] = useState('');
  // Set until the route of a ?strecke link is shown as a whole.
  const [showLinkedRoute, setShowLinkedRoute] = useState(false);
  const [route, setRoute] = useState<null | any>();
  const [showRouteInspector, setShowRouteInspector] = useState(false);
  const [inspectedStep, setInspectedStep] = useState<any>(null);
  const [routingError, setRoutingError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [routingLoading, setRoutingLoading] = useState(false);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [surfacesOnRoute, setSurfacesOnRoute] = useState<null | Map<
    string,
    number
  >>(null);
  const [illuminatedOnRoute, setIlluminatedOnRoute] = useState<null | Map<
    string,
    number
  >>(null);
  const [illuminatedPaths, setIlluminatedPaths] = useState<null | Map<string, Array<Array<{ lat: number, lon: number }>>>>(null);
  const [surfacePaths, setSurfacePaths] = useState<null | Map<string, Array<Array<{ lat: number, lon: number }>>>>(null);
  const [comfortInfo, setComfortInfo] = useState<ComfortInfo | null>(null);
  const [bicycleClassesPaths, setBicycleClassesPaths] = useState<null | Map<string, Array<Array<{ lat: number, lon: number }>>>>(null);
  const [navigationPath, setNavigationPath] = useState<null | Array<{ lat: number, lng: number }> | null>(null);
  const [routeMetadata, setRouteMetadata] = useState<RouteMetadata | null>(
    null
  );
  const [contextMenuPosition, setContextMenuPosition] = useState<{
    left: number;
    top: number;
    lat: number;
    lng: number;
    zoom: number;
  } | null>(null);
  const [highlightedStreet, setHighlightedStreet] = useState<StreetFeature | null>(null);
  const [menuMinimized, setMenuMinimized] = useState<boolean>(false);
  const [hightlightLit, setHightlightLit] = useState<string | null>(null);
  const [hightlightSurface, setHightlightSurface] = useState<string | null>(null);
  const [highlightComfort, setHighlightComfort] = useState<string | null>(null);
  const [map, setMap] = useState<LMap | null>(null);
  const [mapBackground, setMapBackground] = useMapBackground();
  // Start where the map was left last time (stored in the browser).
  const [initialView] = useState(readMapView);
  useEffect(() => map ? rememberMapView(map) : undefined, [map]);
  // A © at the left of the attribution line opens all sources (SourcesDialog).
  const [showSources, setShowSources] = useState(false);
  useEffect(() => {
    const control = map?.attributionControl;
    if (!control) return;
    const leaflet = typeof control.options.prefix === 'string' ? control.options.prefix : '';
    const label = t('sources.open');
    control.setPrefix(`<a href="#" class="radlnavi-sources" role="button" title="${label}" aria-label="${label}">©</a>`
      + (leaflet ? ` | ${leaflet}` : ''));
    const container = control.getContainer();
    const open = (event: MouseEvent) => {
      if (!(event.target as Element).closest?.('.radlnavi-sources')) return;
      event.preventDefault();
      setShowSources(true);
    };
    container?.addEventListener('click', open);
    return () => { container?.removeEventListener('click', open); control.setPrefix(leaflet || false); };
  }, [map, lang]);
  const [ratingLayers, setRatingLayers] = useState<ReadonlySet<RatingLayer>>(ALL_RATING_LAYERS);
  // RadlVorrang routes (munich-ways-app#343): shown classes and the one chosen route.
  const [rvRoutes, setRvRoutes] = useState<RvRoute[]>([]);
  const [rvBarOpen, setRvBarOpen] = useState(false);
  const [rvSelected, setRvSelected] = useState<string | null>(null);
  const rvMain = ratingLayers.has('rvMain'), rvDistrict = ratingLayers.has('rvDistrict');
  const rvClasses = useMemo(() => new Set<RvClass>([...(rvMain ? ['main' as const] : []),
    ...(rvDistrict ? ['district' as const] : [])]), [rvMain, rvDistrict]);
  const onRvLabel = useCallback((name: string) => { setRvSelected(name); setRvBarOpen(true); }, []);
  // Without WebGL the Radkarte cannot draw: the OSM raster map stands in.
  const [radkarteFailed, setRadkarteFailed] = useState(false);
  const onRadkarteFailure = useCallback(() => setRadkarteFailed(true), []);
  // The start window opens unless the visitor ticked "nicht mehr anzeigen" recently
  // or follows a link to a route.
  const [showAbout, setShowAbout] = useState(() => !aboutHidden() && !linkedRouteName());
  // Both boundaries are shown from the start; switched in the map view menu.
  const [boundaryLayers, setBoundaryLayers] = useState<ReadonlySet<BoundaryLayer>>(ALL_BOUNDARY_LAYERS);
  const [routingArea, setRoutingArea] = useState<RoutingArea | null>(null);
  const [mobileApp] = useState(() => mobilePlatform());
  useEffect(() => { void loadRoutingArea().then(setRoutingArea); }, []);
  const [showImpressum, setShowImpressum] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [isNavigating, setIsNavigating] = useState(false);
  const [geolocationWathId, setGeolocationWatchId] = useState<number | null>(null);
  const [userPosition, setUserPosition] = useState<null | { lat: number, lng: number, speed: number | null, heading: number | null }>(null);
  const [snappedUserPosition, setSnappedUserPosition] = useState<null | { lat: number, lng: number }>(null);
  const [wakeLock, setWakeLock] = useState<WakeLockSentinel | null>(null);
  const [nextNavigationStep, setNextNavigationStep] = useState<NavigationStep>(null);
  const [lineToRoute, setLineToRoute] = useState<LineGeo | null>(null);
  const [gpsMode, setGpsMode] = useState<"gps_off" | "gps_not_fixed" | "gps_fixed">("gps_off");
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const initialPositionRequested = React.useRef(false);

  const setCurrentPositionAsStart = useCallback((position: GeolocationPosition) => {
    const item = {
      display_name: t('place.current'),
      place_id: 1,
      lat: position.coords.latitude.toString(),
      lon: position.coords.longitude.toString(),
    };
    setStartSuggestions([item]);
    setStartPosition(item);
  }, []);

  useEffect(() => {
    if (initialPositionRequested.current || !("geolocation" in navigator)) {
      return;
    }
    initialPositionRequested.current = true;
    // A linked route keeps its own start.
    if (opensLinkedRoute()) return;
    navigator.geolocation.getCurrentPosition(setCurrentPositionAsStart, () => undefined, {
      enableHighAccuracy: true,
      maximumAge: 60000,
      timeout: 10000,
    });
  }, [setCurrentPositionAsStart]);

  useEffect(() => {
    // Start the routing service while start and destination are entered (#55).
    // Best effort: an older backend without /warmup answers 404.
    fetch(`${process.env.REACT_APP_BACKEND_URL}/warmup?variant=${routingVariant}`)
      .catch(() => undefined);
    fetch(`${process.env.REACT_APP_BACKEND_URL}/version`)
      .then(response => {
        if (!response.ok) {
          throw new Error(`Version request failed: ${response.status}`);
        }
        return response.json();
      })
      .then(setVersionInfo)
      .catch(error => console.warn("Could not load backend versions", error));
  }, []);

  useEffect(() => {
    if (!map) {
      return;
    }
    const resizeMap = () => map.invalidateSize({animate: false});
    requestAnimationFrame(resizeMap);
    const resizeTimer = window.setTimeout(resizeMap, 300);
    return () => window.clearTimeout(resizeTimer);
  }, [map, menuMinimized])

  useEffect(() => {
    if (!map) return;
    return () => { cyclingRatingLayer.removeFrom(map); };
  }, [map]);

  useEffect(() => {
    if (!map) return;
    const sources = new Set([...ratingLayers].filter((layer): layer is RatingSource => layer === 'formel' || layer === 'munichways'));
    if (sources.size) {
      cyclingRatingLayer.setSources(sources);
      cyclingRatingLayer.addTo(map);
    } else {
      cyclingRatingLayer.removeFrom(map);
    }
  }, [map, ratingLayers]);

  useEffect(() => {
    if (map) {
      L.control.zoom({
        position: 'topright'
      }).addTo(map);
    }
  }, [map]);

  useEffect(() => {
    let active = true;
    const exact = coordinateSuggestion(startValue);
    setStartSuggestions(exact ? [exact] : []);
    const timer = window.setTimeout(() => {
      geocode(startValue).then(items => {
        if (active) { setStartSuggestions(exact ? [exact, ...items] : items); setStartSearchedFor(startValue.trim()); }
      }).catch(error => console.warn("Could not load start suggestions", error));
    }, 1000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [startValue]);

  useEffect(() => {
    let active = true;
    const exact = coordinateSuggestion(endValue);
    setEndSuggestions(exact ? [exact] : []);
    const timer = window.setTimeout(() => {
      geocode(endValue).then(items => {
        if (active) { setEndSuggestions(exact ? [exact, ...items] : items); setEndSearchedFor(endValue.trim()); }
      }).catch(error => console.warn("Could not load destination suggestions", error));
    }, 1000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [endValue]);

  useEffect(() => {
    if (map) {
      if (gpsMode === "gps_fixed") {
        posChangeInterval = setInterval(() => {
          const targetHeading = 360 - userPosition?.heading;
          const currentHeading = map.getBearing();
          const headingDiff = ( targetHeading - currentHeading + 180 ) % 360 - 180;
          const headingDelta = headingDiff < -180 ? headingDiff + 360 : headingDiff;
          const headingStep = headingDelta / 10;
          if (Math.abs(headingDelta) > 1) {
            map.setBearing((map.getBearing() + headingStep) % 360);
          }

          const latDelta = map.getCenter().lat - userPosition?.lat;
          const lngDelta = map.getCenter().lng - userPosition?.lng;
          const latStep = latDelta / 10;
          const lngStep = lngDelta / 10;
          console.log(latDelta);
          if (Math.abs(latDelta) > 0.0001 || Math.abs(lngDelta) > 0.0001) {
            map.setView({lat: map.getCenter().lat - latStep, lng: map.getCenter().lng - lngStep});
          }
        }, 50);
      } else {
        clearInterval(posChangeInterval);
        posChangeInterval = null;
        map.setBearing(0);
      }
    }
    return () => clearInterval(posChangeInterval);
  }, [gpsMode, userPosition, map])

  useEffect(() => {
    if (map && gpsMode === "gps_fixed" && userPosition && isNavigating) {
      map.setZoom(20 - Math.min(5, (userPosition.speed || 0) / 2));
    }
  }, [map, gpsMode, isNavigating, userPosition]);

  useEffect(() => {
    if (isNavigating && route && userPosition && routeMetadata) {
      const line = lineString(route.geometry.coordinates);
      const navigationRoute = lineSlice(point([userPosition.lng, userPosition.lat]), point(route.geometry.coordinates[route.geometry.coordinates.length - 1]), line);
      setNavigationPath(navigationRoute.geometry.coordinates.map((pos) => ({ lat: pos[1], lng: pos[0] })));
      const distanceToTravel = length(navigationRoute, { units: "meters" });
      const distanceTravelled = routeMetadata.distance - distanceToTravel;

      // snap user position to route
      const fromUserToRoute = lineString([[userPosition.lng, userPosition.lat], navigationRoute.geometry.coordinates[0]]);
      const distanceToRoute = length(fromUserToRoute, { units: "meters" });
      if (distanceToRoute < 15) {
        setSnappedUserPosition({
          lat: navigationRoute.geometry.coordinates[0][1],
          lng: navigationRoute.geometry.coordinates[0][0],
        });
        setLineToRoute(null);
      } else {
        setSnappedUserPosition({
          ...userPosition,
        });
        setLineToRoute(fromUserToRoute.geometry?.coordinates?.map(coord => ({ lat: coord[1], lng: coord[0] })));
      }

      let upcomingStep = null;
      let travelled = distanceTravelled;
      let durationRemaining = 0;
      for (const index in route.steps) {
        if (travelled < 0) {
          upcomingStep = route.steps[index];
          const lastIndex = index >= 1 ? index - 1 : 0;
          durationRemaining = (Math.abs(travelled) / route.steps[lastIndex].distance) * route.steps[lastIndex].duration;
          for (let i = index; i < route.steps.length; i++) {
            durationRemaining += route.steps[i].duration;
          }
          break;
        }
        travelled -= route.steps[index].distance;
      }

      if (upcomingStep != null) {
        const nextStepDistanceFromStart = distanceTravelled + Math.abs(travelled);
        setNextNavigationStep({
          distance: Math.abs(travelled),
          remainingDistance: distanceToTravel,
          remainingDuration: durationRemaining,
          maneuver: upcomingStep?.maneuver,
          description: textInstructions("v5").compile(language(), upcomingStep),
          geometry: lineSliceAlong(
            line,
            nextStepDistanceFromStart - 15,
            nextStepDistanceFromStart + 15,
            { units: "meters" },
          ).geometry?.coordinates?.map(coord => ({ lat: coord[1], lng: coord[0] })),
        });
      }
    } else {
      setSnappedUserPosition(null);
      setLineToRoute(null);
      setNextNavigationStep(null);
    }
  }, [userPosition, route, isNavigating, routeMetadata])

  const dragStartPosition = throttle((e: LeafletEvent) => {
    const pos = e.target?.getLatLng();
    if (pos) {
      routeFromHere(pos);
    }
  }, 500);

  const dragEndPosition = throttle((e: LeafletEvent) => {
    const pos = e.target?.getLatLng();
    if (pos) {
      routeToHere(pos);
    }
  }, 500);

  const analyzeRoute = async (route, signal: AbortSignal) => {
    setAnalysisLoading(true);
    try {
      const result = await fetchRouteAnalysis(
        `${process.env.REACT_APP_BACKEND_URL}/tag_distribution`, route, routingVariant, signal);
      if (signal.aborted) return;
      const { tag_distribution } = result;
      // Prepare all values before updating state so malformed optional data
      // cannot throw from a deferred React state updater and blank the page.
      const distances = (tag) => new Map(Object.entries(tag).map(([key, value]) => [key, value.distance]));
      const paths = (tag) => new Map(Object.entries(tag).map(([key, value]) =>
        [key, Object.values(value.ways).map(way => way.geometry.coordinates)]));
      const lit = distances(tag_distribution.lit);
      const litPaths = paths(tag_distribution.lit);
      const surfaces = distances(tag_distribution.surface);
      const surfacesPaths = paths(tag_distribution.surface);
      const bicyclePaths = paths(tag_distribution['class:bicycle']);
      setIlluminatedOnRoute(lit);
      setIlluminatedPaths(litPaths);
      setSurfacesOnRoute(surfaces);
      setSurfacePaths(surfacesPaths);
      setComfortInfo(result.comfort);
      setBicycleClassesPaths(bicyclePaths);
    } catch (error) {
      if (!signal.aborted) {
        console.warn("Route analysis unavailable", error);
        setAnalysisError(t('error.analysis'));
      }
    } finally {
      if (!signal.aborted) setAnalysisLoading(false);
    }
  };

  const calculateRoute = useCallback(async (startPosition, endPosition, stops, signal: AbortSignal) => {
    try {
      // Outside the extract OSRM snaps to the nearest border road, far away:
      // with any point outside Bayern BRouter calculates the whole route (#66).
      const area = await loadRoutingArea();
      if (signal.aborted) return;
      const plan = [startPosition, ...stops, endPosition];
      if (plan.some(p => !insideRoutingArea(area, p))) {
        const outside = await fetchBRouterRoute(plan, routingVariant, signal);
        if (signal.aborted) return;
        setRoute(outside);
        setRouteMetadata({ distance: outside.distance, duration: outside.duration });
        // No MunichWays analysis: coarse comfort only, no surface or lighting.
        setComfortInfo(outside.comfort);
        setBicycleClassesPaths(new Map());
        return;
      }
      const nextRoute = await fetchRoute(
        `${process.env.REACT_APP_BACKEND_URL || ''}/route/v1/bike/${[startPosition, ...stops, endPosition].map(p => `${p.lon},${p.lat}`).join(';')}?variant=${routingVariant}&steps=true&overview=full&geometries=geojson&annotations=nodes,distance&alternatives=false&continue_straight=default&junction_guidance=true`,
        signal);
      if (signal.aborted) return;
      setRoute(nextRoute);
      setRouteMetadata({ distance: nextRoute.distance, duration: nextRoute.duration });
      void analyzeRoute(nextRoute, signal);
    } catch (error) {
      if (!signal.aborted) {
        console.warn("Route unavailable", error);
        setRoutingError(error instanceof BRouterError
          ? t(error.busy ? 'error.brouterBusy' : 'error.brouter')
          : routingVariant === "direct"
            ? t('error.direct')
            : t('error.route'));
      }
    } finally {
      if (!signal.aborted) setRoutingLoading(false);
    }
  }, []);

  const transfer = React.useMemo(() => {
    if (!route?.response || !startPosition || !endPosition) return null;
    try { return createTransfer(route, [startPosition, ...plannedStops, endPosition], imported?.variant || routingVariant, routeName); }
    catch (_) { return null; }
  }, [route, startPosition, endPosition, plannedStops, routeName, imported]);
  const exportGpx = () => {
    try {
      if (transfer) download(gpxFilename(transfer.name), transferGpx(transfer));
      else if (imported?.version === 0) download(gpxFilename(routeName), trackGpx(routeName, route.geometry.coordinates, imported.plan));
      else if (route?.provider === 'brouter') download(gpxFilename(routeName), trackGpx(routeName, route.geometry.coordinates,
        [startPosition, ...plannedStops, endPosition].map(p => ({ name: compactPlaceName(p), coordinates: [Number(p.lon), Number(p.lat)] }))));
    } catch (err) { setImportError(err.message); }
  };
  const applyTransfer = (value) => {
    const plan = value.plan.map((p, i) => ({ display_name: p.name || t('place.numbered', { n: i + 1 }), place_id: -i - 1, lon: String(p.coordinates[0]), lat: String(p.coordinates[1]) }));
    setIsNavigating(false); setImported(value); setRouteName(value.name);
    setStartPosition(plan[0]); setStops(plan.slice(1, -1)); setEndPosition(plan[plan.length - 1]);
    setPendingImport(null); setImportError('');
  };
  const applyImport = () => { if (pendingImport) applyTransfer(pendingImport); };
  useEffect(() => {
    const name = linkedRouteName();
    if (!name) return;
    const controller = new AbortController();
    fetchLinkedRoute(name, controller.signal)
      .then(value => { if (!controller.signal.aborted) { applyTransfer(value); setShowLinkedRoute(true); } })
      .catch(err => { if (!controller.signal.aborted) setImportError(err.message); });
    return () => controller.abort();
    // Only on page load; applyTransfer uses nothing but state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const id = /^\/r\/([a-zA-Z0-9_-]{22,64})\/?$/.exec(window.location.pathname)?.[1];
    if (!id) return;
    const controller = new AbortController();
    fetch(`${process.env.REACT_APP_BACKEND_URL || ''}/shared_routes/${id}`, { signal: controller.signal })
      .then(async r => { if (!r.ok) throw new Error(r.status === 404 || r.status === 410 ? t('error.sharedExpired') : t('error.sharedLoad')); return r.json(); })
      .then(value => { if (!controller.signal.aborted) setPendingImport(validateTransfer(value)); })
      .catch(err => { if (!controller.signal.aborted) setImportError(err.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (pendingImport && map) map.fitBounds(pendingImport.response.routes[0].geometry.coordinates.map(p => [p[1], p[0]]));
  }, [pendingImport, map]);

  const openContextMenu = useCallback((e: LeafletMouseEvent) => {
    e.originalEvent?.preventDefault();
    setContextMenuPosition({
      left: e.originalEvent?.clientX ?? document.documentElement.clientWidth / 2,
      top: e.originalEvent?.clientY ?? document.documentElement.clientHeight / 2,
      lat: e.latlng.lat,
      lng: e.latlng.lng,
      zoom: map.getZoom(),
    });
    console.log(
      "clicked on point",
      e.latlng,
      e.originalEvent.clientX,
      e.originalEvent.clientY
    );
    return false;
  }, [map]);

  const closeContextMenu = useCallback(() => {
    setContextMenuPosition(null);
  }, []);

  const startNavigation = useCallback(() => {
    setMenuMinimized(true);
    setIsNavigating(true);
    setGpsMode("gps_fixed");
  }, []);

  useEffect(() => {
    if ("geolocation" in navigator) {
      if (gpsMode === "gps_fixed" || gpsMode === "gps_not_fixed") {
        if (geolocationWathId == null) {
          const watchId = navigator.geolocation.watchPosition((position) => {
            setUserPosition({ lat: position.coords.latitude, lng: position.coords.longitude, speed: position.coords.speed, heading: position.coords.heading });
          }, (error) => {
            console.error(error);
          }, {
            enableHighAccuracy: true,
            maximumAge: 0,
          });
          setGeolocationWatchId(watchId);
        }
      } else {
        if (geolocationWathId) {
          navigator.geolocation.clearWatch(geolocationWathId);
          setGeolocationWatchId(null);
        }
      }
    }
  }, [gpsMode, geolocationWathId, route]);

  useEffect(() => {
    if ("wakeLock" in navigator) {
      if (isNavigating) {
        navigator.wakeLock.request().then(value => setWakeLock(value))
      } else {
        wakeLock?.release().then(() => setWakeLock(null));
      }
    }
  }, [isNavigating, wakeLock]);

  const routeFromHere = useCallback(
    (position: { lat: number; lng: number }) => {
      const item = {
        display_name: `[${position.lat.toPrecision(
          8
        )}, ${position.lng.toPrecision(8)}]`,
        place_id: 1,
        lat: position.lat.toString() || "0",
        lon: position.lng.toString() || "0",
      };
      setStartSuggestions([item]);
      setStartPosition(item);
      closeContextMenu();
    },
    []
  );

  const routeToHere = useCallback((position: { lat: number; lng: number }) => {
    const item = {
      display_name: `[${position.lat.toPrecision(
        8
      )}, ${position.lng.toPrecision(8)}]`,
      place_id: 2,
      lat: position.lat.toString() || "0",
      lon: position.lng.toString() || "0",
    };
    setEndSuggestions([item]);
    setEndPosition(item);
    closeContextMenu();
  }, []);

  const stopHere = (position: { lat: number; lng: number }) => {
    setStops(previous => previous.length >= MAX_STOPS ? previous : [...previous, {
      display_name: `[${position.lat.toPrecision(8)}, ${position.lng.toPrecision(8)}]`,
      place_id: -Date.now(), lat: String(position.lat), lon: String(position.lng),
    }]);
    closeContextMenu();
  };

  useEffect(() => {
    if (map == null) return;
    const updateSearchArea = () => {
      const bounds = map.getBounds();
      setVisibleSearchArea({ west: bounds.getWest(), south: bounds.getSouth(),
        east: bounds.getEast(), north: bounds.getNorth() });
    };
    updateSearchArea();
    map.on("moveend", updateSearchArea);
    return () => {
      map.off("moveend", updateSearchArea);
      setVisibleSearchArea(null);
    };
  }, [map]);

  useEffect(() => {
    if (map != null) {
      const clearHighlight = () => {
        setHightlightSurface(null);
        setHightlightLit(null);
        setHighlightComfort(null);
      };
      map.on("contextmenu", openContextMenu);
      map.on("movestart", closeContextMenu);
      map.on("click", closeContextMenu);
      map.on("mouseover", clearHighlight);
      return () => {
        map.off("contextmenu", openContextMenu);
        map.off("movestart", closeContextMenu);
        map.off("click", closeContextMenu);
        map.off("mouseover", clearHighlight);
      };
    }
  }, [map, closeContextMenu, openContextMenu]);

  useEffect(() => {
    setNavigationPath(() => null);
    setNextNavigationStep(() => null);
    setUserPosition(() => null);
    setRoute(() => null);
    setIlluminatedOnRoute(() => null);
    setIlluminatedPaths(() => null);
    setSurfacesOnRoute(() => null);
    setSurfacePaths(() => null);
    setComfortInfo(() => null);
    setBicycleClassesPaths(() => null);
    setRouteMetadata(() => null);
    setRoutingError(null);
    setAnalysisError(null);
    setAnalysisLoading(false);
    setRoutingLoading(Boolean(startPosition && endPosition));
    const controller = new AbortController();
    const plan = [startPosition, ...plannedStops, endPosition];
    if (imported && plan.every(Boolean) && JSON.stringify(plan.map(p => [Number(p.lon), Number(p.lat)])) === JSON.stringify(imported.plan.map(p => p.coordinates))) {
      const restored = normalizeRouteResponse(imported.response);
      setRoute(restored); setRouteMetadata({ distance: restored.distance, duration: restored.duration });
      setRoutingLoading(false);
      // RadlNavi files keep the OSM nodes of the route, other tracks have none.
      if (imported.version === 1 && restored.analysis_legs?.every(leg => leg.nodes?.length > 1)) void analyzeRoute(restored, controller.signal);
      return () => controller.abort();
    }
    if (imported) setImported(null);
    const timer = setTimeout(() => {
      if (startPosition && endPosition) {
        void calculateRoute(startPosition, endPosition, plannedStops, controller.signal);
      }
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    startPosition,
    endPosition,
    plannedStops,
    imported,
  ]);

  let surfacesElement = null;
  let illuminatedElement = null;
  let comfortElement = null;

  if (startPosition != null && endPosition != null && comfortInfo != null && routeMetadata != null) {
    const categoryPercentages = COMFORT_CATEGORIES.map(category => ({
      ...category,
      percentage: comfortInfo.distribution[category.key] || 0,
    }));
    const sourceParts = comfortSourceParts(comfortInfo.sources);

    comfortElement = <div className="comfort-index">
      <div className="comfort-index-heading">
        <span>{t('comfort.title')}</span>
        <strong>{comfortInfo.sufficientCoverage && comfortInfo.index != null
          ? `${comfortInfo.index}/100`
          : t('comfort.insufficient')}</strong>
      </div>
      {comfortInfo.estimated && <small>{t('comfort.estimated')}</small>}
      <div className="comfort-bar" aria-label={t('comfort.aria', { value: comfortInfo.index == null ? t('comfort.insufficient') : t('comfort.outOf', { index: comfortInfo.index }) })}>
        {categoryPercentages
          .filter(category => category.percentage > 0)
          .map(category => <Tooltip
            key={category.key}
            arrow
            placement="top"
            title={`${t(category.labelKey)}: ${t('common.percent', { value: category.percentage })}`}
          >
            <div
              onTouchStart={() => setHighlightComfort(category.key)}
              onTouchEnd={() => setHighlightComfort(null)}
              onMouseOver={() => setHighlightComfort(category.key)}
              onMouseOut={() => setHighlightComfort(null)}
              style={{ background: category.color, flexGrow: category.percentage }}
            />
          </Tooltip>)}
      </div>
      <small>
        {t('comfort.coverage', { coverage: comfortInfo.coverage })} ·{" "}
        <Link
          href="https://www.munichways.de/berwertungskriterien-radwege/"
          target="_blank"
          rel="noreferrer"
        >{t('comfort.explanation')}</Link>
      </small>
      {sourceParts.length > 0 && <small>
        {t('comfort.sources')}:{" "}
        {sourceParts.map((part, i) => <React.Fragment key={part.key}>
          {i > 0 && " · "}
          {part.anchor == null
            ? part.text
            : <Link href={formulaPage(part.anchor)} {...FORMULA_LINK}>{part.text}</Link>}
        </React.Fragment>)}
      </small>}
    </div>;
  }


  if (startPosition != null && endPosition != null && surfacesOnRoute != null) {
    surfacesElement =
      <div style={{ display: 'flex', minHeight: '30px', border: '2px solid #666', borderRadius: 4 }}>{
        [...surfacesOnRoute.entries()]
          .sort((a, b) => a[1] - b[1])
          .map(([k, v]) => <div key={k} onTouchStart={() => setHightlightSurface(k)} onTouchEnd={() => setHightlightSurface(null)} onMouseOver={() => setHightlightSurface(k)} onMouseOut={() => setHightlightSurface(null)} id={k} style={{ background: SURFACE_COLORS.get(k) || 'gray', flexGrow: v / ([...surfacesOnRoute.values()].reduce((p, v) => p + v, 0)) * 100 }}></div>)
          .map((element) => element.key === hightlightSurface ? <Tooltip componentsProps={{
            tooltip: {
              sx: {
                backgroundColor: "black",
              }
            },
            arrow: {
              sx: {
                color: "black",
              }
            }
          }} arrow placement="top" title={translateSurface(hightlightSurface)}>{element}</Tooltip> : element)
          .reverse()
      }</div>;
  }

  if (startPosition != null && endPosition != null && illuminatedOnRoute != null) {
    illuminatedElement =
      <div style={{ display: 'flex', minHeight: '30px', marginTop: 0, border: '2px solid #666', borderRadius: 4 }}>{
        [...illuminatedOnRoute.entries()]
          .sort((a, b) => a[1] - b[1])
          .map(([k, v]) => <div key={k} onTouchStart={() => setHightlightLit(k)} onTouchEnd={() => setHightlightLit(null)} onMouseOver={() => setHightlightLit(k)} onMouseOut={() => setHightlightLit(null)} id={k} style={{ background: LIT_COLORS.get(k) || 'gray', flexGrow: v / ([...illuminatedOnRoute.values()].reduce((p, v) => p + v, 0)) * 100 }}></div>)
          .map((element) => element.key === hightlightLit ? <Tooltip componentsProps={{
            tooltip: {
              sx: {
                backgroundColor: "black",
              }
            },
            arrow: {
              sx: {
                color: "black",
              }
            }
          }} arrow placement="top" title={translateLit(hightlightLit)}>{element}</Tooltip> : element)
          .reverse()
      }</div>;
  }

  const routeMetaElement = routeMetadata ? (
    <div id="route-metadata">
      <div id="route-header" className="route-meta-heading">
        {t('route.calculated')}
      </div>
      {route?.provider === 'brouter' && <div className="route-meta-note" role="note">{t('route.brouter')}</div>}
      <div id="route-duration" className="route-meta">
        <div id="route-duration-key">{t('route.duration')}</div>
        <div id="route-duration-value">
          {routeMetadata && imported?.version !== 0
            ? t('route.minutes', { minutes: Math.round(routeMetadata.duration / 60) })
            : t('common.unknownLower')}
        </div>
      </div>
      <div id="route-distance" className="route-meta">
        <div id="route-distance-key">{t('route.distance')}</div>
        <div id="route-distance-value">
          {routeMetadata
            ? displayDistance(routeMetadata.distance)
            : t('common.unknownLower')}
        </div>
      </div>
    </div>
  ) : null;

  const drawRoute = (route: any) => {
    const sections = routeDisplaySections(route);
    const ratings = bicycleClassesPaths == null ? null : [...bicycleClassesPaths.entries()]
      .map(([key, entry]) => [key, entry.flatMap(path => withoutPushing(path, sections))]);
    return <React.Fragment>
      {sections.map((section, i) => <Polyline key={`route-${i}-${section.pushing}`}
        dashArray={section.pushing ? "6 5" : undefined}
        weight={section.pushing || hightlightLit !== null || hightlightSurface !== null || (highlightComfort !== null && route?.provider !== 'brouter') ? 3 : 8}
        positions={section.coordinates.map(([lng, lat]) => ({ lat, lng }))} color={ROUTE_BLUE} />)}
      {ratings == null ? sections.filter(section => !section.pushing).map((section, i) =>
        <Polyline key={`pending-${i}`} dashArray="2 4" color={ROUTE_BLUE} weight={2}
          positions={section.coordinates.map(([lng, lat]) => ({ lat, lng }))} />) : hightlightLit || hightlightSurface ? [] : ratings
        .filter(([key]) => highlightComfort == null || comfortCategoryForClass(key) === highlightComfort)
        .map(([key, entry]) => entry.map(
          (bicycleClassPath, i) =>
            <Polyline key={`${key}-${i}`} color={BICYCLE_CLASSES_COLORS.get(key) || RATING_COLORS.brown} dashArray={DASHED_BICYCLE_CLASSES.has(key) ? "6 5" : undefined} weight={3} positions={
              bicycleClassPath.map(
                (point) => ({ lat: point[1], lng: point[0] })
              )
            }>
              <LeafletTooltip interactive={true} sticky={true} content={translateBicycleClass(key)}>

              </LeafletTooltip>
            </Polyline>
        )
        )}
    </React.Fragment>
  };

  const drawIlluminated = () => {
    const sections = routeDisplaySections(route);
    const paths = illuminatedPaths == null ? [] : [...illuminatedPaths.entries()]
      .map(([key, entry]) => [key, entry.flatMap(path => withoutPushing(path, sections))]);
    return paths
      .filter(([key, _]) => key === hightlightLit)
      .map(([key, entry]) => entry.map(
        (litPath, i) =>
          <Polyline key={`${key}-${i}-backdrop`} color={ROUTE_BLUE} weight={8} positions={
            litPath.map(
              (point) => ({ lat: point[1], lng: point[0] })
            )
          }></Polyline>
      )
      ).concat(paths
        .filter(([key, _]) => key === hightlightLit)
        .map(([key, entry]) => entry.map(
          (litPath, i) =>
            <Polyline key={`${key}-${i}`} color={LIT_COLORS.get(key) || 'gray'} weight={4} positions={
              litPath.map(
                (point) => ({ lat: point[1], lng: point[0] })
              )
            }></Polyline>
        )
        ));
  };

  const drawSurfaces = () => {
    const sections = routeDisplaySections(route);
    const paths = surfacePaths == null ? [] : [...surfacePaths.entries()]
      .map(([key, entry]) => [key, entry.flatMap(path => withoutPushing(path, sections))]);
    return paths
      .filter(([key, _]) => key === hightlightSurface)
      .map(([key, entry]) => entry.map(
        (surfacePath, i) =>
          <Polyline key={`${key}-${i}-backdrop`} color={ROUTE_BLUE} weight={8} positions={
            surfacePath.map(
              (point) => ({ lat: point[1], lng: point[0] })
            )
          }></Polyline>
      )
      ).concat(paths
        .filter(([key, _]) => key === hightlightSurface)
        .map(([key, entry]) => entry.map(
          (surfacePath, i) =>
            <Polyline key={`${key}-${i}`} color={SURFACE_COLORS.get(key) || 'gray'} weight={4} positions={
              surfacePath.map(
                (point) => ({ lat: point[1], lng: point[0] })
              )
            }></Polyline>
        )
        ));


  };

  const goToMenu = useCallback(() => {
    setMenuMinimized(false);
    setIsNavigating(false);
  }, []);

  const showFullRoute = useCallback(() => {
    if (!map || !route) {
      return;
    }
    setMenuMinimized(true);
    window.setTimeout(() => {
      map.invalidateSize({animate: false});
      const panel = document.getElementById('route-summary');
      map.fitBounds(new LatLngBounds(route.geometry.coordinates.map((c: any) => {
        return [c[1], c[0]];
      })), {
        // Keep the flag on top and the start above the comfort panel.
        paddingTopLeft: [30, 60],
        paddingBottomRight: [60, 30 + Math.min(panel ? map.getContainer().getBoundingClientRect().bottom - panel.getBoundingClientRect().top : 0, map.getSize().y / 2)],
        maxZoom: 17, animate: false,
      });
    }, 300);
  }, [map, route]);

  useEffect(() => {
    if (!showLinkedRoute || !map || !route) return;
    // At once, and again when the comfort panel covers the lower part of the map.
    if (!analysisLoading) setShowLinkedRoute(false);
    showFullRoute();
  }, [showLinkedRoute, map, route, showFullRoute, analysisLoading]);

  useEffect(() => {
    if (map != null) {
      window.document.onresize = () => {
        map.invalidateSize();
      }
    }
  }, [map]);

  return (
    <ThemeProvider theme={RADLNAVI_THEME}>
      <div className={`App${mapBackground === 'reduced' ? ' radlnavi-basemap--reduced' : ''}`} style={{ display: 'flex' }} onResize={() => {
        if (map != null) {
          map.invalidateSize();
        }
      }}>
          <div
            id="menu"
            style={{
              display: contextMenuPosition ? 'flex' : 'none',
              left: Math.max(8, Math.min(contextMenuPosition?.left || 0, document.documentElement.clientWidth - 308)),
              top: Math.max(8, Math.min(contextMenuPosition?.top || 0, document.documentElement.clientHeight - 330)),
            }}
          >
            {contextMenuPosition && routingArea?.contains(contextMenuPosition.lat, contextMenuPosition.lng) === false ? <>
              <Typography variant="body2" sx={{ px: 1, py: 0.5 }}>{t('menu.outsideArea')}</Typography>
              <Button color="primary" sx={{ textTransform: "none" }} onClick={() => routeFromHere(contextMenuPosition)}>
                {t('route.from')}
              </Button>
              <Button color="primary" sx={{ textTransform: "none" }} onClick={() => routeToHere(contextMenuPosition)}>
                {t('route.to')}
              </Button>
              <Button color="primary" sx={{ textTransform: "none" }} disabled={stops.length >= MAX_STOPS}
                onClick={() => stopHere(contextMenuPosition)}>
                {t('route.addStop')}
              </Button>
              <Button color="primary" sx={{ textTransform: "none" }} href={formulaPage('ausserhalb')}
                {...FORMULA_LINK} onClick={closeContextMenu}>
                {t('why.formulaLink')}
              </Button>
              {mobileApp && <Button color="primary" sx={{ textTransform: "none" }} href={appLink(mobileApp)}
                onClick={closeContextMenu}>{t('app.switch')}</Button>}
            </> : <>
              <Button
                color="primary"
                sx={{ textTransform: "none" }}
                onClick={() => routeFromHere(contextMenuPosition)}
              >
                {t('route.from')}
              </Button>
              <Button
                color="primary"
                sx={{ textTransform: "none" }}
                onClick={() => routeToHere(contextMenuPosition)}
              >
                {t('route.to')}
              </Button>
              <Button color="primary" sx={{ textTransform: "none" }}
                disabled={stops.length >= MAX_STOPS}
                onClick={() => stopHere(contextMenuPosition)}>
                {t('route.addStop')}
              </Button>
              <StreetDetailsControl mode={ratingLayers.has('formel') || ratingLayers.has('munichways') || !rvClasses.size ? 'all'
                  : rvClasses.size === 2 ? 'priority' : rvMain ? 'priority-main' : 'priority-district'}
                query={contextMenuPosition} onHighlight={setHighlightedStreet}
                ratedWayAt={ratingLayers.has('formel') || ratingLayers.has('munichways') ? cyclingRatingLayer.wayAt : undefined} />
            </>}
          </div>

        {mapBackground === 'radkarte' && !radkarteFailed &&
          <RadkarteBackground map={map} onFailure={onRadkarteFailure} coarseRatings={ratingLayers.has('formel')} />}
        {/* Street names and house numbers over the aerial images, as in the BayernAtlas.
            Without WebGL the aerial images stay without labels. */}
        {mapBackground === 'bavaria-aerial' && !radkarteFailed &&
          <RadkarteBackground key="aerial-labels" map={map} onFailure={onRadkarteFailure} labelsOnly />}
        <MapBackgroundControl value={mapBackground} onChange={setMapBackground} reducedLabel={t('map.reduced')}
          ratings={ratingLayers} onRatingsChange={setRatingLayers}
          boundaries={boundaryLayers} onBoundariesChange={setBoundaryLayers}
          onChooseRoute={() => setRvBarOpen(true)} />
        {rvBarOpen && <RvRouteBar routes={rvRoutes} selected={rvSelected}
          onSelect={name => {
            setRvSelected(name);
            const route = rvRoutes.find(item => item.name === name);
            if (route && map) map.fitBounds(route.bounds, { padding: [30, 30] });
          }}
          onClose={() => { setRvBarOpen(false); setRvSelected(null); }} />}
        <DistrictLayer map={map} visible={boundaryLayers.has('districts')} streetSelection={contextMenuPosition || highlightedStreet} />
        <RegionLayer map={map} visible={boundaryLayers.has('regions')} />

        <Tooltip title={t('legend.title')}>
          <IconButton
            aria-label={t('legend.open')}
            onClick={() => setShowLegend(true)}
            sx={{
              position: "absolute",
              top: 136,
              right: 10,
              width: 44,
              height: 44,
              zIndex: 1000,
              backgroundColor: "white",
              boxShadow: 2,
              "&:hover": { backgroundColor: "#f5f5f5" },
            }}
          >
            <LegendColorsIcon />
          </IconButton>
        </Tooltip>

        {menuMinimized ?
          <React.Fragment>
            <Fab color="primary" onClick={() => goToMenu()} style={{ position: "absolute", top: 15, left: 15, zIndex: 1 }}>
              <MenuOpen sx={{ transform: "scaleX(-1);" }} />
            </Fab>
            {isNavigating ?
              <Tooltip title={t('route.fullRoute')}>
                <Fab color="primary" onClick={() => {
                  setIsNavigating(false);
                  showFullRoute();
                }} style={{ position: "absolute", top: 15, left: 85, zIndex: 1 }}>
                  <FitScreen />
                </Fab></Tooltip> :
              <Tooltip title={t('route.startInteractive')}>
                <Fab color="primary" onClick={() => setIsNavigating(true)} style={{ position: "absolute", top: 15, left: 85, zIndex: 1 }}>
                  <Directions />
                </Fab>
              </Tooltip>
            }
          </React.Fragment> : null}

        {menuMinimized && !isNavigating && route && comfortElement && surfacesElement && illuminatedElement ?
          <div id="route-summary" style={{
            padding: 10,
            display: "flex",
            left: 15,
            bottom: 15,
            right: 15,
            minHeight: 150,
            position: "absolute",
            flexDirection: 'column',
            backgroundColor: "white",
            boxShadow: "0 0 5px 0 black",
            borderRadius: 10,
            zIndex: 1,
          }}>
            {comfortElement}
            <div style={{ height: 10 }}></div>
            {surfacesElement}
            <div style={{ height: 10 }}></div>
            {illuminatedElement}
          </div> : null}

        <Drawer sx={{".MuiDrawer-paper": {overflowY: "auto", overflowX: "hidden", display: "block", width: "min(360px, 100vw)"}, width: menuMinimized ? 0 : "min(360px, 100vw)", flexShrink: 0}}
                variant="persistent" anchor="left" open={!menuMinimized} onClose={() => setMenuMinimized(true)}
                onOpen={() => setMenuMinimized(false)}>

          <div className="planner-panel">
          <header className="planner-header">
            <div className="planner-brands">
              <img src="logo.svg" alt="RadlNavi Logo" />
              <img src="logo-munichways.svg" alt="MunichWays Logo" />
            </div>
            <ToggleButtonGroup size="small" exclusive value={lang} aria-label={t('language.label')}
              onChange={(_, next) => { if (next) chooseLanguage(next); }}>
              {LANGUAGES.map(code => <ToggleButton key={code} value={code} aria-label={t(`language.${code}`)}
                lang={code} sx={{ py: 0.25, px: 1 }}>{code.toUpperCase()}</ToggleButton>)}
            </ToggleButtonGroup>
            <IconButton aria-label={t('menu.hide')} size="small" onClick={() => setMenuMinimized(true)}>
              <MenuOpen />
            </IconButton>
          </header>
          <Typography className="planner-tagline">{t('menu.tagline')}</Typography>
          <div className="routing">
            {routingVariant === "direct" && (
              <Typography role="status" style={{padding: "8px 16px", fontWeight: "bold", background: "#e3f2fd"}}>
                {t('menu.directTest')}
              </Typography>
            )}
            <Button component="label" className="planner-import" size="small">{t('gpx.import')}
              <input hidden type="file" accept=".gpx,application/gpx+xml" onChange={async e => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (!file) return;
                try { if (file.size > MAX_TRANSFER_BYTES) throw new Error(t('transfer.gpxTooLarge')); setPendingImport(readTransferGpx(await file.text())); setImportError(''); }
                catch (err) { setImportError(err.message); }
              }} />
            </Button>
            {importError && <Typography role="alert" color="error" sx={{ m: 2 }}>{importError}</Typography>}
            <div className="planner-place">
              <Autocomplete
                  id="start"
                  filterOptions={(x) => x}
                  value={startPosition}
                  onInputChange={(_props, newValue: string, _reason) => {
                    console.log("set value", newValue);
                    setStartValue(newValue);
                  }}
                  clearOnBlur={false}
                  onChange={(e, newValue) => {
                    console.log("selected", newValue);
                    setStartPosition(newValue);
                    if (newValue) {
                      map?.setView([Number(newValue.lat), Number(newValue.lon)], Math.max(map.getZoom(), 16));
                    }
                    if (newValue == null) {
                      setRoute(null);
                      setRouteMetadata(null);
                    }
                  }}
                  options={startSuggestions}
                  renderOption={placeOptionRenderer()}
                  getOptionLabel={(option: NominatimItem | null) =>
                      !option ? "" : option.display_name
                  }
                  size="small"
                  sx={{ flex: 1, minWidth: 0 }}
                  noOptionsText={emptySearchText(startValue, startSearchedFor, t('place.searchHint'))}
                  renderInput={(params) => (
                      <TextField
                          {...params}
                          label={t('place.start')}
                          variant="outlined"
                          fullWidth
                      />
                  )}
              />
              <Tooltip title={t('place.useCurrent')} arrow>
                <IconButton color="primary"
                            onClick={() => navigator.geolocation.getCurrentPosition(setCurrentPositionAsStart)}><LocationSearching/></IconButton>
              </Tooltip>
            </div>
            <RouteStops stops={stops} onChange={setStops} />
            <div className="planner-place">
              <Autocomplete
                  id="end"
                  filterOptions={(x) => x}
                  value={endPosition}
                  clearOnBlur={false}
                  onInputChange={(_props, newValue: string, _reason) => {
                    console.log("set value", newValue);
                    setEndValue(newValue);
                  }}
                  onChange={(e, newValue) => {
                    console.log("selected", newValue);
                    setEndPosition(newValue);
                    if (newValue) {
                      map?.setView([Number(newValue.lat), Number(newValue.lon)], Math.max(map.getZoom(), 16));
                    }
                    if (newValue == null) {
                      setRoute(null);
                      setRouteMetadata(null);
                    }
                  }}
                  options={endSuggestions}
                  renderOption={placeOptionRenderer()}
                  getOptionLabel={(option: NominatimItem | null) =>
                      !option ? "" : option.display_name
                  }
                  size="small"
                  sx={{ flex: 1, minWidth: 0 }}
                  noOptionsText={emptySearchText(endValue, endSearchedFor, t('place.searchHint'))}
                  renderInput={(params) => (
                      <TextField
                          {...params}
                          label={t('place.destination')}
                          variant="outlined"
                          fullWidth
                      />
                  )}
              />
              <Tooltip title={t('route.reverse')} placement="top" arrow>
                <IconButton disabled={startPosition == null || endPosition == null} color="primary" onClick={() => {
                  const tmp = startPosition;
                  setStartPosition(endPosition);
                  setEndPosition(tmp);
                  setStops([...stops].reverse());
                }}><SwapVert></SwapVert></IconButton>
              </Tooltip>
            </div>
            {routingError && <Typography role="alert" color="error" sx={{m: 2}}>{routingError}</Typography>}
            {analysisError && <Typography role="status" sx={{m: 2}}>{analysisError}</Typography>}
            {routingError && <Button onClick={() => setEndPosition({...endPosition})}>{t('common.retry')}</Button>}
            <TextField label={t('route.name')} value={routeName} onChange={e => setRouteName(e.target.value)} inputProps={{ maxLength: 200 }} size="small" />
            {routeMetaElement}
            {route && map ? <Button variant="contained" startIcon={<CenterFocusWeak/>}
                onClick={showFullRoute}>{t('route.show')}</Button> : null}
            {(routingLoading || analysisLoading) ? <LinearProgress sx={{height: 4, borderRadius: 4}}/> : null}
            {comfortElement}
            <div className="planner-actions">
              {route != null ? <Button variant="outlined" onClick={exportGpx}
                  disabled={!transfer && imported?.version !== 0 && route?.provider !== 'brouter'} startIcon={<Download/>}>
                {t('gpx.download')}
              </Button> : null}
              {/* BRouter routes are not shared or handed to the app (#66). */}
              {route?.provider !== 'brouter' && <RouteShare transfer={transfer} />}
            </div>
            <details className="planner-more">
              <summary>{t('menu.more')}</summary>
              <div className="planner-more-content">
                {route != null && imported?.version !== 0 ? <Button variant="outlined"
                    onClick={startNavigation} startIcon={<PlayArrow/>}>{t('route.startNavigation')}</Button> : null}
                {surfacesElement && <section aria-label={t('menu.surface')}>
                  <Typography variant="subtitle2">{t('menu.surface')}</Typography>
                  {surfacesElement}
                </section>}
                {illuminatedElement && <section aria-label={t('menu.lighting')}>
                  <Typography variant="subtitle2">{t('menu.lighting')}</Typography>
                  {illuminatedElement}
                </section>}
                <PriorityNetworkLayer map={map as any} classes={rvClasses} active={rvBarOpen} selected={rvSelected}
                  names={rvBarOpen || !(ratingLayers.has('formel') || ratingLayers.has('munichways'))}
                  onSelect={onRvLabel} onRoutes={setRvRoutes} />
                <Button variant="text" size="small" sx={{ color: 'text.secondary' }} onClick={() => setShowRouteInspector(true)}>{t('menu.checkInstructions')}</Button>
                <Link component="button" underline="hover" onClick={() => setShowAbout(true)}>
                  {t('menu.about')}
                </Link>
                <Link href="mailto:mail@munichways.de?subject=Feedback%20zu%20RadlNavi" underline="hover">
                  {t('menu.feedback')}
                </Link>
                <Link component="button" underline="hover" onClick={() => setShowImpressum(true)}>
                  {t('menu.imprint')}
                </Link>
                <div className="planner-versions">
                  <strong>{t('menu.versions')}</strong>
                  <VersionLink label="FE" version={process.env.REACT_APP_VERSION || "local"}
                               commit={process.env.REACT_APP_COMMIT}/>
                  {versionInfo == null ? <span>{t('menu.versionsLoading')}</span> : <>
                    <span> · </span><VersionLink label="BE" version={versionInfo.backend} commit={versionInfo.backendCommit}/>
                    <span> · </span><VersionLink label="Routing" version={versionInfo.routing} commit={versionInfo.routingCommit}/>
                    <span> · OSRM {versionInfo.osrm}</span>
                  </>}
                </div>
              </div>
            </details>
          </div>
          </div>
        </Drawer>

        <div style={{
          position: "absolute",
          right: 60,
          top: 10,
          zIndex: 1000,
          background: "white",
        }}>
          <ToggleButtonGroup
            color="primary"
            value={gpsMode}
            exclusive
            onChange={(e, newGpsMode) => {
              setGpsMode(newGpsMode);
          }}
          >
            <ToggleButton size="small" value="gps_off"><Tooltip title={t('gps.off')}><GpsOff /></Tooltip></ToggleButton>
            <ToggleButton size="small" value="gps_not_fixed"><Tooltip title={t('gps.show')}><GpsNotFixed /></Tooltip></ToggleButton>
            <ToggleButton size="small" value="gps_fixed"><Tooltip title={t('gps.follow')}><GpsFixed /></Tooltip></ToggleButton>
          </ToggleButtonGroup>
        </div>

        {isNavigating && nextNavigationStep ? <div style={{
          position: "absolute",
          left: 10,
          right: 10,
          bottom: 20,
          zIndex: 1000,
          background: "#00BCF2",
          padding: 10,
          borderRadius: 10,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "stretch",
        }}>

        {nextNavigationStep.maneuver.type != "arrive" ?
          <div style={{
            position: "absolute",
            top: 10,
            zIndex: 1100,
            background: "#000",
            padding: 10,
            borderRadius: 10,
            transform: "translate(-50%,-100%)",
            width: "max-content",
            left: "50%",
            color: "white",
            textAlign: "center",
          }}>
              {t('route.arrivalIn')} <b>{t('route.aboutMinutes', { minutes: Math.ceil(nextNavigationStep.remainingDuration / 60) })}</b> ({(Math.round(nextNavigationStep.remainingDistance / 100) / 10).toLocaleString(locale())} km)
          </div> : null}
      
          {nextNavigationStep.maneuver.type != "arrive" && nextNavigationStep.maneuver?.modifier == null ? <div style={{ flexGrow: 1 }}></div> :
            <div style={{
              backgroundImage: `url(./${nextNavigationStep.maneuver?.type == "arrive" ? "arrive" : "maneuver_" + nextNavigationStep.maneuver.modifier.replaceAll(" ", "_")}.svg)`,
              backgroundRepeat: "no-repeat",
              flexGrow: 1,
              minWidth: 70,
              backgroundPositionY: "center",
            }}>
            </div>}

          <div style={{ textAlign: "left", flexGrow: 1 }}>
            <span style={{ fontSize: "2rem" }}>{Math.round(nextNavigationStep.distance / 10) * 10}m</span><br />
            <i>{nextNavigationStep.description}</i>
          </div>
        </div> : null}

        <LeafletMap
          className="map"
          center={[initialView.lat, initialView.lng]}
          zoom={initialView.zoom}
          zoomSnap={0.5}
          zoomDelta={0.5}
          maxZoom={MAP_MAX_ZOOM}
          zoomAnimation={true}
          zoomControl={false}
          ref={setMap}
          rotate={true}
          tapHold={true}
        >
          {mapBackground === 'radkarte' && !radkarteFailed ? null : <TileLayer
            key={mapBackground === 'bavaria-aerial' ? 'bavaria-aerial' : 'osm'}
            className="radlnavi-basemap"
            zIndex={1}
            attribution={mapBackground === 'bavaria-aerial'
              ? '&copy; Datenquellen: <a href="https://geodaten.bayern.de/">Bayerische Vermessungsverwaltung</a>, Europäische Union, enthält Copernicus Sentinel-2 Daten 2018, verarbeitet durch das Bundesamt für Kartographie und Geodäsie (BKG)'
              : '&copy; <a href="https://osm.org/copyright">OpenStreetMap</a> contributors'}
            url={mapBackground === 'bavaria-aerial'
              ? 'https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}'
              : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'}
            // OSM and the aerial images have tiles up to 19; closer up Leaflet
            // enlarges them (as the BayernAtlas does), e.g. for screenshots.
            maxNativeZoom={19}
            maxZoom={MAP_MAX_ZOOM}
          />}
          {inspectedStep?.maneuver?.location && <Marker icon={inspectMarkerIcon}
            position={[inspectedStep.maneuver.location[1], inspectedStep.maneuver.location[0]]}>
            <Popup>{t('inspect.popup')}: {inspectedStep.maneuver.type} / {inspectedStep.maneuver.modifier || '—'}
              <button onClick={() => { setInspectedStep(null); setShowRouteInspector(true); }}>{t('inspect.backToList')}</button>
            </Popup>
          </Marker>}
          {inspectedStep?.geometry?.type === 'LineString' && <Polyline color="#d65a00" weight={7}
            positions={inspectedStep.geometry.coordinates.map(([lon, lat]) => [lat, lon])} />}
          {startPosition != null ? (
            <Marker
              icon={startMarkerIcon}
              alt={t('place.start')}
              draggable={true}
              eventHandlers={{
                drag: (e) => dragStartPosition(e),
              }}
              position={[
                parseFloat(startPosition.lat),
                parseFloat(startPosition.lon),
              ]}
            >
              <Popup>{startPosition.display_name}</Popup>
            </Marker>
          ) : null}
          {endPosition != null ? (
            <Marker
              icon={destinationMarkerIcon}
              alt={t('place.destination')}
              draggable={true}
              eventHandlers={{
                drag: (e) => dragEndPosition(e),
              }}
              position={[
                parseFloat(endPosition.lat),
                parseFloat(endPosition.lon),
              ]}
            >
              <Popup>{endPosition.display_name}</Popup>
            </Marker>
          ) : null}
          {userPosition != null && gpsMode === "gps_fixed" ? (
            <Marker
            icon={userMarkerIcon}
            draggable={false}
            position={[
              snappedUserPosition?.lat || userPosition.lat,
              snappedUserPosition?.lng || userPosition.lng,
            ]}
          ></Marker>
          ) : userPosition != null && gpsMode === "gps_not_fixed" ? <RotatedMarker
          icon={userMarkerIcon}
          draggable={false}
          position={[
            snappedUserPosition?.lat || userPosition.lat,
            snappedUserPosition?.lng || userPosition.lng,
          ]}
          rotationAngle={userPosition.heading || 0}
          rotationOrigin={"center center"}
        ></RotatedMarker> : null}
          {stops.map((p, i) => p && <Marker key={`stop-${i}`} icon={stopMarkerIcon(i + 1)} alt={t('stops.label', { n: i + 1 })} draggable position={[Number(p.lat), Number(p.lon)]}
            eventHandlers={{ dragend: e => { const pos = e.target.getLatLng(); setStops(stops.map((s, j) => j === i ? { ...s, lat: String(pos.lat), lon: String(pos.lng) } : s)); } }}><Popup>{t('stops.label', { n: i + 1 })}: {p.display_name}</Popup></Marker>)}
          {pendingImport && <Polyline color="#0057D9" dashArray="8 6" positions={pendingImport.response.routes[0].geometry.coordinates.map(p => [p[1], p[0]])} />}
          {route != null && startPosition != null && endPosition != null
            ? drawRoute(route)
            : null}
          {illuminatedPaths != null && startPosition != null && endPosition != null && hightlightLit !== null ? drawIlluminated() : null}
          {surfacePaths != null && startPosition != null && endPosition != null && hightlightSurface !== null ? drawSurfaces() : null}
          {!isNavigating || navigationPath == null || route == null || lineToRoute == null ? null :
            <Polyline color="red" dashArray="7 7" weight={4} positions={
              lineToRoute
            }></Polyline>
          }
          {highlightedStreet && <Polyline positions={highlightedStreet.geometry.coordinates.map(([lng, lat]) => [lat, lng])}
            pathOptions={{ color: '#8E24AA', weight: 9, opacity: 0.85 }} interactive={false} />}
        </LeafletMap>
      </div>

      {navigationPath == null || route == null || lineToRoute == null || !isNavigating ? null :
        <Button
          variant="contained"
          color="warning"
          style={{
            position: "fixed",
            top: "20vh",
            left: "50%",
            transform: "translateX(-50%)"
          }} onClick={() => routeFromHere(lineToRoute[0])}>{t('route.recalculate')}</Button>
      }

      <Dialog open={Boolean(pendingImport)} onClose={() => setPendingImport(null)}>
        <DialogTitle>{t('import.title')}</DialogTitle>
        <DialogContent>{pendingImport && <>
          <p>{pendingImport.name} · {(pendingImport.response.routes[0].distance / 1000).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km · {pendingImport.plan.length - 2} {pendingImport.plan.length === 3 ? t('import.stop') : t('import.stops')}</p>
          <p>{t('import.dashed')} {pendingImport.version === 1 ? t('import.withInstructions') : t('import.trackOnly')}</p>
          <p>{t('import.original')}</p>
          <p>{t('import.app')}</p>
          <p>{t('import.install')} <a href="https://play.google.com/store/apps/details?id=com.munichways.app">Android</a> · <a href="https://apps.apple.com/app/id1534934984">iPhone</a>.</p>
          <Button onClick={() => download(gpxFilename(pendingImport.name), pendingImport.version === 1 ? transferGpx(pendingImport) : trackGpx(pendingImport.name, pendingImport.response.routes[0].geometry.coordinates, pendingImport.plan))}>{t('gpx.download')}</Button>
        </>}</DialogContent>
        <DialogActions><Button onClick={() => setPendingImport(null)}>{t('common.cancel')}</Button><Button onClick={applyImport}>{t('import.apply')}</Button></DialogActions>
      </Dialog>
      <RouteInspector open={showRouteInspector} onClose={() => setShowRouteInspector(false)}
        route={route} variant={routingVariant} onMap={step => {
          setInspectedStep(step);
          setGpsMode('gps_off');
          map?.setView([step.maneuver.location[1], step.maneuver.location[0]], 19);
        }} />
      <AboutDialog open={showAbout} onClose={() => setShowAbout(false)} />
      <SourcesDialog open={showSources} onClose={() => setShowSources(false)} />

      <Dialog open={showLegend} onClose={() => setShowLegend(false)}>
        <DialogTitle>{t('legend.title')}</DialogTitle>
        <DialogContent>
          {RATING_LEGEND.map(({color, labelKey, dashed}) => (
            <div key={labelKey} style={{display: "flex", alignItems: "center", gap: 12, margin: "12px 0"}}>
              <span style={{
                display: "inline-block",
                width: 54,
                height: 4,
                background: dashed
                  ? `repeating-linear-gradient(to right, ${color} 0 8px, transparent 8px 13px)`
                  : color,
              }} />
              <Typography>{t(labelKey)}</Typography>
            </div>
          ))}
          <Typography sx={{ mt: 2 }}>
            <Link href={formulaPage()} {...FORMULA_LINK}>{t('legend.formulaLink')}</Link>
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowLegend(false)}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={showImpressum}>
        <DialogTitle>{t('menu.imprint')}</DialogTitle>
        <DialogContent>
          {lang === 'en' ? <DialogContentText>
            RadlNavi is provided and developed by MunichWays.<br /><br />
            Florian Schnell developed the original <a href="https://www.radlnavi.de"
              target="_blank" rel="noreferrer">RadlNavi</a>.<br /><br />
            All information on data protection and the responsible body is in the <a
              href="https://www.munichways.de/datenschutzerklaerung-app/"
              target="_blank" rel="noreferrer">privacy policy for the MunichWays app</a> (German).<br /><br />
            The <a href="https://www.munichways.de/nutzungbedingungen-app/"
              target="_blank" rel="noreferrer">terms of use for the MunichWays app</a> (German) also apply.
          </DialogContentText> : <DialogContentText>
            RadlNavi wird von MunichWays angeboten und weiterentwickelt.<br /><br />
            Florian Schnell hat das ursprüngliche <a href="https://www.radlnavi.de"
              target="_blank" rel="noreferrer">RadlNavi</a> entwickelt.<br /><br />
            Alle Angaben zum Datenschutz und zur verantwortlichen Stelle stehen in der <a
              href="https://www.munichways.de/datenschutzerklaerung-app/"
              target="_blank" rel="noreferrer">Datenschutzerklärung für die MunichWays App</a>.<br /><br />
            Ergänzend gelten die <a href="https://www.munichways.de/nutzungbedingungen-app/"
              target="_blank" rel="noreferrer">Nutzungsbedingungen für die MunichWays App</a>.
          </DialogContentText>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowImpressum(false)}>{t('common.close')}</Button>
        </DialogActions>
      </Dialog>
    </ThemeProvider >
  );
}

export default App;
