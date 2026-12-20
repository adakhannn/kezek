/** @jest-environment jsdom */
import { serviceTemplatesFor, SERVICE_TEMPLATES } from '@shared-client/serviceTemplates';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ServiceTemplatesCard } from '@/app/dashboard/services/ServiceTemplatesCard';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string) => key }),
}));

describe('typical services (audit P15б)', () => {
    beforeEach(() => { refresh.mockReset(); });

    test('every template is valid for the create route and named in three languages', () => {
        for (const list of Object.values(SERVICE_TEMPLATES)) {
            for (const item of list) {
                expect(item.duration_min).toBeGreaterThan(0);
                expect(item.price_to).toBeGreaterThanOrEqual(item.price_from);
                expect(item.name_ru && item.name_ky && item.name_en).toBeTruthy();
            }
        }
        expect(serviceTemplatesFor(['unknown'])).toEqual([]);
        expect(serviceTemplatesFor(null)).toEqual([]);
        // A name that is in two categories is offered once.
        const both = serviceTemplatesFor(['barbershop', 'zhenskaya-parikmaherskaya']);
        expect(both.filter((item) => item.name_ru === 'Детская стрижка')).toHaveLength(1);
    });

    test('creates the ticked services switched off in every branch', async () => {
        const templates = serviceTemplatesFor(['massazh']);
        const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
        global.fetch = fetchMock as never;
        render(<ServiceTemplatesCard templates={templates} branchIds={['b1', 'b2']} />);
        fireEvent.click(screen.getByLabelText(/Массаж спины/));
        fireEvent.click(screen.getByTestId('service-templates-add'));
        await waitFor(() => expect(refresh).toHaveBeenCalled());
        expect(fetchMock).toHaveBeenCalledTimes(templates.length - 1);
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body).toMatchObject({ name_ru: 'Классический массаж', active: false, branch_ids: ['b1', 'b2'], duration_min: 60 });
        expect(fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).name_ru)).not.toContain('Массаж спины');
    });

    test('a refused service stops the run and says so', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ ok: false, message: 'Нет доступа' }) }) as never;
        render(<ServiceTemplatesCard templates={serviceTemplatesFor(['massazh'])} branchIds={['b1']} />);
        fireEvent.click(screen.getByTestId('service-templates-add'));
        expect((await screen.findByRole('alert')).textContent).toBe('Нет доступа');
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test('nothing without templates or branches', () => {
        const { container } = render(<ServiceTemplatesCard templates={[]} branchIds={['b1']} />);
        expect(container.innerHTML).toBe('');
    });
});
