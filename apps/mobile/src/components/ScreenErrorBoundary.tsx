import type { ReactElement } from 'react';

import { ErrorBoundary } from './ErrorBoundary';

/**
 * `screenLayout` for a navigator (audit M14): each screen gets its own error boundary, so a crash
 * shows the error with «Повторить» on that screen only — the tabs, the back button and the other
 * screens keep working instead of the whole app falling to the crash screen.
 */
export function screenErrorLayout({ children, route }: { children: ReactElement; route: { name: string } }): ReactElement {
    return <ErrorBoundary screen={route.name}>{children}</ErrorBoundary>;
}
