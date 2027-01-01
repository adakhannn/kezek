'use client';

import { Minus, Plus } from 'lucide-react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { MapCanvas } from '@/lib/mapLibrary';

/** «+» and «−» over the corner of a map, for a hand that holds the phone alone and for a mouse without a wheel. */
export function MapZoom({ map }: { map: MapCanvas }) {
    const { t } = useLanguage();
    const button = 'flex h-11 w-11 items-center justify-center text-[var(--text-primary)] hover:bg-[var(--surface-raised)] active:bg-[var(--surface-raised)]';
    return (
        <div className="absolute right-3 top-3 z-[3] overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)]">
            <button type="button" className={button} aria-label={t('common.map.zoomIn')} onClick={() => map.zoomIn()}>
                <Plus size={20} aria-hidden="true" />
            </button>
            <button type="button" className={`${button} border-t border-[var(--border-subtle)]`} aria-label={t('common.map.zoomOut')} onClick={() => map.zoomOut()}>
                <Minus size={20} aria-hidden="true" />
            </button>
        </div>
    );
}
