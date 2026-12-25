/** @jest-environment jsdom */
import { act, render } from '@testing-library/react';

import { FreshPages } from '@/components/FreshPages';
import { pagesChanged } from '@/lib/pagesChanged';
import { saveServiceMaster } from '@/lib/serviceMasterClient';

/* Back showed a settings form with the values of before the save: Next keeps the pages the person came from until `router.refresh()`. */

const mockRouter = { refresh: jest.fn() };
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const originalFetch = global.fetch;
beforeEach(() => mockRouter.refresh.mockReset());
afterEach(() => { global.fetch = originalFetch; });

test('a save drops the kept pages once; without the component nothing listens', () => {
    const { unmount } = render(<FreshPages />);
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    act(() => pagesChanged());
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    unmount();
    pagesChanged();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
});

test('the shared save of a service of a master tells it only when it was saved', async () => {
    render(<FreshPages />);
    global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ ok: false, message: 'refused' }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    expect(await saveServiceMaster('s', 'm', true, 'fallback')).toBe('refused');
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    expect(await saveServiceMaster('s', 'm', true, 'fallback')).toBeNull();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
});
