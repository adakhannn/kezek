'use client';

import { useState } from 'react';

import { CycleToggle, PlanCards } from '@/components/billing/PlanCards';
import type { BillingCatalogPlan, BillingCycle } from '@/lib/billing/billingTypes';

/** The public catalog with the month/year switch (read-only cards). */
export function PricingPlans({ plans }: { plans: BillingCatalogPlan[] }) {
    const [cycle, setCycle] = useState<BillingCycle>('month');
    return (
        <div className="space-y-5">
            <div className="flex justify-center"><CycleToggle cycle={cycle} onChange={setCycle} /></div>
            <PlanCards plans={plans} cycle={cycle} />
        </div>
    );
}
