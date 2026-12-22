/* apps/web/src/hooks/useTapeDrag.ts — F6-03 drag state machine
 * (red-first contract: useTapeDrag.test.ts). Escape cancels without calling
 * moveReservation; drops delegate to the injected mover (C-007 wires the
 * F6-02 server quote there, not here). */
import { useCallback, useState } from 'react';

export function useTapeDrag({
  moveReservation,
}: {
  moveReservation: (reservationId: string, roomId: string) => Promise<void> | void;
}) {
  const [dragResId, setDragResId] = useState<string | null>(null);
  const [dragOverRoomId, setDragOverRoomId] = useState<string | null>(null);

  const start = useCallback((reservationId: string) => setDragResId(reservationId), []);
  const over = useCallback((roomId: string | null) => setDragOverRoomId(roomId), []);

  const drop = useCallback(
    async (reservationId: string, roomId: string) => {
      setDragResId(null);
      setDragOverRoomId(null);
      await moveReservation(reservationId, roomId);
    },
    [moveReservation]
  );

  const cancel = useCallback(() => {
    setDragResId(null);
    setDragOverRoomId(null);
  }, []);

  return { dragResId, dragOverRoomId, start, over, drop, cancel };
}
