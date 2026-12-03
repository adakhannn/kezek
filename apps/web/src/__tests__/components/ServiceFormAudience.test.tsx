/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import ServiceForm from '@/app/dashboard/services/ServiceForm';

// «Для кого услуга» (docs/AUDIENCE_SPLIT.md): asked only when the salon is for everyone.
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));

const initial = {
    id: 'svc-1',
    name_ru: 'Борода',
    name_ky: null,
    name_en: null,
    duration_min: 30,
    price_from: 400,
    price_to: 400,
    active: true,
    branch_id: 'branch-1',
    branch_ids: ['branch-1'],
    audience: 'men' as const,
};

function renderForm(businessAudience?: 'women' | 'men' | 'all') {
    render(
        <ServiceForm
            initial={initial}
            branches={[{ id: 'branch-1', name: 'Main branch' }]}
            apiBase="/api/services"
            businessAudience={businessAudience}
        />,
    );
}

async function submittedBody() {
    fireEvent.click(screen.getByRole('button', { name: 'services.form.save' }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    return JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
}

beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

it('a salon for everyone: the owner picks who the service is for, and it is sent', async () => {
    renderForm('all');
    const select = screen.getByLabelText('services.form.audience') as HTMLSelectElement;
    expect(select.value).toBe('men');
    expect(Array.from(select.options).map((option) => option.value)).toEqual(['women', 'men', 'all']);

    fireEvent.change(select, { target: { value: 'women' } });

    expect(await submittedBody()).toMatchObject({ audience: 'women', branch_ids: ['branch-1'] });
});

it('a salon for one side: a caption instead of the field, and the value is not sent', async () => {
    renderForm('men');
    expect(screen.queryByLabelText('services.form.audience')).toBeNull();
    expect(screen.getByTestId('service-audience-inherited').textContent).toContain('services.form.audienceInherited.men');

    expect(await submittedBody()).not.toHaveProperty('audience');
});
