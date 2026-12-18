import React from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, Button, Link } from '@mui/material';
import { useLanguage } from './useLanguage';

// All data sources in one place, opened with the © at the left of the map's
// attribution line. The attribution line itself names only the visible map.

function Source({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} target="_blank" rel="noopener noreferrer">{children}</Link>;
}

const DL_DE_BY = <Source href="https://www.govdata.de/dl-de/by-2-0">dl-de/by-2-0</Source>;
const ODBL = <Source href="https://www.openstreetmap.org/copyright">ODbL</Source>;

export default function SourcesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const en = useLanguage() === 'en';
  const rows: [string, React.ReactNode][] = en ? [
    ['Map data, routing, address search', <>© <Source href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</Source> ({ODBL}), search with <Source href="https://nominatim.org/">Nominatim</Source></>],
    ['Bike map', <><Source href="https://openfreemap.org">OpenFreeMap</Source>, © <Source href="https://www.openmaptiles.org/">OpenMapTiles</Source></>],
    ['Ratings, RadlVorrang network', <>© <Source href="https://www.munichways.de/">MunichWays</Source> master list</>],
    ['Street directory for typos in the search', <>© <Source href="https://opendata.muenchen.de/dataset/adressen_opendata">Landeshauptstadt München, GeodatenService</Source> ({DL_DE_BY})</>],
    ['Aerial images', <>© <Source href="https://geodaten.bayern.de/">Bayerische Vermessungsverwaltung</Source>, European Union, Copernicus Sentinel-2 data 2018, processed by BKG</>],
    ['Routes outside Bavaria', <><Source href="https://brouter.de/brouter/">BRouter</Source></>],
    ['Street photos', <><Source href="https://www.mapillary.com/">Mapillary</Source></>],
  ] : [
    ['Kartendaten, Routen, Adresssuche', <>© <Source href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</Source> ({ODBL}), Suche mit <Source href="https://nominatim.org/">Nominatim</Source></>],
    ['Radkarte', <><Source href="https://openfreemap.org">OpenFreeMap</Source>, © <Source href="https://www.openmaptiles.org/">OpenMapTiles</Source></>],
    ['Bewertungen, RadlVorrang-Netz', <>© <Source href="https://www.munichways.de/">MunichWays</Source>-Masterliste</>],
    ['Straßenverzeichnis für Tippfehler in der Suche', <>© <Source href="https://opendata.muenchen.de/dataset/adressen_opendata">Landeshauptstadt München, GeodatenService</Source> ({DL_DE_BY})</>],
    ['Luftbild', <>© <Source href="https://geodaten.bayern.de/">Bayerische Vermessungsverwaltung</Source>, Europäische Union, Copernicus Sentinel-2 Daten 2018, verarbeitet durch das BKG</>],
    ['Routen außerhalb Bayerns', <><Source href="https://brouter.de/brouter/">BRouter</Source></>],
    ['Straßenfotos', <><Source href="https://www.mapillary.com/">Mapillary</Source></>],
  ];
  return <Dialog open={open} onClose={onClose} aria-labelledby="radlnavi-sources-title" maxWidth="sm">
    <DialogTitle id="radlnavi-sources-title">{en ? 'Sources' : 'Quellenangaben'}</DialogTitle>
    <DialogContent sx={{ fontSize: '0.9rem', lineHeight: 1.45 }}>
      <dl style={{ margin: 0 }}>
        {rows.map(([what, source]) => <React.Fragment key={what}>
          <dt style={{ fontWeight: 600, marginTop: 10 }}>{what}</dt>
          <dd style={{ margin: 0 }}>{source}</dd>
        </React.Fragment>)}
      </dl>
    </DialogContent>
    <DialogActions><Button onClick={onClose}>{en ? 'Close' : 'Schließen'}</Button></DialogActions>
  </Dialog>;
}
