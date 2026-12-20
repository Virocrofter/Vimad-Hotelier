import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createActions, permOf } from './actionRegistry';

describe('shared Global Create registry', () => {
  it('keeps all six dialogs wired with identical palette/Create permissions', () => {
    expect(createActions.map((entry) => entry.id)).toEqual([
      'new-reservation',
      'new-guest',
      'new-task',
      'take-payment',
      'room-charge',
      'guest-message',
    ]);
    expect(createActions.every((entry) => Boolean(entry.dialog))).toBe(true);
    expect(createActions.map(permOf)).toEqual([
      'reservation:create',
      'guest:create',
      'task:create',
      'folio:payment',
      'folio:create',
      'ticket:update',
    ]);
  });

  it('uses the mounted global toast dispatcher, not the provider-less context', () => {
    const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
    expect(main).toContain("import { Toaster } from './components/ui/toaster';");
    expect(main).toContain('<Toaster />');
    for (const entry of createActions) {
      const source = readFileSync(
        new URL(
          `../components/create/${entry.id === 'new-reservation' ? 'NewReservationDialog' : entry.id === 'new-guest' ? 'NewGuestDialog' : entry.id === 'new-task' ? 'NewTaskDialog' : entry.id === 'take-payment' ? 'TakePaymentDialog' : entry.id === 'room-charge' ? 'RoomChargeDialog' : 'GuestMessageDialog'}.tsx`,
          import.meta.url
        ),
        'utf8'
      );
      expect(source).toContain("import { toast } from '@/hooks/use-toast';");
      expect(source).not.toContain('components/ui/toast-context');
    }
  });

  it('mounts lazy registry dialogs behind Suspense on both surfaces', () => {
    const createMenu = readFileSync(
      new URL('../components/layout/GlobalCreateMenu.tsx', import.meta.url),
      'utf8'
    );
    const palette = readFileSync(
      new URL('../components/layout/CommandPalette.jsx', import.meta.url),
      'utf8'
    );
    for (const source of [createMenu, palette]) {
      expect(source).toContain("from 'react'");
      expect(source).toContain('Suspense');
      expect(source).toContain('<Suspense fallback={null}>');
    }
  });
});
