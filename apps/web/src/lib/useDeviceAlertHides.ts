import { useCallback, useEffect, useState } from 'react';
import {
  DEVICE_ALERT_HIDE_EVENT,
  deviceAlertStorageKey,
  readDeviceHides,
  writeDeviceHides,
} from './alertModel';

export function useDeviceAlertHides(propertyId?: string | null) {
  const storageKey = deviceAlertStorageKey(propertyId);
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => readDeviceHides(storageKey));

  useEffect(() => {
    const sync = () => setHiddenIds(readDeviceHides(storageKey));
    sync();
    window.addEventListener(DEVICE_ALERT_HIDE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(DEVICE_ALERT_HIDE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [storageKey]);

  const update = useCallback(
    (updater: (current: string[]) => string[]) => {
      const next = updater(readDeviceHides(storageKey));
      writeDeviceHides(storageKey, next);
      setHiddenIds(next);
    },
    [storageKey]
  );

  const hide = useCallback(
    (id: string) => update((current) => (current.includes(id) ? current : [...current, id])),
    [update]
  );
  const unhide = useCallback(
    (id: string) => update((current) => current.filter((item) => item !== id)),
    [update]
  );
  const unhideAll = useCallback(() => update(() => []), [update]);

  return { hiddenIds, hide, unhide, unhideAll };
}
