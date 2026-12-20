import NowSummary from '../../../../components/patterns/NowSummary';
import Worklist from '../../../../components/patterns/Worklist';
import NeedsAttention from '../../../../components/patterns/NeedsAttention';
import StayTabs from '../../../../components/patterns/StayTabs';
import { getAttentionItems, getNowMeasures, getStayTabModels, getWorkItems } from './models';
import { ActivitySection, BusinessContent, DashboardHeader, SnapshotBox } from './bits';
import type { DashboardBundle } from './types';

export default function FinanceHome({ bundle }: { bundle: DashboardBundle }) {
  return (
    <div data-composition="finance" className="flex flex-col gap-5">
      <DashboardHeader view="finance" bundle={bundle} />
      <NowSummary
        measures={getNowMeasures('finance', bundle)}
        currency={bundle.currency}
        loading={bundle.loading?.stats}
      />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Worklist
            items={getWorkItems('finance', bundle)}
            currency={bundle.currency}
            loading={bundle.loading?.reconciliation || bundle.loading?.ar}
            emptyLabel="No settlement, reconciliation or AR queues need action."
            emptyHref="/app/billing/payments"
            emptyActionLabel="Open payments"
          />
        </div>
        <NeedsAttention
          items={getAttentionItems(bundle)}
          businessDate={bundle.businessDate}
          loading={bundle.loading?.ops}
        />
      </div>
      <StayTabs tabs={getStayTabModels('finance', bundle)} currency={bundle.currency} />
      {bundle.permissions.folios ? (
        <SnapshotBox open>
          <BusinessContent bundle={bundle} />
        </SnapshotBox>
      ) : null}
      <ActivitySection bundle={bundle} />
    </div>
  );
}
