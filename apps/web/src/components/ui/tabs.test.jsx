/** @vitest-environment jsdom */
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

globalThis.React = React;

import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';

function Harness() {
  const [value, setValue] = useState('one');
  return (
    <Tabs value={value} onValueChange={setValue}>
      <TabsList aria-label="Demo tabs">
        <TabsTrigger value="one">One</TabsTrigger>
        <TabsTrigger value="two">Two</TabsTrigger>
      </TabsList>
      <TabsContent value="one" forceMount>
        <input defaultValue="" data-testid="unsaved-input" />
      </TabsContent>
      <TabsContent value="two" forceMount>
        <div>Second panel</div>
      </TabsContent>
    </Tabs>
  );
}

describe('extended compound tabs primitive', () => {
  afterEach(cleanup);

  it('forwards tablist aria-label and keeps forceMount panels with unsaved input mounted', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Demo tabs' })).toBeTruthy();
    const input = screen.getByTestId('unsaved-input');
    fireEvent.change(input, { target: { value: 'draft text' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Two' }));
    expect(input.value).toBe('draft text');
    expect(input.closest('[role="tabpanel"]').hidden).toBe(true);
    expect(document.querySelectorAll('[role="tabpanel"]').length).toBe(2);
  });

  it('supports Arrow and Home keyboard navigation with roving tabindex', () => {
    render(<Harness />);
    const one = screen.getByRole('tab', { name: 'One' });
    fireEvent.keyDown(one, { key: 'ArrowRight', bubbles: true });
    const two = screen.getByRole('tab', { name: 'Two' });
    expect(two.getAttribute('aria-selected')).toBe('true');
    expect(two.tabIndex).toBe(0);
    expect(one.tabIndex).toBe(-1);
    fireEvent.keyDown(two, { key: 'Home', bubbles: true });
    expect(one.getAttribute('aria-selected')).toBe('true');
  });
});
