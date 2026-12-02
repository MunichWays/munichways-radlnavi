import React from 'react';
import { mapillaryPreview, StreetProperties } from './streetDetails';
import { t } from './i18n';
import { useLanguage } from './useLanguage';

export default function MapillaryPreview({ properties }: { properties: StreetProperties }) {
  useLanguage();
  const preview = mapillaryPreview(properties);
  if (!preview) return null;
  return <figure className="street-mapillary">
    <iframe key={preview.id} title={t('mapillary.title')} src={preview.embedUrl}
      loading="lazy" referrerPolicy="no-referrer" allowFullScreen />
    <figcaption><a href={preview.url} target="_blank" rel="noopener noreferrer">{t('mapillary.open')}</a></figcaption>
  </figure>;
}
