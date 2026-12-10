import React from 'react';
import { RoutingArea } from './routingArea';
import { insideRoutingArea } from './placeSearch';
import { t } from './i18n';

/** Autocomplete renderOption: the place, and a note if BRouter routes there. */
export function placeOptionRenderer(area: RoutingArea | null) {
  return (props: React.HTMLAttributes<HTMLLIElement> & { key?: React.Key }, option: any) => {
    const { key, ...rest } = props;
    return <li key={key} {...rest}>
      <span>
        {option.display_name}
        {!insideRoutingArea(area, option) && <><br /><small className="place-outside">{t('place.outsideArea')}</small></>}
      </span>
    </li>;
  };
}
