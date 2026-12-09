'use client';

import type { SupplyBoardResponse, SupplyItem, SupplySettableStatus, SupplyUrgency } from '@shared-client/supplies';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import {
    addSupplyItem,
    alsoNeedSupplyItem,
    editSupplyItem,
    fetchSuppliesBoard,
    setSupplyItemStatus,
    type SuppliesActor,
} from '@/lib/supplies/suppliesClient';
import {
    actionStatus,
    duplicateItem,
    fill,
    sortSupplyItems,
    suppliesErrorText,
    suppliesHidden,
    supplyItemActions,
    type SuppliesApiResult,
    type SuppliesLocale,
    type SuppliesT,
    type SupplyItemAction,
} from '@/lib/supplies/suppliesView';

/** While the purchase is in progress the page reads the list again this often (SPEC §3 «Two shoppers»). */
export const SUPPLIES_POLL_MS = 15_000;
/** How long «Удалено: … Отменить» stays on screen after a removal. */
export const UNDO_MS = 8_000;

export type SupplyItemDraft = { name: string; qty: string; note: string; urgency: SupplyUrgency };
export type SuppliesLoadState = 'loading' | 'ready' | 'hidden' | 'forbidden' | 'error';

/**
 * The state of one «Закупки» board on the site, shared by /staff/supplies and /dashboard/supplies: the read
 * (with the branch choice and 15 s polling while shopping on a visible tab), the add / edit form (a 409
 * supply_duplicate offers «Тоже нужно»; the author's own duplicate counts as added), status marks shown at
 * once and confirmed by the server, «Отменить» right after a removal, and the result line of each write.
 * The site has no offline queue (SPEC §3): a refused mark is undone by reading the list again.
 */
export function useSuppliesBoard(actor: SuppliesActor, initialBranchId: string | null = null) {
    const { t: translate, locale } = useLanguage();
    const t = translate as SuppliesT;
    const lang = locale as SuppliesLocale;
    const [data, setData] = useState<SupplyBoardResponse | null>(null);
    const [loadState, setLoadState] = useState<SuppliesLoadState>('loading');
    const [branchPick, setBranchPick] = useState<string | null>(initialBranchId);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const [form, setForm] = useState<{ item: SupplyItem | null } | null>(null);
    const [duplicate, setDuplicate] = useState<{ item: SupplyItem; urgency: SupplyUrgency } | null>(null);
    const [lastRemoved, setLastRemoved] = useState<SupplyItem | null>(null);
    const [marks, setMarks] = useState<ReadonlyMap<string, SupplySettableStatus>>(new Map());
    const readSeq = useRef(0);
    const inFlight = useRef(false);

    const load = useCallback(async (): Promise<SupplyBoardResponse | null> => {
        const seq = ++readSeq.current;
        const result = await fetchSuppliesBoard(actor, branchPick);
        // A later read (or a branch change) started meanwhile: its answer wins.
        if (seq !== readSeq.current) return null;
        if (result.ok) {
            setData(result.data);
            setLoadState('ready');
            return result.data;
        }
        if (suppliesHidden(result)) setLoadState('hidden');
        // A failed refresh keeps the list on screen; only the first read shows the refusal.
        else if (!data) setLoadState(result.status === 403 ? 'forbidden' : 'error');
        return null;
    }, [actor, branchPick, data]);

    const loadRef = useRef(load);
    useEffect(() => { loadRef.current = load; }, [load]);

    useEffect(() => {
        void loadRef.current();
    }, [actor, branchPick]);

    const shopping = data?.board.round.status === 'shopping';
    useEffect(() => {
        if (!shopping) return undefined;
        const timer = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            if (inFlight.current) return;
            void loadRef.current();
        }, SUPPLIES_POLL_MS);
        return () => clearInterval(timer);
    }, [shopping]);

    useEffect(() => {
        if (!lastRemoved) return undefined;
        const timer = setTimeout(() => setLastRemoved(null), UNDO_MS);
        return () => clearTimeout(timer);
    }, [lastRemoved]);

    /** A refusal: the localized text (nothing when the feature went away), then the list is read again. */
    const refuse = useCallback(async (result: Extract<SuppliesApiResult<unknown>, { ok: false }>) => {
        if (suppliesHidden(result)) setLoadState('hidden');
        else setError(suppliesErrorText(result, t));
        await loadRef.current();
    }, [t]);

    /** Runs one write (one at a time); `success` is shown when it is accepted, then the list is read again. */
    const run = useCallback(async <T,>(request: () => Promise<SuppliesApiResult<T>>, success: string | ((data: T) => string) | null): Promise<T | null> => {
        if (inFlight.current) return null;
        inFlight.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await request();
            if (!result.ok) {
                await refuse(result);
                return null;
            }
            if (success) setNotice(typeof success === 'function' ? success(result.data) : success);
            await loadRef.current();
            return result.data;
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }, [refuse]);

    const alsoNeed = useCallback(async (item: SupplyItem, urgency?: SupplyUrgency) => {
        await run(() => alsoNeedSupplyItem(actor, item.id, urgency), fill(t('supplies.alsoDone'), { name: item.name }));
    }, [actor, run, t]);

    const submitForm = useCallback(async (draft: SupplyItemDraft) => {
        const branchId = data?.branchId;
        if (!branchId || !form || inFlight.current) return;
        const editing = form.item;
        const body = { name: draft.name, qty: draft.qty || null, note: draft.note || null, urgency: draft.urgency };
        inFlight.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = editing ? await editSupplyItem(actor, editing.id, body) : await addSupplyItem(actor, { branchId, ...body });
            if (result.ok) {
                setForm(null);
                setNotice(editing ? t('supplies.saved') : fill(t('supplies.added'), { name: draft.name }));
                await loadRef.current();
                return;
            }
            const listed = editing ? null : duplicateItem(result);
            if (!listed) {
                // The form stays open with the refusal under it, unless the list itself is gone or stale.
                await refuse(result);
                return;
            }
            setForm(null);
            // A retried add of one's own item comes back as a duplicate: it is in the list.
            if (listed.isOwn) setNotice(fill(t('supplies.alreadyListed'), { name: listed.name }));
            else setDuplicate({ item: listed, urgency: draft.urgency });
            await loadRef.current();
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }, [actor, data?.branchId, form, refuse, t]);

    /**
     * A status mark: shown at once, then sent after the marks before it (one at a time, in the order they
     * were made, as the app's queue), so «Удалить», «Отменить», «Купил» on one item arrive in that order and
     * the last one wins on the server too. A refusal reads the list again.
     */
    const markChain = useRef<Promise<void>>(Promise.resolve());
    const mark = useCallback((item: SupplyItem, status: SupplySettableStatus) => {
        setMarks((current) => new Map(current).set(item.id, status));
        setError('');
        const send = async () => {
            const result = await setSupplyItemStatus(actor, item.id, status);
            if (!result.ok) await refuse(result);
            else await loadRef.current();
            setMarks((current) => {
                if (current.get(item.id) !== status) return current;
                const next = new Map(current);
                next.delete(item.id);
                return next;
            });
        };
        markChain.current = markChain.current.then(send, send);
        return markChain.current;
    }, [actor, refuse]);

    const runAction = useCallback((item: SupplyItem, action: SupplyItemAction) => {
        if (action === 'edit') {
            setError('');
            setForm({ item });
            return;
        }
        if (action === 'also') {
            void alsoNeed(item);
            return;
        }
        const status = actionStatus(action);
        if (!status) return;
        if (action === 'remove') setLastRemoved(item);
        else if (lastRemoved?.id === item.id) setLastRemoved(null);
        setNotice('');
        void mark(item, status);
    }, [alsoNeed, lastRemoved, mark]);

    /** The board's items with the marks on their way applied, in the list's order. */
    const items = useMemo(() => {
        if (!data) return [];
        const shown = data.board.items.map((item) => {
            const status = marks.get(item.id);
            return status && status !== item.status ? { ...item, status } : item;
        });
        return sortSupplyItems(shown, data.board.round.status);
    }, [data, marks]);

    const branch = data?.branches.find((item) => item.id === data.branchId) ?? null;
    const inactive = branch ? !branch.isActive : false;
    const viewer = { canManage: !!data?.board.canManage, canAdd: !!data?.board.canAdd, readOnly: inactive };

    return {
        t,
        lang,
        data,
        loadState,
        load,
        branch,
        inactive,
        items,
        marking: marks,
        selectBranch: (id: string) => {
            setLastRemoved(null);
            setNotice('');
            setError('');
            setBranchPick(id);
        },
        busy,
        notice,
        error,
        setNotice,
        setError,
        run,
        form,
        openAdd: () => { setError(''); setForm({ item: null }); },
        closeForm: () => setForm(null),
        submitForm: (draft: SupplyItemDraft) => void submitForm(draft),
        duplicate,
        confirmDuplicate: () => {
            const target = duplicate;
            setDuplicate(null);
            if (target) void alsoNeed(target.item, target.urgency);
        },
        cancelDuplicate: () => setDuplicate(null),
        actionsOf: (item: SupplyItem) => supplyItemActions(item, viewer),
        runAction,
        lastRemoved,
        undoRemove: () => {
            if (lastRemoved) runAction(lastRemoved, 'restore');
        },
    };
}

export type SuppliesBoardState = ReturnType<typeof useSuppliesBoard>;
