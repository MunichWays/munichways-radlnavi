import React from 'react';
import { render, screen } from '@testing-library/react';
import SourcesDialog from './SourcesDialog';
import { setLanguageForTest } from './i18n';

test.each([['de', 'Quellenangaben', 'Straßenverzeichnis für Tippfehler in der Suche'], ['en', 'Sources', 'Street directory for typos in the search']])(
  'sources list the street directory with its licence (%s)', (lang, title, row) => {
    setLanguageForTest(lang as 'de' | 'en');
    render(<SourcesDialog open onClose={() => undefined} />);
    expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
    expect(screen.getByText(row)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Landeshauptstadt München, GeodatenService' }).getAttribute('href'))
      .toBe('https://opendata.muenchen.de/dataset/adressen_opendata');
    expect(screen.getByRole('link', { name: 'dl-de/by-2-0' })).toBeTruthy();
  });
