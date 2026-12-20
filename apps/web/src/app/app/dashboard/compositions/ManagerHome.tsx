import NowSummary from '../../../../components/patterns/NowSummary';
import Worklist from '../../../../components/patterns/Worklist';
import NeedsAttention from '../../../../components/patterns/NeedsAttention';
import StayTabs from '../../../../components/patterns/StayTabs';
import OpsSummary from '../../../../components/patterns/OpsSummary';
import {
  getAttentionItems,
  getNowMeasures,
  getOpsMetrics,
  getStayTabModels,
  getWorkItems,
} from './models';
import { ActivitySection, BusinessContent, DashboardHeader, SnapshotBox } from './bits';
import type { DashboardBundle } from './types';

export default function ManagerHome({ bundle }: { bundle: DashboardBundle }) {
  return (
    <div data-composition="manager" className="flex flex-col gap-5">
      <DashboardHeader view="manager" bundle={bundle} />
      <NowSummary
        measures={getNowMeasures('manager', bundle)}
        currency={bundle.currency}
        loading={bundle.loading?.stats}
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Worklist
            items={getWorkItems('manager', bundle)}
            currency={bundle.currency}
            loading={bundle.loading?.today}
            emptyLabel="No urgent property work is outstanding."
            emptyHref="/app/reservations/front-desk"
            emptyActionLabel="Review stays"
          />
        </div>
        <NeedsAttention
          items={getAttentionItems(bundle)}
          businessDate={bundle.businessDate}
          loading={bundle.loading?.ops}
        />
      </div>
      <StayTabs tabs={getStayTabModels('manager', bundle)} currency={bundle.currency} />
      <OpsSummary metrics={getOpsMetrics('manager', bundle)} />
      {bundle.permissions.folios || bundle.permissions.reports ? (
        <SnapshotBox open>
          <BusinessContent bundle={bundle} includeCrm />
        </SnapshotBox>
      ) : null}
      <ActivitySection bundle={bundle} />
    </div>
  );
}
