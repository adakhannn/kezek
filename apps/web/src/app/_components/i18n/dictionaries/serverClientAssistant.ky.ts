import type { serverClientAssistantRu } from './serverClientAssistant.ru';

// Kyrgyz server messages of the client booking chat; see serverClientAssistant.ru.ts.
export const serverClientAssistantKy: Record<keyof typeof serverClientAssistantRu, string> = {
    'server.clientAssistant.unavailable': 'Чат убактылуу иштебейт, кадимки жол менен жазылыңыз.',
    'server.clientAssistant.authRequired': 'Чатта жазылуу үчүн кириңиз.',
    'server.clientAssistant.salonNotFound': 'Салон табылган жок.',
    'server.clientAssistant.invalidRequest': 'Билдирүүнү окуй алган жокпуз. Баракты жаңылап, кайра жазыңыз.',
    'server.clientAssistant.messageTooLong': 'Билдирүү өтө узун: 500 белгиден ашпашы керек.',
    'server.clientAssistant.rateLimited': 'Чатка билдирүүлөр өтө көп. Кийинчерээк аракет кылыңыз же кадимки жол менен жазылыңыз.',
    'server.clientAssistant.limiterUnavailable': 'Чаттагы билдирүүлөрдүн чегин текшере алган жокпуз. Кийинчерээк аракет кылыңыз.',
    'server.clientAssistant.stream.failed': 'Жооп бере алган жокмун. Кайра жазып көрүңүз.',
    'server.clientAssistant.stream.interrupted': 'Жооп үзүлүп калды. Кайра жазыңыз.',
    'server.clientAssistant.stream.tooBroad': 'Баарын текшерип үлгүргөн жокмун. Кызматты, күндү же чеберди тактап бериңизчи.',
    'server.clientAssistant.stream.refused': 'Буга жооп бере албайм. Салондун кызматтары, баалары же бош убактысы жөнүндө сураңыз.',
    'server.clientAssistant.draft.notFound': 'Чаттагы бул жазылуу табылган жок.',
    'server.clientAssistant.draft.expired': 'Ырастоо убактысы бүттү. Чаттан убакытты кайра тандап берүүнү сураңыз.',
    'server.clientAssistant.draft.cancelled': 'Чаттагы бул жазылуу мурун эле жокко чыгарылган.',
    'server.clientAssistant.draft.alreadyConfirmed': 'Бул карточка боюнча сиз мурун эле жазылгансыз.',
    'server.clientAssistant.draft.busy': 'Жазылуу түзүлүп жатат. Бир аз күтө туруңуз.',
    'server.clientAssistant.draft.slotTaken': 'Бул убакыт ээленип калды. Чаттан башка убакыт тандап берүүнү сураңыз.',
    'server.clientAssistant.draft.rateLimited': 'Өтө көп басуулар. Бир мүнөт күтө туруңуз.',
    'server.clientAssistant.draft.unavailable': 'Жазыла алган жоксуз. Бир мүнөттөн кийин кайра аракет кылыңыз.',
    'server.clientAssistant.settings.forbidden': 'Чат аркылуу жазылууну бизнестин ээси гана күйгүзө алат.',
    'server.clientAssistant.settings.unavailable': 'Чат аркылуу жазылуунун жөндөөлөрүн жүктөй алган жокпуз. Кийинчерээк аракет кылыңыз.',
    'server.clientAssistant.settings.invalid': 'Чат аркылуу жазылуунун жөндөөсүн сактай алган жокпуз. Баракты жаңылаңыз.',
};
