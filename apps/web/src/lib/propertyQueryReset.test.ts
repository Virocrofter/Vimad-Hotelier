import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { resetPropertyScopedQueries } from './propertyQueryReset';

const clients: QueryClient[] = [];
afterEach(() => {
  clients.splice(0).forEach((client) => client.clear());
});

describe('property-switch query reset', () => {
  it('cancels pending work and removes old property snapshots but keeps scope lists', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnMount: false } },
    });
    clients.push(client);
    client.setQueryData(['property-scope'], { currentPropertyId: 'a' });
    client.setQueryData(['properties'], [{ id: 'a' }, { id: 'b' }]);
    client.setQueryData(['reservations', 'a'], [{ id: 'old-stay' }]);

    let settled = false;
    const pending = client
      .fetchQuery({
        queryKey: ['slow-dashboard', 'a'],
        queryFn: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5_000));
          return { stale: true };
        },
      })
      .catch(() => null)
      .finally(() => {
        settled = true;
      });

    await resetPropertyScopedQueries(client);
    await pending;

    expect(settled).toBe(true);
    expect(client.getQueryData(['property-scope'])).toEqual({ currentPropertyId: 'a' });
    expect(client.getQueryData(['properties'])).toHaveLength(2);
    expect(client.getQueryData(['reservations', 'a'])).toBeUndefined();
    expect(client.getQueryData(['slow-dashboard', 'a'])).toBeUndefined();
  });
});
