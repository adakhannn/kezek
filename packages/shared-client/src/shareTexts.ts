/**
 * Ready words with which a business, or a master, tells the clients that they can book themselves («Как рассказать клиентам»). They are read
 * by clients, so there are two languages of them, the ones clients speak, whatever language the cabinet is in. The link stands on a line of
 * its own: messengers make it easy to press and show the page under it.
 */
export type ShareTextLocale = 'ru' | 'ky';
/** Who speaks: «запишем сами» or «я вас запишу». */
type ShareVoice = 'business' | 'master';

/** To paste: an answer in a chat, the greeting of WhatsApp Business, the description of the Instagram profile, a story. */
export const SHARE_TEXTS = ['answer', 'greeting', 'profile', 'story'] as const;
export type ShareTextId = (typeof SHARE_TEXTS)[number];

const TEXTS: Record<ShareTextLocale, Record<ShareVoice, Record<ShareTextId, string>>> = {
    ru: {
        business: {
            answer: 'Здравствуйте! Свободное время и цены здесь:\n{link}\nВыберите, что удобно, напишите имя и телефон, и время ваше. Не получается? Напишите, запишем сами.',
            greeting: 'Здравствуйте! Записаться можно в любое время, даже ночью:\n{link}\nИли напишите, ответим, как освободимся.',
            profile: 'Запись онлайн, выберите время ↓',
            story: 'Теперь можно записаться самим, даже ночью. Выберите время по ссылке',
        },
        master: {
            answer: 'Здравствуйте! Моё свободное время и цены здесь:\n{link}\nВыберите, что удобно, напишите имя и телефон, и время ваше. Не получается? Напишите мне, я вас запишу.',
            greeting: 'Здравствуйте! Записаться ко мне можно в любое время, даже ночью:\n{link}\nИли напишите, отвечу, как освобожусь.',
            profile: 'Запись ко мне онлайн, выберите время ↓',
            story: 'Теперь ко мне можно записаться самим, даже ночью. Выберите время по ссылке',
        },
    },
    ky: {
        business: {
            answer: 'Саламатсызбы! Бош убакыт жана баалар бул жерде:\n{link}\nЫңгайлуусун тандап, атыңызды жана телефонуңузду жазыңыз, убакыт сиздики. Болбой жатса, бизге жазыңыз, өзүбүз жазып коёбуз.',
            greeting: 'Саламатсызбы! Каалаган убакта, түнкүсүн да өзүңүз жазыла аласыз:\n{link}\nЖе билдирүү жазыңыз, бошогондо жооп беребиз.',
            profile: 'Онлайн жазылуу, убакыт тандаңыз ↓',
            story: 'Эми өзүңүз жазыла аласыз, түнкүсүн да. Шилтеме аркылуу убакыт тандаңыз',
        },
        master: {
            answer: 'Саламатсызбы! Менин бош убактым жана баалар бул жерде:\n{link}\nЫңгайлуусун тандап, атыңызды жана телефонуңузду жазыңыз, убакыт сиздики. Болбой жатса, мага жазыңыз, жазып коём.',
            greeting: 'Саламатсызбы! Мага каалаган убакта, түнкүсүн да өзүңүз жазыла аласыз:\n{link}\nЖе билдирүү жазыңыз, бошогондо жооп берем.',
            profile: 'Мага онлайн жазылуу, убакыт тандаңыз ↓',
            story: 'Эми мага өзүңүз жазыла аласыз, түнкүсүн да. Шилтеме аркылуу убакыт тандаңыз',
        },
    },
};

/** On the posters, in both languages at once: everybody reads the one they know. */
export const POSTER_LINES = {
    large: { ru: 'Наведите камеру и запишитесь', ky: 'Камераны каратып, жазылып коюңуз' },
    small: { ru: 'Пока вы здесь, запишитесь на следующий раз', ky: 'Азыр эле кийинки жолкуга жазылып коюңуз' },
    /** The QR of the hall leads to the choice of both. */
    hall: { ru: 'Сейчас или на время: наведите камеру', ky: 'Азырбы же убакыткабы: камераны каратыңыз' },
} as const;

/** On the picture of a gift certificate (docs/GIFT_CERTIFICATES.md): the buyer and the guest may speak either. */
export const CERTIFICATE_LINES = {
    title: { ru: 'Подарочный сертификат', ky: 'Белек сертификаты' },
    giver: { ru: 'От кого: {name}', ky: 'Кимден: {name}' },
    code: { ru: 'Остаток и запись по QR', ky: 'Калдыгы жана жазылуу: QR' },
    until: { ru: 'Действует до {date}', ky: '{date} чейин жарактуу' },
    som: 'сом',
} as const;

/** To say aloud: when a visit ends, and next to the code. */
const SAYINGS: Record<ShareTextLocale, readonly string[]> = {
    ru: ['Когда вас ждать в следующий раз? Давайте сразу запишу.', 'Наведите телефон сюда, увидите свободное время.'],
    ky: ['Кийинки жолу качан келесиз? Азыр эле жазып коёюн.', 'Телефонуңузду бул жерге каратыңыз, бош убакытты көрөсүз.'],
};

export function shareText(id: ShareTextId, voice: ShareVoice, locale: ShareTextLocale, link: string): string {
    return TEXTS[locale][voice][id].replace('{link}', () => link);
}

export function shareSayings(locale: ShareTextLocale): readonly string[] {
    return SAYINGS[locale];
}
