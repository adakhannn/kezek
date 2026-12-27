import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { categoryIcon, type CategoryIcon } from '@shared-client/categoryIcons';

import { colors } from '../../constants/colors';

const ICONS: Record<CategoryIcon, ComponentProps<typeof Ionicons>['name']> = {
    scissors: 'cut-outline',
    hand: 'hand-left-outline',
    eye: 'eye-outline',
    sparkles: 'sparkles-outline',
    flower: 'flower-outline',
    pen: 'brush-outline',
    paw: 'paw-outline',
    medical: 'medkit-outline',
    phone: 'phone-portrait-outline',
    car: 'car-outline',
    shirt: 'shirt-outline',
    camera: 'camera-outline',
    sport: 'barbell-outline',
    book: 'book-outline',
    wrench: 'construct-outline',
    store: 'storefront-outline',
};

/** What a place does, as a picture: the website's KindIcon with the app's icons. */
export function KindIcon({ slug }: { slug: string | null | undefined }) {
    return <Ionicons name={ICONS[categoryIcon(slug)]} size={22} color={colors.availability.free} />;
}
