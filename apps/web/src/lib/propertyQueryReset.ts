/* F4-04 property-switch contract: abort stale requests, drop property-scoped
 * snapshots, then refetch active consumers against the new x-property-id. */
import type { QueryClient } from '@tanstack/react-query';

const SCOPE_KEYS = new Set(['property-scope', 'properties']);

export async function resetPropertyScopedQueries(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries();
  queryClient.removeQueries({
    predicate: (query) => !SCOPE_KEYS.has(String(query.queryKey[0] ?? '')),
  });
  await queryClient.invalidateQueries();
}
