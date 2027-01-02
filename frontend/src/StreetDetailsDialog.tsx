import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, LinearProgress } from '@mui/material';
import { StreetCandidate, StreetFeature, StreetNetworkMode, StreetProperties, StreetSearchResult, streetLinks, streetName, streetRating, streetText, streetTextParts, streetSourceLabel, streetOsmText, streetWidth } from './streetDetails';
import { StreetDetailsClient } from './streetDetailsClient';
import FloatingMapWindow from './FloatingMapWindow';
import MapillaryPreview from './MapillaryPreview';
import { language, MessageKey, t } from './i18n';
import { RatedWay } from './cyclingRatingLayer';
import { RV_CLASS_LABELS, RvClass } from './rvRoutes';
import { explainRating, FORMULA_LINK, formulaPage, stepLabel } from './ratingReason';
import { useLanguage } from './useLanguage';

export type StreetQuery = { lat: number; lng: number; zoom: number };
type Props = { query: StreetQuery | null; onHighlight: (feature: StreetFeature | null) => void; mode?: StreetNetworkMode;
  // The rated way of the #57 rating map at a position, for ways without V20 data.
  ratedWayAt?: (lat: number, lng: number) => Promise<RatedWay | null> };

// The Bezirksnetz has no route pages of its own.
const PRIORITY_NETWORK_URL = 'https://www.munichways.de/unsere-radlvorrang-strecken/';

// Map of the measures that are decided, under construction or done.
const STATUS_MAP_URL = 'https://www.munichways.de/karte-status-umsetzung/';

const RATING_COLOR_NAMES: Record<number, string> = { 2: 'green', 1: 'yellow', [-1]: 'red', [-2]: 'black' };

// Ways outside the MunichWays data (Masterliste/V20): colour, why it has this
// colour, and the OSM way where the data can be checked.
function RatedWayFields({ way }: { way: RatedWay }) {
  useLanguage();
  const rating = streetRating({ color: RATING_COLOR_NAMES[way.rating] });
  const explanation = explainRating(way.reason, way.source);
  return <>
    <p><span className="street-rating-dot" style={{ backgroundColor: rating.color }} />{rating.label}
      {' – '}{t(way.source === 'munichways' ? 'street.sourceClassBicycle' : 'street.sourceFormula')}</p>
    {explanation && <section aria-label={t('why.title')}>
      <h3 className="street-detail-name">{t('why.title')}</h3>
      <ul className="rating-reason">{explanation.lines.map((line, i) => <li key={i}>
        {line.text}{line.steps !== undefined && <>{' → '}{stepLabel(line.steps)}</>}
      </li>)}</ul>
    </section>}
    <p><a href={formulaPage(way.source === 'munichways' ? 'osm-bewertungs-level' : undefined)} {...FORMULA_LINK}>
      {t(way.source === 'munichways' ? 'why.levelLink' : 'why.formulaLink')}</a></p>
    <p><a href={`https://www.openstreetmap.org/way/${way.id}`} target="_blank" rel="noopener noreferrer">{t('street.osmWay', { id: way.id })}</a></p>
    <p className="street-snapshot">{t('street.osmFix')}</p>
  </>;
}

function DetailFields({ properties: p }: { properties: StreetProperties }) {
  useLanguage();
  const rating = streetRating(p);
  const row = (label: string, value: unknown) => {
    const parts = streetTextParts(value);
    return parts.length ? <div className="street-detail-row" key={label}><dt>{label}:</dt>{' '}<dd>{parts.map((part, i) => part.url
      ? <a key={i} href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a>
      : <React.Fragment key={i}>{part.text}</React.Fragment>)}</dd></div> : null;
  };
  const links = (label: string, value: unknown) => streetLinks(value)
    .map(link => <div className="street-detail-row" key={`${label}-${link.url}`}><dt>{label}:</dt>{' '}<dd>
      <a href={link.url} target="_blank" rel="noopener noreferrer">{link.title}</a>
    </dd></div>);
  const status = streetText(p.munichways_status_implementation);
  const statusRow = status && <div className="street-detail-row" key="status"><dt>{t('street.status')}:</dt>{' '}<dd>
    <a href={STATUS_MAP_URL} target="_blank" rel="noopener noreferrer">{status}</a></dd></div>;
  const priority = RV_CLASS_LABELS[p.rv_class as RvClass];
  const priorityRow = p.rv_class === 'district'
    ? links(t('street.priorityNetwork'), `<a href="${PRIORITY_NETWORK_URL}">${t(priority)}</a>`)
    : [row(t('street.priorityNetwork'), priority && t(priority))];
  const section = (title: string, items: React.ReactNode[], expanded = false) => {
    const children = React.Children.toArray(items);
    return children.length ? <details open={expanded || undefined} className="street-detail-section">
      <summary>{title}</summary><dl>{children}</dl></details> : null;
  };
  return <>
    <h3 className="street-detail-name">{streetName(p)}</h3>
    <p><span className="street-rating-dot" style={{ backgroundColor: rating.color }} />{rating.label}
      {rating.bicycleClass !== undefined && ` · ${t('street.osmRating', { value: streetOsmText('osm_class_bicycle', rating.bicycleClass) || '' })}`}</p>
    {streetText(p.osm_name) && streetText(p.munichways_name) && <dl>
      {row('OSM', p.osm_name)}{row('MunichWays', p.munichways_name)}
    </dl>}
    {section(t('street.current'), [
      row(t('street.currentSituation'), p.munichways_current), row(t('street.description'), p.munichways_description),
      ...links(t('street.route'), p.rv_route_link), ...priorityRow,
      row(t('street.neuralgic'), p.munichways_neuralgic_point), row(t('street.highway'), streetOsmText('osm_highway', p.osm_highway)),
      row(t('street.surface'), streetOsmText('osm_surface', p.osm_surface)), row(t('street.smoothness'), streetOsmText('osm_smoothness', p.osm_smoothness)), row(t('street.bicycle'), streetOsmText('osm_bicycle', p.osm_bicycle)),
      row(t('street.access'), streetOsmText('osm_access', p.osm_access)), row(t('street.width'), streetWidth(p.osm_width)),
      row(t('street.lit'), streetOsmText('osm_lit', p.osm_lit)),
    ], true)}
    {section(t('street.planning'), [
      row(t('street.target'), p.munichways_target), ...links(t('street.measureCategory'), p.munichways_measure_category_link),
      statusRow, row(t('street.netPlan'), p.munichways_net_type_plan),
      row(t('street.netTarget'), p.munichways_net_type_target), ...links(t('street.district'), p.munichways_district_link),
    ])}
    {section(t('street.moreLinks'), [...links(t('street.link'), p.munichways_links), ...links('Mapillary', p.munichways_mapillary_link)])}
    {section(t('street.technical'), [row(t('street.mwId'), p.munichways_id), row(t('street.osmId'), p.osm_id),
      ...links('OpenStreetMap', /^\d+$/.test(String(p.osm_id)) ? `https://www.openstreetmap.org/way/${p.osm_id}` : undefined),
    ])}
  </>;
}

/** One owner for menu search, dialog loads and cancellation; route state is never touched. */
export default function StreetDetailsControl({ query, onHighlight, mode = 'all', ratedWayAt }: Props) {
  useLanguage();
  // Worker and client errors are German; English shows a general message (#37).
  const message = (error: Error, fallback: MessageKey) => language() === 'de' && error.message ? error.message : t(fallback);
  const clientRef = useRef<StreetDetailsClient>();
  const [search, setSearch] = useState<StreetSearchResult | null>(null);
  const [windowSearch, setWindowSearch] = useState<StreetSearchResult | null>(null);
  const [searchError, setSearchError] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<StreetCandidate | null>(null);
  const [properties, setProperties] = useState<StreetProperties | null>(null);
  const [detailError, setDetailError] = useState('');
  const [detailRetry, setDetailRetry] = useState(0);
  const [detailBusy, setDetailBusy] = useState(false);
  const [ratedWay, setRatedWay] = useState<RatedWay | null>(null);
  const [windowWay, setWindowWay] = useState<RatedWay | null>(null);
  if (!clientRef.current) clientRef.current = new StreetDetailsClient();
  useEffect(() => () => clientRef.current?.dispose(), []);
  useEffect(() => { setOpen(false); setSelected(null); setProperties(null); onHighlight(null); }, [mode, onHighlight]);

  useEffect(() => {
    const controller = new AbortController();
    setSearch(null); setSearchError(''); setSearchBusy(false); setRatedWay(null);
    // Panning/clicking the map closes only the context menu, not the floating window.
    if (!query) return () => controller.abort();
    setOpen(false); setSelected(null); setProperties(null); onHighlight(null);
    if (query.zoom < 14) return () => controller.abort();
    setSearchBusy(true);
    ratedWayAt?.(query.lat, query.lng)
      .then(way => { if (!controller.signal.aborted) setRatedWay(way); })
      .catch(() => {});  // the V20 search reports its own errors
    clientRef.current!.search(query.lat, query.lng, query.zoom, controller.signal, mode)
      .then(result => { if (!controller.signal.aborted) setSearch(result); })
      .catch(error => { if (!controller.signal.aborted) setSearchError(message(error, 'street.searchFailed')); })
      .finally(() => { if (!controller.signal.aborted) setSearchBusy(false); });
    return () => controller.abort();
  }, [query, searchRetry, onHighlight, mode, ratedWayAt]);

  useEffect(() => {
    const controller = new AbortController();
    setProperties(null); setDetailError(''); setDetailBusy(false);
    onHighlight(open ? selected : null);
    if (open && windowSearch && selected) {
      setDetailBusy(true);
      clientRef.current!.details(windowSearch.manifest, selected.id, controller.signal)
        .then(p => { if (!controller.signal.aborted) setProperties(p); })
        .catch(error => { if (!controller.signal.aborted) setDetailError(message(error, 'street.loadFailed')); })
        .finally(() => { if (!controller.signal.aborted) setDetailBusy(false); });
    }
    return () => controller.abort();
  }, [open, windowSearch, selected, detailRetry, onHighlight]);

  const close = () => { setOpen(false); onHighlight(null); };
  const v20Found = Boolean(search && search.candidates.length);
  const showDetails = () => {
    setWindowWay(v20Found ? null : ratedWay);
    setWindowSearch(v20Found ? search : null);
    setSelected(search?.candidates.length === 1 ? search.candidates[0] : null);
    setOpen(true);
  };
  return <>
    {query && <div className="street-menu-status" aria-live="polite">
      {query.zoom < 14 ? <p>{t('street.zoomIn')}</p> : searchBusy ? <p role="status">{t('street.searching')}</p> :
        searchError ? <><p role="alert">{searchError}</p><Button onClick={() => setSearchRetry(v => v + 1)}>{t('street.searchRetry')}</Button></> :
          v20Found || ratedWay ? <Button onClick={showDetails}>{t('street.show')}</Button> : null}
    </div>}
    <FloatingMapWindow open={open} onClose={close} title={t('street.title')}>
        {properties && <MapillaryPreview properties={properties} />}
        {windowSearch && windowSearch.candidates.length > 1 && <>
          <p>{t('street.several')}</p>
          <div className="street-candidates" role="group" aria-label={t('street.choose')}>
            {windowSearch.candidates.map(candidate => <Button key={candidate.id} variant={selected?.id === candidate.id ? 'contained' : 'outlined'}
              aria-pressed={selected?.id === candidate.id} onClick={() => setSelected(candidate)}>
              {streetName(candidate.properties)} · {streetRating(candidate.properties).label} · OSM {candidate.id.slice(4)}
            </Button>)}
          </div>
        </>}
        {detailBusy && <div role="status"><p>{t('street.loading')}</p><LinearProgress /></div>}
        {detailError && <Alert severity="error" action={<Button color="inherit" onClick={() => setDetailRetry(v => v + 1)}>{t('common.retry')}</Button>}>{detailError}</Alert>}
        {properties && <DetailFields properties={properties} />}
        {windowWay && <RatedWayFields way={windowWay} />}
        {windowSearch && <p className="street-snapshot">{streetSourceLabel(windowSearch.manifest)}</p>}
    </FloatingMapWindow>
  </>;
}
