import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Paper, Portal } from '@mui/material';
// The package ships without TypeScript declarations.
// @ts-ignore
import textInstructions from 'osrm-text-instructions';
import { appGuidancePreview } from './appGuidancePreview';
import { language, locale, t } from './i18n';
import { useLanguage } from './useLanguage';

type WayType = 'cycleway' | 'road';

function intersectionWayType(intersection: any): WayType | null {
  const classes = intersection?.classes;
  if (!Array.isArray(classes)) return null;
  const cycleway = classes.includes('cycleway');
  const road = classes.includes('road');
  if (cycleway === road) return null;
  return cycleway ? 'cycleway' : 'road';
}

export function listSteps(route: any) {
  let distance = 0;
  const legs = route?.legs || [{ steps: route?.steps || [] }];
  return legs.flatMap((leg: any, legIndex: number) => {
    let previousWayType: WayType | null = null;
    return (leg.steps || []).map((step: any, stepIndex: number) => {
    const at = distance;
    distance += Number(step.distance) || 0;
    let baseInstruction: string;
    try { baseInstruction = textInstructions('v5').compile(language(), step); }
    catch { baseInstruction = t('inspector.noTranslation'); }
    const intersections = step.intersections;
    const outgoing = Array.isArray(intersections) && intersections.length
      ? intersectionWayType(intersections[0]) : null;
    const detectedWayType: WayType | null = step.mode === 'cycling' &&
      step.maneuver?.type !== 'depart' && step.maneuver?.type !== 'arrive' &&
      previousWayType && outgoing && previousWayType !== outgoing ? outgoing : null;
    previousWayType = step.mode === 'cycling' && Array.isArray(intersections) && intersections.length
      ? intersectionWayType(intersections[intersections.length - 1]) : null;
    return { step, at, baseInstruction, detectedWayType,
      instruction: baseInstruction, legIndex, stepIndex };
    });
  });
}

type Props = {
  open: boolean;
  onClose: () => void;
  route: any;
  variant: string;
  onMap: (step: any) => void;
};

export default function RouteInspector({ open, onClose, route, variant, onMap }: Props) {
  const lang = useLanguage();
  const [error, setError] = useState('');
  const snapshot = useMemo(() => route ? {
    source: t('inspector.snapshotSource'), variant, captured_at_utc: new Date().toISOString(),
    response: route.response || { route },
  } : null, [route, variant]);
  const panel = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const resizing = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const [size, setSize] = useState({ width: 560, height: 620 });
  const [position, setPosition] = useState({ x: window.innerWidth > 960 ? 380 : 8, y: 16 });
  const [minimized, setMinimized] = useState(false);
  const resizeTo = (width: number, height: number) => {
    const maxWidth = Math.max(0, window.innerWidth - position.x - 8);
    const maxHeight = Math.max(0, window.innerHeight - position.y - 8);
    setSize({
      width: Math.min(maxWidth, Math.max(Math.min(300, maxWidth), width)),
      height: Math.min(maxHeight, Math.max(Math.min(180, maxHeight), height)),
    });
  };
  const moveTo = useCallback((x: number, y: number) => {
    const bounds = panel.current?.getBoundingClientRect();
    setPosition({
      x: Math.max(8, Math.min(x, window.innerWidth - (bounds?.width || 300) - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - (bounds?.height || 100) - 8)),
    });
  }, []);
  useEffect(() => {
    const fit = () => setPosition(previous => ({
      x: Math.max(8, Math.min(previous.x, window.innerWidth - 308)),
      y: Math.max(8, Math.min(previous.y, window.innerHeight - 188)),
    }));
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const speechRun = useRef(0);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const canSpeak = typeof window.speechSynthesis !== 'undefined';
  const stopSpeech = useCallback(() => {
    speechRun.current++;
    window.speechSynthesis?.cancel();
  }, []);
  const stop = () => {
    stopSpeech();
    setSpeaking(null);
  };
  useEffect(() => {
    stopSpeech();
    setSpeaking(null);
    setError('');
    return stopSpeech;
  }, [open, route, stopSpeech, lang]);
  useEffect(() => {
    if (open) setMinimized(false);
  }, [open]);

  const selectedRoute = route?.response?.routes?.[0] || route;
  const rawRows = listSteps(selectedRoute);
  const preview = appGuidancePreview(selectedRoute, rawRows);
  const rows = preview.rows;

  function speak(index: number, all: boolean, app = false) {
    stop();
    const run = speechRun.current;
    const next = (i: number) => {
      while (i < rows.length && (app ? !rows[i].appSpeech : !!rows[i].previewKey)) i++;
      if (run !== speechRun.current || i >= rows.length) { setSpeaking(null); return; }
      setSpeaking(i);
      const utterance = new SpeechSynthesisUtterance(app ? rows[i].appSpeech! : rows[i].instruction);
      utterance.lang = locale(lang);
      utterance.onend = () => {
        if (run !== speechRun.current) return;
        if (all) next(i + 1); else setSpeaking(null);
      };
      utterance.onerror = () => {
        if (run === speechRun.current) { setSpeaking(null); setError(t('inspector.speechError')); }
      };
      window.speechSynthesis.speak(utterance);
    };
    next(index);
  }

  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'radlnavi-routenpruefung.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (!open) return null;
  return <Portal><Paper ref={panel} role="dialog" aria-modal="false" aria-labelledby="route-inspector-title"
    elevation={10} style={{ position: 'fixed', zIndex: 1300, left: position.x, top: position.y,
      width: size.width, height: minimized ? 'auto' : size.height, minWidth: 'min(300px, calc(100vw - 16px))',
      minHeight: minimized ? undefined : 180, maxWidth: `calc(100vw - ${position.x + 8}px)`,
      maxHeight: `calc(100dvh - ${position.y + 8}px)`, resize: 'none',
      overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
    <div style={{ display: 'flex', alignItems: 'center', background: '#e3f5ff', padding: 8, flexShrink: 0 }}>
      <div id="route-inspector-title" tabIndex={0} aria-label={t('inspector.move')}
        style={{ cursor: 'move', touchAction: 'none', userSelect: 'none', flex: 1, fontWeight: 'bold' }}
        onPointerDown={event => {
          if (event.button !== 0) return;
          drag.current = { x: event.clientX, y: event.clientY, left: position.x, top: position.y };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (drag.current) moveTo(drag.current.left + event.clientX - drag.current.x,
            drag.current.top + event.clientY - drag.current.y);
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={event => {
          const delta: Record<string, number[]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
          if (delta[event.key]) {
            event.preventDefault();
            moveTo(position.x + delta[event.key][0], position.y + delta[event.key][1]);
          }
        }}>{t('inspector.title')}</div>
      <Button onClick={() => setMinimized(value => !value)}>{minimized ? t('common.open') : t('common.minimize')}</Button>
      <Button onClick={onClose}>{t('common.close')}</Button>
    </div>
    <div hidden={minimized} style={{ overflow: 'auto', flex: 1, padding: minimized ? 0 : 16 }}>
      <p>{t('inspector.help')}</p>
      <p>{t('inspector.explain')}</p>
      <p>{t('inspector.variant', { variant: variant === 'direct' ? t('inspector.variantDirect')
        : variant === 'discovery' ? t('inspector.variantDiscovery') : t('inspector.variantStandard') })}</p>
      {error && <p role="alert">{error}</p>}
      <details><summary>{t('inspector.request')}</summary>
        <p>{t('inspector.source')}</p>
        {snapshot && <p>{t('inspector.captured', { time: snapshot.captured_at_utc })}</p>}
      </details>
      <p><a href="/kreuzungspruefung/"
        target="_blank" rel="noopener noreferrer">{t('inspector.junctionReview')}</a></p>
      {!snapshot && <p>{t('inspector.noRoute')}</p>}
      {snapshot && <>
        <p>{t('inspector.summary', { distance: Math.round(selectedRoute.distance), count: rows.length, source: snapshot.source })}</p>
        <p>{t('inspector.junctions', { count: preview.junctionCount })}
          {!preview.junctionCount && t('inspector.noJunction')}</p>
        {preview.invalidMetadata && <p role="alert">{t('inspector.invalid')}</p>}
        <Button onClick={download}>{t('inspector.download')}</Button>
        <Button disabled={!canSpeak || !rows.length} onClick={() => speak(0, true)}>{t('inspector.readAll')}</Button>
        <Button disabled={!canSpeak || !rows.some(row => row.appSpeech)} onClick={() => speak(0, true, true)}>{t('inspector.readAllApp')}</Button>
        <Button disabled={speaking === null} onClick={stop}>{t('inspector.stopReading')}</Button>
        {!canSpeak && <p>{t('inspector.noSpeech')}</p>}
        {!rows.length && <p>{t('inspector.noSteps')}</p>}
        <ol style={{ paddingLeft: 28 }}>
          {rows.map((row: any, index: number) => <li key={row.previewKey || `${row.legIndex}-${row.stepIndex}`}
            style={{ padding: 12, marginBottom: 8, border: '1px solid #ccc', borderRadius: 6,
              background: speaking === index ? '#e3f5ff' : undefined }}>
            <p style={{ marginTop: 0 }}><strong>{t('inspector.appSpeech', { text: row.appSpeech || t('inspector.noAnnouncement') })}</strong></p>
            <p>{t('inspector.appHint')}{' '}
              {row.appDisplay || row.appInstruction}
              {row.context && <> · {row.context}</>}
            </p>
            <p>{t('inspector.radlnavi', { text: row.instruction })}</p>
            <p>{t('inspector.position', { at: Math.round(row.at), leg: row.legIndex + 1, distance: Math.round(row.step.distance) })}</p>
            <p>{t('inspector.street', { name: row.step.name || t('inspector.unnamed') })} <code>{row.step.maneuver?.type} / {row.step.maneuver?.modifier || '—'}</code></p>
            <Button disabled={!canSpeak || !!row.previewKey} onClick={() => speak(index, false)}>{t('inspector.read', { n: index + 1 })}</Button>
            <Button disabled={!canSpeak || !row.appSpeech} onClick={() => speak(index, false, true)}>{t('inspector.readApp')}</Button>
            <Button disabled={!row.step.maneuver?.location} onClick={() => {
              stop(); onMap(row.step);
            }}>{t('inspector.onMap', { n: index + 1 })}</Button>
            <details><summary>{t('inspector.raw')}</summary>
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(row.step, null, 2)}</pre>
            </details>
          </li>)}
        </ol>
      </>}
    </div>
    {!minimized && <button type="button" aria-label={t('inspector.resize')} title={t('inspector.resizeTitle')}
      style={{ position: 'absolute', right: 0, bottom: 0, width: 24, height: 24, padding: 0,
        border: '1px solid #bbb', borderRadius: '4px 0 0 0', background: '#e3f5ff',
        cursor: 'se-resize', touchAction: 'none', fontSize: 20 }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        const bounds = panel.current?.getBoundingClientRect();
        resizing.current = { x: event.clientX, y: event.clientY,
          width: bounds?.width || size.width, height: bounds?.height || size.height };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = resizing.current;
        if (start) resizeTo(start.width + event.clientX - start.x, start.height + event.clientY - start.y);
      }}
      onPointerUp={() => { resizing.current = null; }}
      onPointerCancel={() => { resizing.current = null; }}
      onLostPointerCapture={() => { resizing.current = null; }}
      onKeyDown={event => {
        const delta: Record<string, number[]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
        if (delta[event.key]) {
          event.preventDefault(); resizeTo(size.width + delta[event.key][0], size.height + delta[event.key][1]);
        }
      }}>↘</button>}
  </Paper></Portal>;
}
