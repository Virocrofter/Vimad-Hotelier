import FrontDeskHome from './compositions/FrontDeskHome';
import ManagerHome from './compositions/ManagerHome';
import HousekeepingHome from './compositions/HousekeepingHome';
import FinanceHome from './compositions/FinanceHome';
import { useDashboardBundle } from './compositions/useDashboardBundle';

export default function AppDashboardPage() {
  const { bundle, roleView, hasError, refetchAll, isConnected } = useDashboardBundle();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 text-xs text-text-muted">
        <span role="status">
          {isConnected
            ? 'Live operational updates connected'
            : 'Using automatic polling for operational updates'}
        </span>
      </div>
      {hasError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning bg-surface p-3 text-sm text-text-primary"
        >
          <span>
            Some dashboard sources could not be refreshed. The available sections remain usable.
          </span>
          <button
            type="button"
            onClick={() => void refetchAll()}
            className="min-h-[44px] rounded-lg bg-secondary px-3 text-xs font-medium text-secondary-foreground"
          >
            Retry data
          </button>
        </div>
      )}
      {roleView === 'housekeeping' ? (
        <HousekeepingHome bundle={bundle} />
      ) : roleView === 'finance' ? (
        <FinanceHome bundle={bundle} />
      ) : roleView === 'manager' ? (
        <ManagerHome bundle={bundle} />
      ) : (
        <FrontDeskHome bundle={bundle} />
      )}
    </div>
  );
}
