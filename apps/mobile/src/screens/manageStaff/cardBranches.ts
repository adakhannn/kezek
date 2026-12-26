import { supabase } from '../../lib/supabase';
import { ensureCurrentBusiness } from '../manage/currentBusiness';
import type { BranchHoursWire } from './api';
import { hasWorkingDays, weekFromBranchHours } from './explicitSchedule';
import type { WeekPlan } from './types';

export type BranchService = { id: string; name_ru: string; name_ky: string | null; name_en: string | null; active: boolean };
/** An active branch as the form of a new master needs it; `week` is null while the branch has no hours. */
export type CardBranch = { id: string; name: string; services: BranchService[]; week: WeekPlan | null };

/** The branches a new master can be added to, with what the card can take from them (the website's readCardBranches). */
export async function readCardBranches(bizId: string): Promise<CardBranch[]> {
    await ensureCurrentBusiness(bizId);
    const [branches, services, hours] = await Promise.all([
        supabase.from('branches').select('id,name').eq('biz_id', bizId).eq('is_active', true).order('name'),
        supabase.from('services').select('id,branch_id,name_ru,name_ky,name_en,active').eq('biz_id', bizId).order('name_ru'),
        supabase.from('branch_working_hours').select('branch_id,day_of_week,intervals,breaks').eq('biz_id', bizId).order('day_of_week'),
    ]);
    // FE-08: a failed read is an error, not "no branches".
    const error = branches.error ?? services.error ?? hours.error;
    if (error) throw error;
    const hourRows = (hours.data ?? []) as unknown as (BranchHoursWire & { branch_id: string })[];
    const serviceRows = (services.data ?? []) as (BranchService & { branch_id: string })[];
    return ((branches.data ?? []) as { id: string; name: string }[]).map(({ id, name }) => {
        const week = weekFromBranchHours(hourRows.filter((row) => row.branch_id === id));
        return {
            id,
            name,
            services: serviceRows.filter((row) => row.branch_id === id)
                .map((row) => ({ id: row.id, name_ru: row.name_ru, name_ky: row.name_ky, name_en: row.name_en, active: row.active })),
            week: hasWorkingDays(week) ? week : null,
        };
    });
}
