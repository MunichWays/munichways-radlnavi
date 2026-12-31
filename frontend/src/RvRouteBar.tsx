import React from 'react';
import { Autocomplete, IconButton, Paper, TextField } from '@mui/material';
import Close from '@mui/icons-material/Close';
import { RV_CLASS_LABELS, RvRoute } from './rvRoutes';
import { t } from './i18n';
import { useLanguage } from './useLanguage';

const percent = (share: number) => Math.round(share * 100);

/** Compact bar over the map: choose one RadlVorrang route and see its key figures. */
export default function RvRouteBar({ routes, selected, onSelect, onClose }: {
  routes: RvRoute[]; selected: string | null; onSelect: (name: string | null) => void; onClose: () => void;
}) {
  useLanguage();
  const route = routes.find(item => item.name === selected) || null;
  return <Paper className="rv-route-bar" elevation={4} role="region" aria-label={t('rv.choose')}>
    <div className="rv-route-row">
      <Autocomplete size="small" fullWidth options={routes} value={route} loading={!routes.length}
        loadingText={t('network.loading', { label: t('network.priority') })} noOptionsText={t('rv.none')}
        groupBy={item => t(item.class === 'main' ? 'rv.mainPlural' : 'rv.districtPlural')}
        getOptionLabel={item => item.name} isOptionEqualToValue={(a, b) => a.name === b.name}
        filterOptions={(options, { inputValue }) => {
          const words = inputValue.toLowerCase().split(/\s+/).filter(Boolean);
          return options.filter(item => words.every(word => `${item.name} ${item.numbers.join(' ')}`.toLowerCase().includes(word)));
        }}
        renderOption={(props, item) => <li {...props} key={item.name}>
          <span className="rv-route-option">{item.name}</span><small>{item.numbers[0]}</small></li>}
        renderInput={params => <TextField {...params} label={t('rv.route')} />}
        onChange={(_, item) => onSelect(item ? item.name : null)} />
      <IconButton aria-label={t('common.close')} onClick={onClose}><Close /></IconButton>
    </div>
    {route && <div className="rv-route-facts">
      <span>{t(RV_CLASS_LABELS[route.class])}
        {route.mainShare > 0 && route.mainShare < 1 && ` (${t(route.class === 'main' ? 'rv.mainShare' : 'rv.sharedWithMain', { share: percent(route.mainShare) })})`}
        {route.numbers.length > 0 && ` · ${route.numbers.slice(0, 3).join(', ')}${route.numbers.length > 3 ? ' …' : ''}`}</span>
      <div className="rv-route-shares" role="img" aria-label={t('rv.shares')}>
        {route.shares.map(item => <span key={item.color} style={{ flexGrow: item.share, backgroundColor: item.color }}
          title={`${percent(item.share)} %`}>{item.share >= 0.12 ? `${percent(item.share)} %` : ''}</span>)}
      </div>
    </div>}
  </Paper>;
}
