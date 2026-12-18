import React, { useEffect, useState } from 'react';
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Link, Typography } from '@mui/material';
import { useLanguage } from './useLanguage';
import { FORMULA_LINK, formulaPage } from './ratingReason';
import { appLink, mobilePlatform } from './appLink';
import { t } from './i18n';
import { ABOUT_HIDE_DAYS, aboutHidden, setAboutHidden } from './aboutPreference';

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <Link href={href} target="_blank" rel="noopener noreferrer">{children}</Link>;
}

export default function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const en = useLanguage() === 'en';
  const [mobileApp] = useState(() => mobilePlatform());
  const readViewport = () => ({
    width: window.visualViewport?.width || document.documentElement.clientWidth || window.innerWidth,
    height: window.visualViewport?.height || document.documentElement.clientHeight || window.innerHeight,
    left: window.visualViewport?.offsetLeft || 0,
    top: window.visualViewport?.offsetTop || 0,
  });
  const [viewport, setViewport] = useState(readViewport);
  const [hidden, setHidden] = useState(aboutHidden);
  useEffect(() => { if (open) setHidden(aboutHidden()); }, [open]);
  const toggleHidden = (value: boolean) => { setHidden(value); setAboutHidden(value); };
  useEffect(() => {
    const fit = () => setViewport(readViewport());
    fit();
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('scroll', fit);
    return () => {
      window.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
    };
  }, [open]);
  const appSwitch = mobileApp && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', my: 1.5 }}>
    <Button variant="contained" href={appLink(mobileApp)} sx={{ textTransform: 'none' }}>{t('app.switch')}</Button>
    <Typography variant="body2" color="text.secondary">{t('app.switchHint')}</Typography>
  </Box>;
  return <Dialog open={open} onClose={onClose} aria-labelledby="radlnavi-info-title" maxWidth={false}
    sx={{ width: viewport.width, height: viewport.height, left: viewport.left, top: viewport.top, right: 'auto', bottom: 'auto' }}
    PaperProps={{ sx: { width: 560, maxWidth: 'calc(100% - 24px)', m: 1.5,
      maxHeight: Math.min(800, viewport.height - 24), borderRadius: 2 } }}>
    <DialogTitle component="div" sx={{ pt: 2.5, pb: 1, pr: 6 }}>
      <Box component="img" src="/logo-munichways.svg" alt="MunichWays" sx={{ width: 112, height: 32, objectFit: 'contain', objectPosition: 'left', mb: 1 }} />
      <Typography id="radlnavi-info-title" component="h1" variant="h5" sx={{ fontWeight: 700, fontSize: { xs: '1.3rem', sm: '1.5rem' }, lineHeight: 1.2 }}>
        {en ? 'How bike-friendly are Munich’s streets?' : 'Wie radfreundlich sind Münchens Straßen?'}
      </Typography>
      <IconButton aria-label={en ? 'Close info window' : 'Infofenster schließen'} onClick={onClose} sx={{ position: 'absolute', top: 8, right: 8 }}>
        <span aria-hidden="true">×</span>
      </IconButton>
    </DialogTitle>
    <DialogContent sx={{ px: 3, pb: 1, overflowY: 'auto', fontSize: '0.95rem', lineHeight: 1.5,
      '& p': { my: 1.5 }, '& details': { borderTop: '1px solid', borderColor: 'divider', py: 1.25 },
      '& summary': { cursor: 'pointer', fontWeight: 600, borderRadius: 0.5 },
      '& summary:focus-visible': { outline: '2px solid #00769B', outlineOffset: 3 } }}>
      {en ? <>
      <p><strong>Discover the pleasant routes with RadlNavi.</strong></p>
      <p>Where do Munich’s cyclists like to ride – and where does it get stressful? RadlNavi shows you the ratings of streets and paths and the existing <strong>MunichWays RadlVorrang network</strong> (priority cycling network).</p>
      <p>Well-known routes such as the Isar cycle path or the Radl-Stammstrecke are already part of it. Together they form a network for everyday cycling: easy to ride on many sections, but still with gaps.</p>
      <Box component="p" sx={{ bgcolor: '#EAF8FD', p: 1.5, borderRadius: 1 }}>
        👉 <strong>Right-click on a PC or long-press on a phone on a street section to see its rating and more information.</strong>
      </Box>
      {appSwitch}
      <details>
        <summary>What do the colours mean?</summary>
        <p><strong>Happy Bike Level (MunichWays)</strong><br />The Happy Bike Level describes how pleasant or stressful a street section is to ride by bike: green comfortable, yellow average, red stressful, black very stressful – a gap in the cycling network. These colours apply to all three levels.</p>
        <Box component="img" loading="lazy" src="https://www.munichways.de/img/legende/Legende_RadlVorrang-Netz.png"
          alt="Colour legend of the Happy Bike Level (German)" sx={{ display: 'block', width: '100%', height: 'auto', my: 1.5 }} />
        <p><strong>1. Level 1: OSM rating level (class:bicycle) – Bavaria</strong><br />The OSM rating level is a standard in OpenStreetMap: in the key <code>class:bicycle</code> the OSM community rates how well a way can be cycled. In Munich, too, these ratings come from the whole community; MunichWays uses them and shows them in the colours of the Happy Bike Level. Where a rating level is mapped, it comes first.</p>
        <p><ExternalLink href="https://www.munichways.de/berwertungskriterien-radwege/">Detailed rating criteria (German)</ExternalLink></p>
        <p><strong>2. Level 2: MunichWays formula – Bavaria</strong><br />For all other ways in Bavaria, RadlNavi computes the colour from OpenStreetMap data: type of way, surface, width and surroundings.</p>
        <p><strong>3. Level 3: map colouring – worldwide</strong><br />Where levels 1 and 2 are missing, i.e. outside Bavaria, the bike map colours every way worldwide by its type and surface from OpenStreetMap.</p>
        <p><Link href={formulaPage()} {...FORMULA_LINK}>How RadlNavi rates ways</Link></p>
      </details>
      <details>
        <summary>About the RadlVorrang network</summary>
        <p>MunichWays shows which routes are suitable for everyday cycling today and where improvements are missing. The map shows the recorded current state – a continuous, pleasant network is our goal.</p>
        <p><ExternalLink href="https://www.munichways.de/radlvorrangnetz/">More about the RadlVorrang network (German)</ExternalLink></p>
      </details>
      <details>
        <summary>Data &amp; updates</summary>
        <p>The information comes from OpenStreetMap and the MunichWays master list. We regularly add reports and changes to these data sets. Ratings and descriptions from the master list are in German.</p>
        <p>Inside Bavaria RadlNavi calculates routes itself. Routes with a point outside Bavaria are calculated by <ExternalLink href="https://brouter.de/brouter/">BRouter</ExternalLink>, with the comfort index by type of way.</p>
        <p><ExternalLink href="https://docs.google.com/document/d/1qp7hu_GjmsNlzEa-FbmM8N1cUy9PFemExsIySHt3-zg/edit?usp=sharing">Change log (German)</ExternalLink> · <ExternalLink href="https://drive.google.com/drive/folders/1u4Q1dyMuB1n0j2_YgQxiK_xfLVC1VYE9?usp=sharing">Download data</ExternalLink></p>
      </details>
      <Typography component="p" variant="body2" color="text.secondary" sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
        You can open this window again at any time via <strong>main menu → About RadlNavi</strong>.
      </Typography>
      <Typography component="p" variant="body2">
        Questions, reports or ideas? <Link href="mailto:mail@munichways.de?subject=Feedback%20zu%20RadlNavi">Feedback to mail@munichways.de</Link>
      </Typography>
      </> : <>
      <p><strong>Mit RadlNavi die angenehmen Wege entdecken.</strong></p>
      <p>Wo fahren Münchner Radler*innen gerne – und wo wird es stressig? RadlNavi zeigt Euch die Bewertung der Straßen und Wege sowie das bestehende <strong>MunichWays RadlVorrang-Netz</strong>.</p>
      <p>Bekannte Strecken wie der Isarradweg oder die Radl-Stammstrecke gehören bereits dazu. Zusammen bilden sie ein Netz für den Alltag: auf vielen Abschnitten gut befahrbar, aber noch mit Lücken.</p>
      <Box component="p" sx={{ bgcolor: '#EAF8FD', p: 1.5, borderRadius: 1 }}>
        👉 <strong>Rechtsklick am PC oder lange drücken am Handy auf einen Straßenabschnitt, um seine Bewertung und weitere Informationen zu sehen.</strong>
      </Box>
      {appSwitch}
      <details>
        <summary>Was bedeuten die Farben?</summary>
        <p><strong>Happy-Bike-Level (MunichWays)</strong><br />Das Happy-Bike-Level beschreibt, wie angenehm oder stressig sich ein Straßenabschnitt mit dem Rad fahren lässt: grün gemütlich, gelb durchschnittlich, rot stressig, schwarz sehr stressig – eine Lücke im Radnetz. Diese Farben gelten für alle drei Level.</p>
        <Box component="img" loading="lazy" src="https://www.munichways.de/img/legende/Legende_RadlVorrang-Netz.png"
          alt="Farblegende des Happy-Bike-Levels" sx={{ display: 'block', width: '100%', height: 'auto', my: 1.5 }} />
        <p><strong>1. Level 1: OSM-Bewertungs-Level (class:bicycle) – Bayern</strong><br />Das OSM-Bewertungs-Level ist ein Standard in OpenStreetMap: Im Schlüssel <code>class:bicycle</code> bewertet die OSM-Gemeinschaft, wie gut sich ein Weg mit dem Rad fahren lässt. Auch in München stammen diese Angaben aus der ganzen Community; MunichWays nutzt sie und zeigt sie in den Farben des Happy-Bike-Levels. Wo ein OSM-Bewertungs-Level eingetragen ist, hat es Vorrang.</p>
        <p><ExternalLink href="https://www.munichways.de/berwertungskriterien-radwege/">Ausführliche Bewertungskriterien</ExternalLink></p>
        <p><strong>2. Level 2: MunichWays Formel – Bayern</strong><br />Für alle anderen Wege in Bayern berechnet RadlNavi die Farbe aus OpenStreetMap-Daten: Wegart, Oberfläche, Breite und Umfeld.</p>
        <p><strong>3. Level 3: Kartenfärbung – weltweit</strong><br />Wo Level 1 und 2 fehlen, also außerhalb Bayerns, färbt die Radkarte weltweit jeden Weg nach seiner Art und Oberfläche aus OpenStreetMap.</p>
        <p><Link href={formulaPage()} {...FORMULA_LINK}>So bewertet RadlNavi die Wege</Link></p>
      </details>
      <details>
        <summary>Über das RadlVorrang-Netz</summary>
        <p>MunichWays macht sichtbar, welche Wege sich heute für den Alltagsradverkehr eignen und wo Verbesserungen fehlen. Die Karte zeigt den erfassten Ist-Zustand – ein durchgängiges, angenehmes Netz ist unser Ziel.</p>
        <p><ExternalLink href="https://www.munichways.de/radlvorrangnetz/">Mehr zum RadlVorrang-Netz</ExternalLink></p>
      </details>
      <details>
        <summary>Daten &amp; Aktualisierungen</summary>
        <p>Die Informationen stammen aus OpenStreetMap und der MunichWays-Masterliste. Hinweise und Änderungen übernehmen wir regelmäßig in diese Datenbestände.</p>
        <p>Innerhalb Bayerns berechnet RadlNavi die Routen selbst. Routen mit einem Punkt außerhalb Bayerns berechnet <ExternalLink href="https://brouter.de/brouter/">BRouter</ExternalLink>, mit Radl-Komfort nach Art der Wege.</p>
        <p><ExternalLink href="https://docs.google.com/document/d/1qp7hu_GjmsNlzEa-FbmM8N1cUy9PFemExsIySHt3-zg/edit?usp=sharing">Änderungsprotokoll</ExternalLink> · <ExternalLink href="https://drive.google.com/drive/folders/1u4Q1dyMuB1n0j2_YgQxiK_xfLVC1VYE9?usp=sharing">Daten herunterladen</ExternalLink></p>
      </details>
      <Typography component="p" variant="body2" color="text.secondary" sx={{ borderTop: '1px solid', borderColor: 'divider', pt: 1.5 }}>
        Du kannst dieses Fenster jederzeit über das <strong>Hauptmenü → Über RadlNavi</strong> wieder öffnen.
      </Typography>
      <Typography component="p" variant="body2">
        Fragen, Hinweise oder Ideen? <Link href="mailto:mail@munichways.de?subject=Feedback%20zu%20RadlNavi">Feedback an mail@munichways.de</Link>
      </Typography>
      </>}
    </DialogContent>
    <DialogActions sx={{ px: 3, py: 2, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
      <FormControlLabel sx={{ m: 0 }}
        control={<Checkbox size="small" checked={hidden} onChange={e => toggleHidden(e.target.checked)} />}
        label={<Typography variant="body2">{en ? `Don’t show at start (${ABOUT_HIDE_DAYS} days)` : `Beim Start nicht mehr anzeigen (${ABOUT_HIDE_DAYS} Tage)`}</Typography>} />
      <Button variant="contained" onClick={onClose} sx={{ ml: 'auto' }}>{en ? 'Explore the map' : 'Karte entdecken'}</Button>
    </DialogActions>
  </Dialog>;
}
