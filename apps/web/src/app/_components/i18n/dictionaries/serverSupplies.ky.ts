import type { serverSuppliesRu } from './serverSupplies.ru';

// Kyrgyz server messages of supplies («Сатып алуулар»); see serverSupplies.ru.ts.
export const serverSuppliesKy: Record<keyof typeof serverSuppliesRu, string> = {
    'server.supplies.unavailable': 'Сатып алуулар азырынча жеткиликсиз.',
    'server.supplies.invalid': 'Сатып алуунун маалыматтарын текшериңиз.',
    'server.supplies.forbidden': 'Бул филиалдын сатып алууларына кирүү укугуңуз жок.',
    'server.supplies.notFound': 'Нерсе же сатып алуу табылган жок. Баракты жаңыртыңыз.',
    'server.supplies.duplicate': 'Мындай нерсе тизмеде бар. «Мага да керек» деп белгилеңиз.',
    'server.supplies.limit': 'Тизмеде нерселер өтө көп: {limit} нерседен ашпашы керек.',
    'server.supplies.addDisabled': 'Жетекчи чеберлерге нерсе кошууну өчүрүп койгон.',
    'server.supplies.roundDone': 'Бул сатып алуу аяктап калган. Баракты жаңыртыңыз.',
    'server.supplies.branchInactive': 'Филиал активдүү эмес: сатып алуулар тизмесин көрүүгө гана болот.',
    'server.supplies.notPending': 'Бул нерсе белгиленип калган. Баракты жаңыртыңыз.',
    'server.supplies.datePast': 'Бул күн өтүп кеткен. Бүгүнкү же келерки күндү тандаңыз.',
    'server.supplies.empty': 'Тизмеде сатып ала турган нерсе жок.',
    'server.supplies.notShopping': 'Сатып алуу али башталган жок.',
    'server.supplies.busy': 'Сатып алуулар тизмеси азыр жаңыртылып жатат. Бир нече секунддан кийин кайталаңыз.',
    'server.supplies.failed': 'Сатып алуулардагы өзгөртүүлөр сакталган жок. Дагы бир жолу аракет кылыңыз.',
};
