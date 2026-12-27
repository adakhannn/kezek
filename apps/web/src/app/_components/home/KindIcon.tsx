import { categoryIcon, type CategoryIcon } from '@shared-client/categoryIcons';
import {
    BookOpen,
    Camera,
    Car,
    Dumbbell,
    Eye,
    Flower2,
    Hand,
    PawPrint,
    PenTool,
    Scissors,
    Shirt,
    Smartphone,
    Sparkles,
    Stethoscope,
    Store,
    Wrench,
    type LucideIcon,
} from 'lucide-react';

const PICTURES: Record<CategoryIcon, LucideIcon> = {
    scissors: Scissors,
    hand: Hand,
    eye: Eye,
    sparkles: Sparkles,
    flower: Flower2,
    pen: PenTool,
    paw: PawPrint,
    medical: Stethoscope,
    phone: Smartphone,
    car: Car,
    shirt: Shirt,
    camera: Camera,
    sport: Dumbbell,
    book: BookOpen,
    wrench: Wrench,
    store: Store,
};

/** The picture of a kind of service (its category slug); a place without a kind gets a shop. Always next to words. */
export function KindIcon({ slug }: { slug: string | null | undefined }) {
    const Picture = PICTURES[categoryIcon(slug)];
    return <Picture aria-hidden="true" strokeWidth={1.7} />;
}
