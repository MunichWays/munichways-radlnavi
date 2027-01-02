import React, { useState } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import ExpandLess from '@mui/icons-material/ExpandLess';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { t } from './i18n';
import { useLanguage } from './useLanguage';

/** Small panel over the map with the key figures of the route; it folds down to one line. */
export default function RouteSummary({ comfort, children }: { comfort: string; children: React.ReactNode }) {
  useLanguage();
  const [minimized, setMinimized] = useState(false);
  const label = t(minimized ? 'summary.expand' : 'common.minimize');
  return <div id="route-summary" className={minimized ? 'minimized' : undefined} role="region" aria-label={t('comfort.title')}>
    <div className="route-summary-heading">
      <span>{t('comfort.title')}</span>
      <strong>{comfort}</strong>
      <Tooltip title={label}>
        <IconButton size="small" aria-label={label} aria-expanded={!minimized} onClick={() => setMinimized(!minimized)}>
          {minimized ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
        </IconButton>
      </Tooltip>
    </div>
    {!minimized && children}
  </div>;
}

/**
 * Space that fitBounds keeps free for the panel: beside it or above it, whichever costs
 * less of the map. At most half of the map, so that the route stays readable.
 */
export function summaryPadding(map: DOMRect, panel: DOMRect | null) {
  const beside = panel ? panel.right - map.left : 0, above = panel ? map.bottom - panel.top : 0;
  return beside / map.width < above / map.height
    ? { left: Math.min(beside, map.width / 2), bottom: 0 }
    : { left: 0, bottom: Math.min(above, map.height / 2) };
}
