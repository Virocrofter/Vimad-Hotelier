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

export default function FrontDeskHome({ bundle }: { bundle: DashboardBundle }) {
  return (
    <div data-composition="front-desk" className="flex flex-col gap-5">
      <DashboardHeader view="front_desk" bundle={bundle} />
      <NowSummary
        measures={getNowMeasures('front_desk', bundle)}
        currency={bundle.currency}
        loading={bundle.loading?.stats}
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Worklist
            items={getWorkItems('front_desk', bundle)}
            currency={bundle.currency}
            loading={bundle.loading?.today}
            emptyLabel="No priority stay or task work is outstanding."
            emptyHref="/app/reservations/front-desk"
            emptyActionLabel="Open front desk"
          />
        </div>
        <NeedsAttention
          items={getAttentionItems(bundle)}
          businessDate={bundle.businessDate}
          loading={bundle.loading?.ops}
        />
      </div>
      <StayTabs tabs={getStayTabModels('front_desk', bundle)} currency={bundle.currency} />
      <OpsSummary metrics={getOpsMetrics('front_desk', bundle)} />
      {bundle.permissions.folios ||
      bundle.permissions.reports ||
      bundle.permissions.reservations ? (
        <SnapshotBox open={false}>
          <BusinessContent bundle={bundle} />
        </SnapshotBox>
      ) : null}
      <ActivitySection bundle={bundle} />
    </div>
  );
}
