/**
 * Typical services per business category (audit P15б): a new business picks the ones it offers instead of typing
 * each. They are created switched off (active = false): the duration and the price range are only a starting
 * point, and clients see a service only after the owner checks it and switches it on.
 * Category slugs are public.categories.slug.
 */
export type ServiceTemplate = {
    key: string;
    name_ru: string;
    name_ky: string;
    name_en: string;
    duration_min: number;
    price_from: number;
    price_to: number;
};

const t = (key: string, ru: string, ky: string, en: string, duration: number, from: number, to: number): ServiceTemplate =>
    ({ key, name_ru: ru, name_ky: ky, name_en: en, duration_min: duration, price_from: from, price_to: to });

export const SERVICE_TEMPLATES: Readonly<Record<string, readonly ServiceTemplate[]>> = {
    barbershop: [
        t('mens-haircut', 'Мужская стрижка', 'Эркектер чач кырктыруу', "Men's haircut", 45, 400, 600),
        t('clipper-cut', 'Стрижка машинкой', 'Машинка менен кырктыруу', 'Clipper cut', 30, 250, 350),
        t('beard', 'Стрижка бороды', 'Сакал кырктыруу', 'Beard trim', 30, 250, 400),
        t('haircut-beard', 'Стрижка и борода', 'Чач жана сакал', 'Haircut and beard', 60, 600, 900),
        t('kids-haircut', 'Детская стрижка', 'Балдардын чачын кырктыруу', "Kids' haircut", 30, 300, 400),
        t('shave', 'Бритьё опасной бритвой', 'Устара менен кырынуу', 'Straight razor shave', 45, 400, 600),
    ],
    'zhenskaya-parikmaherskaya': [
        t('womens-haircut', 'Женская стрижка', 'Аялдардын чачын кырктыруу', "Women's haircut", 60, 500, 1000),
        t('coloring', 'Окрашивание волос', 'Чач боёо', 'Hair colouring', 120, 1500, 4000),
        t('highlights', 'Мелирование', 'Мелирлөө', 'Highlights', 150, 2000, 5000),
        t('styling', 'Укладка', 'Чач жасалгалоо', 'Styling', 45, 500, 1000),
        t('updo', 'Вечерняя причёска', 'Кечки чач жасалга', 'Evening hairstyle', 90, 1000, 2500),
        t('kids-haircut', 'Детская стрижка', 'Балдардын чачын кырктыруу', "Kids' haircut", 30, 300, 500),
    ],
    'manikyur-pedikyur': [
        t('manicure', 'Маникюр', 'Маникюр', 'Manicure', 60, 500, 800),
        t('gel-manicure', 'Маникюр с покрытием гель-лаком', 'Гель-лак менен маникюр', 'Gel polish manicure', 90, 900, 1500),
        t('pedicure', 'Педикюр', 'Педикюр', 'Pedicure', 90, 900, 1500),
        t('extensions', 'Наращивание ногтей', 'Тырмак узартуу', 'Nail extensions', 150, 1500, 2500),
        t('removal', 'Снятие покрытия', 'Каптоону алуу', 'Polish removal', 20, 200, 300),
    ],
    'brovi-resnitsy': [
        t('brow-shape', 'Коррекция бровей', 'Каш түзөтүү', 'Brow shaping', 30, 300, 500),
        t('brow-tint', 'Окрашивание бровей', 'Каш боёо', 'Brow tint', 30, 300, 500),
        t('brow-lamination', 'Ламинирование бровей', 'Каш ламинациясы', 'Brow lamination', 60, 800, 1200),
        t('lash-extensions', 'Наращивание ресниц', 'Кирпик узартуу', 'Lash extensions', 120, 1200, 2000),
        t('lash-lift', 'Ламинирование ресниц', 'Кирпик ламинациясы', 'Lash lift', 60, 800, 1200),
    ],
    kosmetologiya: [
        t('facial-cleansing', 'Чистка лица', 'Бетти тазалоо', 'Facial cleansing', 60, 1000, 2000),
        t('peeling', 'Пилинг', 'Пилинг', 'Peeling', 45, 1000, 2000),
        t('face-massage', 'Массаж лица', 'Бет массажы', 'Facial massage', 30, 600, 1000),
        t('care', 'Уходовая процедура для лица', 'Бетке кам көрүү', 'Facial care treatment', 60, 1000, 2000),
    ],
    massazh: [
        t('classic', 'Классический массаж', 'Классикалык массаж', 'Classic massage', 60, 1000, 1500),
        t('back', 'Массаж спины', 'Белди массаж', 'Back massage', 30, 600, 900),
        t('relax', 'Расслабляющий массаж', 'Эс алдыруучу массаж', 'Relaxing massage', 60, 1000, 1500),
        t('anticellulite', 'Антицеллюлитный массаж', 'Целлюлитке каршы массаж', 'Anti-cellulite massage', 60, 1200, 1800),
    ],
};

/** The templates of a business's categories, first category first, each name once. */
export function serviceTemplatesFor(categories: readonly string[] | null | undefined): ServiceTemplate[] {
    const seen = new Set<string>();
    const out: ServiceTemplate[] = [];
    for (const slug of categories ?? []) {
        for (const template of SERVICE_TEMPLATES[slug] ?? []) {
            if (seen.has(template.name_ru)) continue;
            seen.add(template.name_ru);
            out.push(template);
        }
    }
    return out;
}
