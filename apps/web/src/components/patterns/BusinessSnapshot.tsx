import type { ReactNode } from 'react';

export default function BusinessSnapshot({
  children,
  open = false,
}: {
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details open={open} className="rounded-xl border border-border bg-surface p-4">
      <summary className="cursor-pointer text-base font-semibold text-text-primary">
        Business snapshot
      </summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}
