import NowSummary from '../../../../components/patterns/NowSummary';
import Worklist from '../../../../components/patterns/Worklist';
import NeedsAttention from '../../../../components/patterns/NeedsAttention';
import OpsSummary from '../../../../components/patterns/OpsSummary';
import { RoomBoard } from '../components';
import { getAttentionItems, getNowMeasures, getOpsMetrics, getWorkItems } from './models';
import { ActivitySection, DashboardHeader } from './bits';
import type { DashboardBundle } from './types';

export default function HousekeepingHome({ bundle }: { bundle: DashboardBundle }) {
  return (
    <div data-composition="housekeeping" className="flex flex-col gap-5">
      <DashboardHeader view="housekeeping" bundle={bundle} />
      <NowSummary
        measures={getNowMeasures('housekeeping', bundle)}
        currency={bundle.currency}
        loading={bundle.loading?.frontDesk}
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Worklist
            items={getWorkItems('housekeeping', bundle)}
            currency={bundle.currency}
            loading={bundle.loading?.frontDesk}
            emptyLabel="No dirty-room or task work is waiting."
            emptyHref="/app/housekeeping"
            emptyActionLabel="Open housekeeping"
          />
        </div>
        <NeedsAttention
          items={getAttentionItems(bundle).filter(
            (item) => item.href?.includes('housekeeping') || item.href?.includes('tasks')
          )}
          businessDate={bundle.businessDate}
          loading={bundle.loading?.ops}
        />
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <RoomBoard rooms={bundle.frontDesk?.rooms ?? []} loading={bundle.loading?.frontDesk} />
        </div>
        <OpsSummary metrics={getOpsMetrics('housekeeping', bundle)} />
      </div>
      <ActivitySection bundle={bundle} />
    </div>
  );
}
