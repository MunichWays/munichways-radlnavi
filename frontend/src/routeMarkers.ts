import * as L from 'leaflet';

// leaflet-rotate-map's declarations do not export Icon, so describe the used part.
type RouteIcon = { options: { iconUrl: string } };
const { Icon } = L as unknown as { Icon: new (options: object) => RouteIcon };

// Same symbols as in the MunichWays app (map_screen.dart): blue S, chequered
// flag, orange numbers. Keep both in step.
export const startMarkerIcon = new Icon({ iconUrl: 'marker-start-s.svg', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -15] });

// The foot of the pole marks the destination.
export const destinationMarkerIcon = new Icon({ iconUrl: 'marker-destination-flag.svg', iconSize: [40, 46], iconAnchor: [8, 43], popupAnchor: [10, -40] });

const stopIcons = new Map<number, RouteIcon>();

export function stopMarkerIcon(number: number): RouteIcon {
  let icon = stopIcons.get(number);
  if (!icon) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#fff"/><circle cx="24" cy="24" r="19" fill="#ff6600"/><text x="24" y="33" text-anchor="middle" font-family="Roboto,Arial,Helvetica,sans-serif" font-size="25" font-weight="700" fill="#fff">${number}</text></svg>`;
    icon = new Icon({ iconUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`, iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -15] });
    stopIcons.set(number, icon);
  }
  return icon;
}
