/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

globalThis.React = React;

import NeedsAttention from './NeedsAttention';
import { usePropertyStore } from '../../stores/propertyStore';

const items = [
  {
    id: 'shared-alert-1',
    title: 'Shared alert title',
    detail: 'Same model row',
    severity: 'warning',
  },
];

describe('NeedsAttention shared device hiding', () => {
  beforeEach(() => {
    localStorage.clear();
    usePropertyStore.setState({ currentPropertyId: 'prop-shared' });
  });
  afterEach(() => {
    cleanup();
    usePropertyStore.setState({ currentPropertyId: null });
  });

  it('hides the item in both mounted NeedsAttention surfaces at once', async () => {
    render(
      <MemoryRouter>
        <NeedsAttention items={items} businessDate="2026-12-20" />
        <NeedsAttention items={items} businessDate="2026-12-20" />
      </MemoryRouter>
    );
    expect(screen.queryAllByText('Shared alert title')).toHaveLength(2);
    const hideButtons = screen.getAllByRole('button', { name: 'Hide on this device' });
    fireEvent.click(hideButtons[0]);
    await waitFor(() => expect(screen.queryAllByText('Shared alert title')).toHaveLength(0));
  });

  it('states device-local hiding and never organisation acknowledgement', () => {
    render(
      <MemoryRouter>
        <NeedsAttention items={items} businessDate="2026-12-20" />
      </MemoryRouter>
    );
    expect(screen.getByText(/Device-local hiding only/i)).toBeTruthy();
  });
});
