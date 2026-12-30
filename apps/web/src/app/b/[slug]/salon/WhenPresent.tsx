'use client';

import { Component, Suspense, use, type ReactNode } from 'react';

import type { PlacePage } from '@/lib/placePage';

/** The present answer of a page that is drawn as the place was last known (PlaceAtOnce). */
export type PlaceToCome = Promise<PlacePage | null>;

type Props = {
    from: PlaceToCome;
    /** What hangs in its place until then: about as large, and without a word. */
    bar: ReactNode;
    children: (page: PlacePage | null) => ReactNode;
};

function Told({ from, children }: Omit<Props, 'bar'>) {
    return children(use(from));
}

/** The answer has not come and will not: the connection broke. */
class Untold extends Component<{ bar: ReactNode; children: ReactNode }, { broken: boolean }> {
    state = { broken: false };
    static getDerivedStateFromError() { return { broken: true }; }
    render() { return this.state.broken ? this.props.bar : this.props.children; }
}

/** What only the present answer may tell. The server sends it into the open page, so it does not wait for the scripts. */
export function WhenPresent({ from, bar, children }: Props) {
    return <Untold bar={bar}><Suspense fallback={bar}><Told from={from}>{children}</Told></Suspense></Untold>;
}
