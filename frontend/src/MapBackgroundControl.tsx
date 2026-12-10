import React, { useState } from 'react';
import { Divider, IconButton, ListItemIcon, ListItemText, ListSubheader, Menu, MenuItem, Tooltip } from '@mui/material';
import CheckBox from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlank from '@mui/icons-material/CheckBoxOutlineBlank';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import LayersOutlined from '@mui/icons-material/LayersOutlined';
import RadioButtonChecked from '@mui/icons-material/RadioButtonChecked';
import RadioButtonUnchecked from '@mui/icons-material/RadioButtonUnchecked';
import { MessageKey, t } from './i18n';
import { useLanguage } from './useLanguage';

// radkarte: the app's map style (MapLibre); osm: the OSM raster map, as before.
export type MapBackground = 'radkarte' | 'osm' | 'reduced' | 'bavaria-aerial';

// Rating overlays, any combination (#57): the Universalformel and class:bicycle
// from the rating map, the MunichWays RadlVorrang-Netz from V20.
export type RatingLayer = 'formel' | 'munichways' | 'priority';
export const ALL_RATING_LAYERS: ReadonlySet<RatingLayer> = new Set<RatingLayer>(['formel', 'munichways', 'priority']);
const NO_RATING_LAYERS: ReadonlySet<RatingLayer> = new Set<RatingLayer>();
const RATING_LABELS: Record<RatingLayer, MessageKey> = {
  formel: 'menu.ratingsFormula', munichways: 'menu.ratingsClassBicycle', priority: 'menu.ratingsPriority',
};

// Boundary overlays: Munich's city districts and Bavaria's administrative regions.
export type BoundaryLayer = 'districts' | 'regions';
export const ALL_BOUNDARY_LAYERS: ReadonlySet<BoundaryLayer> = new Set<BoundaryLayer>(['districts', 'regions']);
const BOUNDARY_TEXTS: Record<BoundaryLayer, { label: MessageKey; hint: MessageKey }> = {
  districts: { label: 'menu.districts', hint: 'menu.districtsHint' },
  regions: { label: 'menu.regions', hint: 'menu.regionsHint' },
};

export default function MapBackgroundControl({ value, onChange, reducedLabel = 'Reduziert',
  ratings = ALL_RATING_LAYERS, onRatingsChange = () => {},
  boundaries = ALL_BOUNDARY_LAYERS, onBoundariesChange = () => {} }: {
  value: MapBackground;
  onChange: (background: MapBackground) => void;
  reducedLabel?: string;
  ratings?: ReadonlySet<RatingLayer>;
  onRatingsChange?: (ratings: ReadonlySet<RatingLayer>) => void;
  boundaries?: ReadonlySet<BoundaryLayer>;
  onBoundariesChange?: (boundaries: ReadonlySet<BoundaryLayer>) => void;
}) {
  useLanguage();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // The explanation of one boundary layer, opened by hover or by tapping its i icon.
  const [info, setInfo] = useState<BoundaryLayer | null>(null);
  const open = Boolean(anchor);
  const choose = (next: MapBackground) => {
    if (next !== value) onChange(next);
    setAnchor(null);
  };
  // The menu stays open for ratings: several can be chosen in a row.
  const toggle = (layer: RatingLayer) => {
    const next = new Set(ratings);
    if (next.has(layer)) next.delete(layer); else next.add(layer);
    onRatingsChange(next);
  };
  const toggleBoundary = (layer: BoundaryLayer) => {
    const next = new Set(boundaries);
    if (next.has(layer)) next.delete(layer); else next.add(layer);
    onBoundariesChange(next);
  };
  const all = ratings.size === ALL_RATING_LAYERS.size;
  const checkItem = (key: string, label: string, checked: boolean, onClick: () => void, extra?: React.ReactNode) =>
    <MenuItem key={key} role="menuitemcheckbox" aria-checked={checked} aria-label={label} onClick={onClick} sx={{ minHeight: 48 }}>
      <ListItemIcon>{checked ? <CheckBox /> : <CheckBoxOutlineBlank />}</ListItemIcon>
      <ListItemText>{label}</ListItemText>
      {extra}
    </MenuItem>;
  const infoButton = (layer: BoundaryLayer) => {
    const label = t(BOUNDARY_TEXTS[layer].label);
    return <Tooltip title={t(BOUNDARY_TEXTS[layer].hint)} placement="left" arrow
      open={info === layer} onOpen={() => setInfo(layer)} onClose={() => setInfo(null)}>
      <IconButton size="small" edge="end" aria-label={t('menu.boundaryInfo', { name: label })} sx={{ ml: 1 }}
        onClick={event => { event.stopPropagation(); setInfo(info === layer ? null : layer); }}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
        <InfoOutlined fontSize="small" />
      </IconButton>
    </Tooltip>;
  };
  return <>
    <Tooltip title={t('map.choose')}>
      <IconButton id="map-background-button" aria-label={t('map.choose')}
        aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? 'map-background-menu' : undefined}
        onClick={event => setAnchor(event.currentTarget)}
        sx={{ position: 'absolute', top: 82, right: 10, zIndex: 1000,
          width: 44, height: 44, backgroundColor: 'white', boxShadow: 2,
          '&:hover': { backgroundColor: '#f5f5f5' } }}>
        <LayersOutlined />
      </IconButton>
    </Tooltip>
    <Menu id="map-background-menu" anchorEl={anchor} open={open}
      onClose={() => { setAnchor(null); setInfo(null); }}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      MenuListProps={{ 'aria-labelledby': 'map-background-button' }}>
      {(['radkarte', 'osm', 'reduced', 'bavaria-aerial'] as const).map(background => <MenuItem
        key={background} role="menuitemradio" aria-checked={value === background}
        selected={value === background} onClick={() => choose(background)}
        sx={{ minHeight: 48 }}>
        <ListItemIcon>{value === background ? <RadioButtonChecked /> : <RadioButtonUnchecked />}</ListItemIcon>
        <ListItemText>{background === 'radkarte' ? t('map.radkarte') : background === 'osm' ? t('map.osm')
          : background === 'reduced' ? reducedLabel : t('map.aerial')}</ListItemText>
      </MenuItem>)}
      <Divider />
      <ListSubheader sx={{ lineHeight: '32px' }}>{t('menu.ratings')}</ListSubheader>
      {checkItem('all', t('menu.ratingsAll'), all, () => onRatingsChange(ALL_RATING_LAYERS))}
      {(['formel', 'munichways', 'priority'] as const).map(layer =>
        checkItem(layer, t(RATING_LABELS[layer]), ratings.has(layer), () => toggle(layer)))}
      {checkItem('none', t('menu.ratingsNone'), ratings.size === 0, () => onRatingsChange(NO_RATING_LAYERS))}
      <Divider />
      <ListSubheader sx={{ lineHeight: '32px' }}>{t('menu.boundaries')}</ListSubheader>
      {(['districts', 'regions'] as const).map(layer => checkItem(`boundary-${layer}`, t(BOUNDARY_TEXTS[layer].label),
        boundaries.has(layer), () => toggleBoundary(layer), infoButton(layer)))}
    </Menu>
  </>;
}
