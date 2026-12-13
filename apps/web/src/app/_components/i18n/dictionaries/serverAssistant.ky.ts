import type { serverAssistantRu } from './serverAssistant.ru';

// Kyrgyz server messages of the AI assistant («Жардамчы»); see serverAssistant.ru.ts.
export const serverAssistantKy: Record<keyof typeof serverAssistantRu, string> = {
    'server.assistant.unavailable': 'Жардамчы азырынча жеткиликсиз.',
    'server.assistant.forbidden': 'Жардамчы бизнестин ээсине, администраторуна жана менеджерине жеткиликтүү.',
    'server.assistant.invalidRequest': 'Суроону окуу мүмкүн болгон жок. Баракты жаңылап, кайра сураңыз.',
    'server.assistant.questionTooLong': 'Суроо өтө узун: 1000 белгиден ашпашы керек.',
    'server.assistant.rateLimited': 'Суроолор өтө тез-тез жөнөтүлүүдө. Бир мүнөт күтүңүз.',
    'server.assistant.quotaExhausted': 'Бул айга жардамчыга суроолор түгөндү.',
    'server.assistant.quotaUnavailable': 'Суроолордун лимитин текшерүү мүмкүн болгон жок. Кийинчерээк аракет кылыңыз.',
    'server.assistant.stream.failed': 'Жардамчы жооп бере алган жок. Дагы бир жолу аракет кылыңыз — суроо эсептелген жок.',
    'server.assistant.stream.interrupted': 'Жооп үзүлүп калды. Кайра сурап көрүңүз.',
    'server.assistant.stream.tooBroad': 'Суроо өтө кенен болуп калды: көрүп үлгүргөн маалымат боюнча жооп бердим. Мезгилди, филиалды же чеберди тактаңыз.',
    'server.assistant.stream.providerUnavailable': 'Жардамчы убактылуу жеткиликсиз, кийинчерээк аракет кылыңыз.',
    'server.assistant.stream.refused': 'Бул суроого жооп бере албайм. Бизнесиңиздин жазылуулары, акчасы, кардарлары же жүктөмү жөнүндө сураңыз.',
};
