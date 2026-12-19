'use client';

import type { ComponentType } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

type IconComponent = ComponentType<{ className?: string }>;

/**
 * A2 §3.5: migrated .jsx → .tsx. The legacy duplicate `EmptyState` export was
 * removed — every importer uses '@/components/ui/EmptyState' (verified by grep,
 * F4-02). ErrorState keeps its original API.
 */
export interface ErrorStateProps {
  title?: string;
  error?: unknown;
  onRetry?: () => void;
  retryLabel?: string;
  icon?: IconComponent;
}

export function ErrorState({
  title = 'Failed to load data',
  error,
  onRetry,
  retryLabel = 'Try again',
  icon: Icon = AlertCircle,
}: ErrorStateProps) {
  const message =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message)
        : null;

  return (
    <div className="flex flex-col items-center justify-center p-8 text-center">
      <Icon className="h-12 w-12 text-danger mb-4" />
      <h3 className="text-lg font-semibold mb-2">{title}</h3>
      {message && <p className="text-sm text-muted-foreground mb-4 max-w-md">{message}</p>}
      {onRetry && <Button onClick={onRetry}>{retryLabel}</Button>}
    </div>
  );
}
