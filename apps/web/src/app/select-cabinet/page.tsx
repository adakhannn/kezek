import { redirect } from 'next/navigation';

import { SelectCabinetClient, type CabinetOption } from './SelectCabinetClient';

import type { ShellRoles } from '@/lib/shellAccount';
import { getShellViewer } from '@/lib/shellViewer';

export const dynamic = 'force-dynamic';

const CABINETS: Array<[role: keyof ShellRoles, option: CabinetOption]> = [
    ['hasAdmin', { path: '/admin', labelKey: 'selectCabinet.optionAdmin' }],
    ['hasDashboard', { path: '/dashboard', labelKey: 'selectCabinet.optionDashboard' }],
    ['hasAdministrator', { path: '/administrator', labelKey: 'selectCabinet.optionAdministrator' }],
    ['hasStaff', { path: '/staff', labelKey: 'selectCabinet.optionStaff' }],
    ['hasCabinet', { path: '/cabinet', labelKey: 'selectCabinet.optionCabinet' }],
];

export default async function SelectCabinetPage() {
    const viewer = await getShellViewer();
    const options = viewer.status === 'signed-in' ? CABINETS.filter(([role]) => viewer.roles[role]).map(([, option]) => option) : [];
    if (options.length < 2) {
        redirect('/');
    }

    return <SelectCabinetClient options={options} />;
}
