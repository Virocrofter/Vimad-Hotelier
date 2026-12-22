/* apps/web/src/hooks/useTapeData.ts — F6-03 tape chart derivations
 * (red-first contract: useTapeData.test.ts). Also the shared date/money
 * helpers so TapeGrid no longer imports from TapeChart (cycle break). */
export interface TapeStay {
  reservationId: string;
  roomId: string;
  date: string;
}

export interface TapeSegment {
  reservationId: string;
  roomId: string;
  start: string;
  end: string;
}

const toKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(
    2,
    '0'
  )}`;

export const addDays = (key: string, n: number): string => {
  const d = new Date(`${key}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toKey(d);
};

export const dayKeysBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  let cur = from;
  while (cur < to) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
};

export const todayKey = (): string => toKey(new Date());

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatMoney(amount: number, currency = 'ZAR'): string {
  try {
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(Number(amount) || 0);
  } catch {
    return `${currency} ${Number(amount) || 0}`;
  }
}

export function buildSegments(stays: TapeStay[], from: string, to: string): TapeSegment[] {
  const byResRoom = new Map<string, Set<string>>();
  for (const s of stays) {
    if (s.date < from || s.date >= to) continue;
    const k = `${s.reservationId}|${s.roomId}`;
    if (!byResRoom.has(k)) byResRoom.set(k, new Set());
    byResRoom.get(k)!.add(s.date);
  }
  const segs: TapeSegment[] = [];
  for (const [k, dates] of byResRoom) {
    const [reservationId, roomId] = k.split('|');
    const sorted = [...dates].sort();
    if (!sorted.length) continue;
    let start = sorted[0];
    let prev = sorted[0];
    for (let i = 1; i <= sorted.length; i++) {
      if (i === sorted.length || sorted[i] !== addDays(prev, 1)) {
        segs.push({ reservationId, roomId, start, end: addDays(prev, 1) });
        if (i < sorted.length) start = sorted[i];
      }
      if (i < sorted.length) prev = sorted[i];
    }
  }
  return segs;
}

export function buildStayMap(stays: TapeStay[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const s of stays) {
    const k = `${s.roomId}|${s.date}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(s.reservationId);
  }
  return m;
}
