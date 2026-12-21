/** Says whether the master performs the service (PUT …/masters, audit M19). The message to show, or null on success. */
export async function saveServiceMaster(serviceId: string, staffId: string, enabled: boolean, fallback: string): Promise<string | null> {
    try {
        const response = await fetch(`/api/dashboard/services/${serviceId}/masters`, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ staff_id: staffId, enabled }),
        });
        const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
        return response.ok && json?.ok ? null : json?.message || fallback;
    } catch {
        return fallback;
    }
}
