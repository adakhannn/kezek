/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

import { Card, cardStyles } from '@/components/ui/Card';

describe('Card tone (W9)', () => {
    test('workspace cards keep the old radius and elevation (staff/owner screens and their baselines)', () => {
        expect(cardStyles()).toBe('motion-interactive rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-[var(--shadow-sm)]');
        expect(cardStyles({ variant: 'elevated', hover: true })).toContain('hover:shadow-[var(--shadow-lg)]');
    });

    test.each(['default', 'elevated', 'outlined', 'glass'] as const)('client %s card: radius 12, no shadow, no blur, no lift', (variant) => {
        const classes = cardStyles({ variant, tone: 'client', hover: true });
        expect(classes).toContain('rounded-[var(--radius-card)]');
        expect(classes).not.toContain('radius-lg');
        expect(classes).not.toMatch(/shadow|backdrop-blur|motion-lift/);
        expect(classes).toContain('hover:border-[var(--border-default)]');
    });

    test('Card passes the tone through and keeps its own classes', () => {
        render(<Card tone="client" variant="elevated" padding="lg" className="space-y-4" data-testid="card">x</Card>);
        const classes = screen.getByTestId('card').className;
        expect(classes).toContain('rounded-[var(--radius-card)]');
        expect(classes).toContain('bg-[var(--surface-elevated)]');
        expect(classes).toContain('p-6 space-y-4');
        expect(classes).not.toContain('shadow');
    });
});
