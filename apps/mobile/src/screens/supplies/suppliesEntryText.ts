import type { SupplyBoardResponse } from '@shared-client/supplies';

import { translatePlural, type Translate } from '../../i18n';
import { plannedDateText } from '../../lib/supplies';

/** «Пт, 18 дек. · 12 пунктов» (or «Идёт закупка · …») under the «Закупки» entry of the Work and Business tabs. */
export function suppliesEntrySubtitle(data: SupplyBoardResponse, t: Translate): string {
    const { round, items } = data.board;
    const pending = items.filter((item) => item.status === 'pending').length;
    const when = round.status === 'shopping' ? t('supplies.shoppingTitle') : plannedDateText(round.plannedDate, t);
    return `${when} · ${translatePlural(t, 'supplies.items', pending)}`;
}
