'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { presetRange, rangeError, type ReportsPreset } from './reportsPeriod';

import type { ReportsResponse } from '@/lib/reports/reportsTypes';

export type ReportsOption = { id: string; name: string; inactive?: boolean };

type Answer = { key: string; data: ReportsResponse | null; error: string | null; loadedAt: Date | null };

async function readJson<T>(url: string): Promise<T | null> {
    try {
        const response = await fetch(url, { cache: 'no-store' });
        const json = (await response.json()) as { ok?: boolean; data?: T };
        return response.ok && json.ok ? (json.data ?? null) : null;
    } catch {
        return null;
    }
}

/**
 * The key a report answers under: its explicit period and the filters asked for. The first request (no dates) is then
 * the same request as the «30 дней» preset once the business's today is known, and is not sent twice.
 */
function canonicalKey(requestKey: string, data: ReportsResponse): string {
    const hash = requestKey.lastIndexOf('#');
    const asked = new URLSearchParams(requestKey.slice(0, hash));
    const params = new URLSearchParams({ from: data.period.from, to: data.period.to });
    for (const name of ['branchId', 'staffId']) {
        const value = asked.get(name);
        if (value) params.set(name, value);
    }
    return `${params.toString()}${requestKey.slice(hash)}`;
}

/**
 * The state of «Отчёты»: period preset or custom range, branch and master filters, the report and the options of the
 * filters. The first request has no dates (the server's default: the last 30 days by the business's today); the
 * presets are then computed from that today.
 */
export function useReportsData() {
    const [preset, setPreset] = useState<ReportsPreset>('30');
    const [customFrom, setCustomFrom] = useState('');
    const [customTo, setCustomTo] = useState('');
    const [branchId, setBranchId] = useState('');
    const [staffId, setStaffId] = useState('');
    const [today, setToday] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<Answer | null>(null);
    const answeredKey = useRef<string | null>(null);
    const [branches, setBranches] = useState<ReportsOption[]>([]);
    const [staff, setStaff] = useState<ReportsOption[]>([]);

    const customError = preset === 'custom' ? rangeError(customFrom, customTo) : null;
    const range = useMemo(() => {
        if (preset === 'custom') return customError ? null : { from: customFrom, to: customTo };
        return today ? presetRange(preset, today) : { from: '', to: '' };
    }, [preset, customFrom, customTo, customError, today]);

    const requestKey = useMemo(() => {
        if (!range) return null;
        const params = new URLSearchParams();
        if (range.from) params.set('from', range.from);
        if (range.to) params.set('to', range.to);
        if (branchId) params.set('branchId', branchId);
        if (staffId) params.set('staffId', staffId);
        return `${params.toString()}#${attempt}`;
    }, [range, branchId, staffId, attempt]);

    useEffect(() => {
        if (!requestKey || answeredKey.current === requestKey) return;
        let ignore = false;
        const query = requestKey.slice(0, requestKey.lastIndexOf('#'));
        void (async () => {
            let next: Answer;
            try {
                const response = await fetch(`/api/dashboard/reports${query ? `?${query}` : ''}`, { cache: 'no-store' });
                const json = (await response.json()) as { ok?: boolean; data?: ReportsResponse; message?: string };
                next = response.ok && json.ok && json.data
                    ? { key: canonicalKey(requestKey, json.data), data: json.data, error: null, loadedAt: new Date() }
                    : { key: requestKey, data: null, error: json.message || '', loadedAt: null };
            } catch {
                next = { key: requestKey, data: null, error: '', loadedAt: null };
            }
            if (ignore) return;
            answeredKey.current = next.key;
            setAnswer(next);
            if (next.data) setToday((current) => current ?? next.data!.period.today);
        })();
        return () => { ignore = true; };
    }, [requestKey]);

    useEffect(() => {
        let ignore = false;
        void (async () => {
            const [branchRows, staffList] = await Promise.all([
                readJson<Array<{ id: string; name: string }>>('/api/dashboard/branches/list'),
                readJson<{ rows?: Array<{ id: string; full_name: string | null; is_active: boolean | null }> }>('/api/dashboard/staff'),
            ]);
            if (ignore) return;
            setBranches(Array.isArray(branchRows) ? branchRows.map((row) => ({ id: String(row.id), name: String(row.name) })) : []);
            const rows = Array.isArray(staffList?.rows) ? staffList.rows : [];
            setStaff(rows
                .map((row) => ({ id: row.id, name: row.full_name?.trim() || '', inactive: row.is_active === false }))
                .sort((a, b) => Number(a.inactive) - Number(b.inactive) || a.name.localeCompare(b.name)));
        })();
        return () => { ignore = true; };
    }, []);

    const current = answer && answer.key === requestKey ? answer : null;
    // While a new period loads, the previous report stays on screen (dimmed by the page).
    const shown = current ?? answer;
    return {
        preset,
        setPreset: (value: ReportsPreset) => {
            if (value === 'custom' && !customFrom && !customTo && shown?.data) {
                setCustomFrom(shown.data.period.from);
                setCustomTo(shown.data.period.to);
            }
            setPreset(value);
        },
        customFrom,
        customTo,
        setCustomFrom,
        setCustomTo,
        customError,
        branchId,
        setBranchId,
        staffId,
        setStaffId,
        branches,
        staff,
        data: shown?.data ?? null,
        error: current ? current.error : null,
        loadedAt: shown?.loadedAt ?? null,
        loading: !!requestKey && !current,
        retry: () => setAttempt((value) => value + 1),
    };
}
