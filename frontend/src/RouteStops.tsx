import React, { useEffect, useState } from 'react';
import { Autocomplete, Button, TextField } from '@mui/material';
import { coordinateSuggestion } from './coordinateSuggestion';
import { MAX_STOPS } from './routeTransfer';
import { t } from './i18n';
import { useLanguage } from './useLanguage';
import { emptySearchText, searchPlaces } from './placeSearch';
import { placeOptionRenderer } from './PlaceOption';

function Stop({ value, onChange, onRemove, index }: any) {
  useLanguage();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<any[]>(value ? [value] : []);
  const [searchedFor, setSearchedFor] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const coordinate = coordinateSuggestion(query);
    setOptions(coordinate ? [coordinate] : value ? [value] : []);
    const timer = setTimeout(async () => {
      if (!query.trim() || coordinate) return;
      try {
        const places = await searchPlaces(query, { limit: 5, signal: controller.signal });
        if (!controller.signal.aborted) { setOptions(places); setSearchedFor(query.trim()); }
      } catch (_) { /* Keep coordinate input available after lookup errors. */ }
    }, 700);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, value]);
  const choices = value && !options.some(p => p.lat === value.lat && p.lon === value.lon) ? [value, ...options] : options;
  return <Autocomplete size="small" value={value} options={choices} filterOptions={x => x}
    getOptionLabel={(p: any) => p.display_name || ''} isOptionEqualToValue={(a, b) => a.lat === b.lat && a.lon === b.lon}
    // The cross removes the stop. Emptying the text by hand keeps the field,
    // so that another place can be typed.
    onChange={(event, p, reason) => { if (reason === 'clear' && event.type === 'click') onRemove(); else onChange(p); }}
    onInputChange={(_, text, reason) => { if (reason === 'input') setQuery(text); }}
    noOptionsText={emptySearchText(query, searchedFor, t('stops.searchHint'))}
    renderOption={placeOptionRenderer()}
    renderInput={params => <TextField {...params} label={t('stops.label', { n: index + 1 })} />} />;
}

export default function RouteStops({ stops, onChange }: { stops: any[]; onChange: (stops: any[]) => void }) {
  useLanguage();
  const move = (i: number, delta: number) => {
    const next = [...stops]; [next[i], next[i + delta]] = [next[i + delta], next[i]]; onChange(next);
  };
  const remove = (i: number) => onChange(stops.filter((_, j) => j !== i));
  return <div className="route-stops">
    {stops.map((stop, i) => <div key={i}>
      <Stop value={stop} index={i} onChange={(value: any) => onChange(stops.map((p, j) => j === i ? value : p))}
        onRemove={() => remove(i)} />
      <div className="stop-actions">
        <Button size="small" sx={{ px: 0, minWidth: 0 }} onClick={() => remove(i)}>{t('stops.remove')}</Button>
        <span>
          <Button size="small" sx={{ minWidth: 32 }} aria-label={t('stops.up', { n: i + 1 })} disabled={!i} onClick={() => move(i, -1)}>↑</Button>
          <Button size="small" sx={{ minWidth: 32 }} aria-label={t('stops.down', { n: i + 1 })} disabled={i === stops.length - 1} onClick={() => move(i, 1)}>↓</Button>
        </span>
      </div>
    </div>)}
    <Button size="small" sx={{ alignSelf: 'flex-start', px: 0 }} disabled={stops.length >= MAX_STOPS} onClick={() => onChange([...stops, null])}>{t('stops.add')}</Button>
  </div>;
}
