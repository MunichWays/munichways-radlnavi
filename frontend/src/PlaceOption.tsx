import React from 'react';

/** Autocomplete renderOption: the place. Places worldwide need no extra note. */
export function placeOptionRenderer() {
  return (props: React.HTMLAttributes<HTMLLIElement> & { key?: React.Key }, option: any) => {
    const { key, ...rest } = props;
    return <li key={key} {...rest}>
      <span>{option.display_name}</span>
    </li>;
  };
}
