/* apps/web/src/hooks/useTapeSelection.ts — F6-03 selection model
 * (red-first contract: useTapeSelection.test.ts). */
import { useCallback, useState } from 'react';

export function useTapeSelection() {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());

  const toggle = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clear = useCallback(() => setSelectedIds(new Set()), []);

  const has = useCallback((id: string) => selectedIds.has(id), [selectedIds]);

  return { selectedIds, toggle, clear, has };
}
