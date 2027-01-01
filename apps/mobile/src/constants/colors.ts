import { AUDIENCE_TINTS } from '@shared-client/audienceTint';

export const colors = {
    brand: {
        telegram: '#229ED9',
        whatsapp: '#25D366',
        /** The brand violet on graphite. ONLY the booking progress line and the success ring. */
        violet: '#a888f2',
        /** The sign of Kelchi itself: its ground, the plate and the letters on it. ONLY the frame of a QR code. */
        sign: { ground: '#6d35d0', plate: '#ffb547', letters: '#3f1a8f' },
    },
    /** Messenger brand colours: Telegram (the Profile «Подключить Telegram» button, sign-in icon) and the WhatsApp icon. */
    auth: {
        telegramButtonBackground: 'rgba(96, 165, 250, 0.16)',
        telegramButtonBorder: '#229ED9',
        telegramButtonText: '#38bdf8',
        whatsAppButtonBorder: '#25D366',
        yandexMark: '#FC3F1D',
    },
    /*
     * Direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §2.1, dark column). Actions and
     * selection are ink: near-white on graphite. Gate DC1: the same ink primary on staff and owner
     * screens. `primary` is kept as an alias of the ink fill for switches, the tab bar and timelines.
     */
    accent: {
        primary: '#f1f3f6',
        primaryStrong: '#d4d8df',
        indigo: '#6366f1',
        /** The one primary action: ink fill, pressed fill and the text/icons on it. */
        fill: '#f1f3f6',
        fillPressed: '#d4d8df',
        onFill: '#0b0c0f',
        /** Text actions («Изменить», «Все акции»): ink, weight 600. */
        text: '#f1f3f6',
    },

    /**
     * Selection is ink: a single choice fills with `fill` and its text turns `onFill`; a chosen
     * service row gets a 1.5 dp `border` ring and an ink check.
     */
    selected: {
        fill: '#f1f3f6',
        border: '#f1f3f6',
        onFill: '#0b0c0f',
        /** A track (day count bar) inside a selected chip: on-ink at 30 %. */
        track: 'rgba(11, 12, 15, 0.3)',
    },

    /**
     * The logo's three colours on a time axis, and only there: violet = free time, orange = now.
     * (Magenta = offer lives in `tone.promo`.) Never "selected", never decoration.
     */
    availability: {
        /** Free cells of a strip, slot text, the day count bar. */
        free: '#a888f2',
        /** Slot fill. */
        freeSoft: '#221b33',
        /** Busy and past cells, the empty part of a day bar: the track, not information. */
        busy: '#2a2e36',
        /** The «now» tick on a strip (non-text only). */
        now: '#fc9619',
        /** «сегодня» under the nearest time. */
        nowText: '#ffb457',
    },

    /**
     * «Живые таблички» (direction §5.1): the violet front of the home screen, the amber signs on it and the ropes the plates hang on.
     * Only the home screen with its header and «Помощь»; on every other screen violet stays free time and amber «сегодня».
     */
    home: {
        front: '#3f1a8f',
        onFront: '#ffffff',
        /** The lead and hints on the front. */
        onFront2: '#ece3ff',
        /** Chips and the map button: white over the front. */
        veil: 'rgba(255, 255, 255, 0.14)',
        /** The search field; its words are `text.primary`, the placeholder and the lens `text.secondary`. */
        field: '#15171c',
        rope: '#7a5bc4',
        /** The day switch, the invitation for a business and the client's own visit. */
        sign: '#ffb547',
        onSign: '#2c1166',
        /** The chosen day on a sign, the ring of its second button, the words of a chosen chip. */
        signDeep: '#3f1a8f',
        /** The one filled button on a sign, with white words. */
        signButton: '#0e1014',
    },

    /** W-001: the tint of the chosen side, only on the switch of the map and of a salon page. */
    audience: AUDIENCE_TINTS.dark,

    /**
     * Muted fills for a salon monogram and a person's initials, with the text colour on each
     * (every pair >= 4.5:1, see themeContrast.test.ts). Picked deterministically from the name.
     */
    monogram: [
        { bg: '#272f52', fg: '#c7d2fe' },
        { bg: '#3b2433', fg: '#fecdd3' },
        { bg: '#3a2f22', fg: '#fde68a' },
        { bg: '#1d3a3c', fg: '#99f6e4' },
        { bg: '#302a4d', fg: '#ddd6fe' },
        { bg: '#243047', fg: '#e2e8f0' },
    ] as const,

    /** Neutral graphite, darkest first. Depth = a lighter surface on the canvas, no shadows on cards. */
    surface: {
        canvas: '#0b0c0f',
        page: '#0b0c0f',
        card: '#15171c',
        elevated: '#1d2026',
        emphasis: '#1d2026',
        overlay: 'rgba(0, 0, 0, 0.6)',
    },

    text: {
        /** ink: names, times, prices, headings. */
        primary: '#f1f3f6',
        /** ink2: meta lines, durations. */
        secondary: '#a6acb8',
        /** ink3: axis labels, captions next to readable text. */
        tertiary: '#878d99',
        muted: '#878d99',
        light: '#ffffff',
        dark: '#0b0c0f',
        inverse: '#0b0c0f',
        dangerButton: '#0b0c0f',
    },

    border: {
        /** hairline: separators, the top line of a dock or bar. */
        subtle: '#262a31',
        /** hairline strong: outline controls (outline button, +, segmented). */
        light: '#343943',
        dark: '#1d2026',
        strong: '#4a505b',
    },

    separator: {
        subtle: '#262a31',
        default: '#343943',
        strong: '#4a505b',
    },

    status: {
        confirmed: '#10b981',
        pending: '#f59e0b',
        cancelled: '#ef4444',
        hold: '#f59e0b',
        success: '#10b981',
        warning: '#f59e0b',
        danger: '#ef4444',
        info: '#60a5fa',
    },

    feedback: {
        successSurface: 'rgba(16, 185, 129, 0.16)',
        warningSurface: 'rgba(245, 158, 11, 0.16)',
        dangerSurface: 'rgba(239, 68, 68, 0.16)',
        infoSurface: 'rgba(96, 165, 250, 0.16)',
    },

    /*
     * Design system (docs/mobile/UI_GUIDE.md). One tone = foreground + translucent fill + border,
     * for badges, banners, stat accents and selected states. Prefer these over raw status colors.
     */
    tone: {
        accent: { fg: '#a5b4fc', bg: 'rgba(99, 102, 241, 0.16)', border: 'rgba(129, 140, 248, 0.45)' },
        success: { fg: '#34d399', bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(52, 211, 153, 0.4)' },
        warning: { fg: '#fbbf24', bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(251, 191, 36, 0.4)' },
        danger: { fg: '#f87171', bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(248, 113, 113, 0.45)' },
        info: { fg: '#7dd3fc', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(125, 211, 252, 0.4)' },
        neutral: { fg: '#cbd5e1', bg: 'rgba(148, 163, 184, 0.12)', border: 'rgba(148, 163, 184, 0.3)' },
        /** Promotions only («Акция», «-20%», gift): magenta = offer. */
        promo: { fg: '#ff7db8', bg: '#3a1627', border: 'rgba(255, 125, 184, 0.4)' },
    },

    /** Fills of controls inside a surface (inputs, tracks, skeleton blocks, pressed rows). */
    fill: {
        input: '#101216',
        track: '#262a31',
        /** Skeleton blocks sit on `raised`. */
        skeleton: '#1d2026',
        skeletonHighlight: '#262a31',
        pressed: 'rgba(241, 243, 246, 0.06)',
        /** A quiet selected tint for legacy option cards; client selection is ink (`selected`). */
        selected: 'rgba(241, 243, 246, 0.08)',
        /** A count pill on a selected (ink-filled) chip or tab. */
        onAccent: 'rgba(11, 12, 15, 0.16)',
    },

    /**
     * Switches: green with a light thumb when on, a dark track with a grey thumb when off. Android draws the
     * thumb wider than its track, so the thumb has to be seen on the card too.
     */
    switch: {
        trackOn: '#1c8f5c',
        trackOff: '#343943',
        thumbOn: '#f1f3f6',
        thumbOff: '#a6acb8',
    },

    interactive: {
        focusRing: '#f1f3f6',
        disabledOpacity: 0.7,
        pressedOpacity: 0.85,
    },

    layout: {
        radiusXs: 6,
        radiusSm: 8,
        radiusMd: 10,
        radiusLg: 16,
        radiusXl: 24,
        space1: 4,
        space2: 8,
        space3: 12,
        space4: 16,
        space5: 20,
        space6: 24,
        space8: 32,
    },

    motion: {
        fast: 120,
        base: 180,
        slow: 280,
    },

    shadow: {
        sm: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.05,
            shadowRadius: 2,
            elevation: 1,
        },
        md: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.1,
            shadowRadius: 4,
            elevation: 3,
        },
        lg: {
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.15,
            shadowRadius: 8,
            elevation: 5,
        },
    },

    /*
     * Legacy aliases kept for compatibility during the redesign wave.
     * New work should prefer semantic groups above.
     */
    background: {
        primary: '#0b0c0f',
        secondary: '#15171c',
    },
};

