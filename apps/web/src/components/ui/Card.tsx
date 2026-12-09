'use client';

import { clsx } from 'clsx';
import { HTMLAttributes, forwardRef } from 'react';
import type React from 'react';

type CardVariant = 'default' | 'elevated' | 'outlined' | 'glass';
type CardPadding = 'none' | 'sm' | 'md' | 'lg';
/** client: direction C card on client pages (radius 12, no shadow); workspace: staff/owner/admin screens. */
type CardTone = 'workspace' | 'client';

interface CardStyleOptions {
    variant?: CardVariant;
    hover?: boolean;
    padding?: CardPadding;
    tone?: CardTone;
    className?: string;
}

interface CardProps extends HTMLAttributes<HTMLDivElement> {
    variant?: CardVariant;
    hover?: boolean;
    padding?: CardPadding;
    tone?: CardTone;
}

const baseStyles = 'motion-interactive';

const toneRadius: Record<CardTone, string> = {
    workspace: 'rounded-[var(--radius-lg)]',
    client: 'rounded-[var(--radius-card)]',
};

const variants: Record<CardVariant, string> = {
    default: 'border border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-[var(--shadow-sm)]',
    elevated: 'border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--shadow-md)]',
    outlined: 'border border-[var(--border-default)] bg-transparent',
    glass: 'border border-[var(--border-subtle)] bg-[var(--surface-overlay)] backdrop-blur-md shadow-[var(--shadow-md)]',
};

const paddings: Record<CardPadding, string> = {
    none: '',
    sm: 'p-4',
    md: 'p-5',
    lg: 'p-6',
};

// C has no elevation on cards: the client tone drops the variant's shadow and blur.
function withoutElevation(classes: string) {
    return classes.split(' ').filter((c) => !c.startsWith('shadow-') && !c.startsWith('backdrop-blur')).join(' ');
}

export function cardStyles({
    variant = 'default',
    hover = false,
    padding = 'none',
    tone = 'workspace',
    className,
}: CardStyleOptions = {}) {
    const client = tone === 'client';
    return clsx(
        baseStyles,
        toneRadius[tone],
        client ? withoutElevation(variants[variant]) : variants[variant],
        paddings[padding],
        hover && (client
            ? 'cursor-pointer hover:border-[var(--border-default)]'
            : 'motion-lift cursor-pointer hover:border-[var(--border-default)] hover:shadow-[var(--shadow-lg)]'),
        className,
    );
}

const CardComponent = (
    { className, variant = 'default', hover = false, padding = 'none', tone = 'workspace', children, ...props }: CardProps,
    ref: React.ForwardedRef<HTMLDivElement>,
) => {
    return (
        <div ref={ref} className={cardStyles({ variant, hover, padding, tone, className })} {...props}>
            {children}
        </div>
    );
};

export const Card = forwardRef<HTMLDivElement, CardProps>(CardComponent);

Card.displayName = 'Card';
