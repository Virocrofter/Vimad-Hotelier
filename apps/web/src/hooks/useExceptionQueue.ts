import { useQuery } from '@tanstack/react-query';
import { listExceptions } from '../api/exceptions';
import { usePermission } from './usePermissions';

export function useExceptionQueue(propertyId?: string) {
  const canReadExceptions = usePermission('exception', 'read');
  const query = useQuery({
    queryKey: ['unified-alert-model', 'exceptions', propertyId],
    queryFn: () => listExceptions('open', propertyId),
    enabled: canReadExceptions,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
  return {
    items: canReadExceptions ? (query.data?.items ?? []) : [],
    loading: canReadExceptions && query.isLoading,
    refetch: query.refetch,
  };
}
