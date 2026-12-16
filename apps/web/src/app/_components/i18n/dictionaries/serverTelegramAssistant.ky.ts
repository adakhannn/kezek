import type { serverTelegramAssistantRu } from './serverTelegramAssistant.ru';

// Kyrgyz messages of «Запись через Telegram»; see serverTelegramAssistant.ru.ts.
export const serverTelegramAssistantKy: Record<keyof typeof serverTelegramAssistantRu, string> = {
    'server.telegramAssistant.welcome': 'Саламатсызбы! Бул Kezek аркылуу жазылуу: «{salon}». Кайсы кызмат керек жана качан ыңгайлуу экенин жазыңыз, мен бош убакыт таап берем.\n\nБашка жерге жазылуу: /book. Мындан ары жооп бербешим үчүн: /stop.',
    'server.telegramAssistant.intro': 'Саламатсызбы! Бул Kezek боту. Бул жерден кызматка жазылса болот: тейлөө жайын тандаңыз, мен бош убакыт таап берем.',
    'server.telegramAssistant.help': 'Мен кызматка жазылууга жардам берем жана Kezek билдирмелерин жөнөтөм.\n\n/book: тейлөө жайын тандоо\n/start: жазылууну баштоо\n/stop: билдирүүлөргө мындан ары жооп бербөө\n\nKezek\'ке Telegram аркылуу кирүү үчүн сайттан же колдонмодон кирүү барагын ачып, ошол жердеги шилтемеге өтүңүз.',
    'server.telegramAssistant.noBusinesses': 'Азыр Telegram аркылуу жазылса боло турган жер жок. Kezek\'теги тейлөө жайынын барагынан жазылыңыз.',
    'server.telegramAssistant.resume': 'Көптөн бери жазышкан жокпуз. «{salon}» менен улантасызбы же башка жерге жазыласызбы?',
    'server.telegramAssistant.button.resume': 'Улантуу: {salon}',
    'server.telegramAssistant.button.other': 'Башка жер',
    'server.telegramAssistant.textOnly': 'Мен текстти гана түшүнөм. Кайсы кызмат керек жана качан ыңгайлуу экенин жазыңыз.',
    'server.telegramAssistant.contact.ask': 'Сизди жазуу үчүн тейлөө жайына телефон номериңиз керек. Ылдыйдагы «Номерди бөлүшүү» баскычын басыңыз, мен жазылууну дароо бүтүрөм. Номериңизди ушул тейлөө жайы гана алат.\n\nKezek аккаунтуңуз болсо, номерди бөлүшпөсөңүз да болот: Kezek профилиңизден Telegram\'ды туташтырып, мага кайра жазыңыз.',
    'server.telegramAssistant.contact.foreign': 'Өзүңүздүн номериңиз керек. Ылдыйдагы «Номерди бөлүшүү» баскычын басыңыз: башка адамдын байланышы же текст менен жазылган номер жарабайт.',
    'server.telegramAssistant.contact.notNeeded': 'Рахмат, азыр номердин кереги жок, аны сактаган жокмун. Кайсы кызмат керек жана качан ыңгайлуу экенин жазыңыз.',
    'server.telegramAssistant.contact.linked': 'Telegram\'ыңыз эми Kezek аккаунтуңузга туташтырылган, номер керек эмес. Кайсы убакытка жазылгыңыз келгенин дагы бир жолу жазыңыз, мен жазылууну кайра сунуштайм.',
    'server.telegramAssistant.button.shareContact': 'Номерди бөлүшүү',
    'server.telegramAssistant.otherSalon': 'Башка жерге жазылуу үчүн Kezek\'теги анын барагын ачып, «Telegram аркылуу жазылуу» баскычын басыңыз.',
    'server.telegramAssistant.choose.notFound': 'Telegram аркылуу жазылса боло турган жерлердин арасынан мындайды таппадым. Аталышын текшериңиз же тизмени кайра көрүү үчүн /book басыңыз.',
    'server.telegramAssistant.choose.none': 'Азырынча Telegram аркылуу жазылса боло турган башка жер жок.',
    'server.telegramAssistant.choose.unavailable': 'Бул жерге азыр Telegram аркылуу жазылууга болбойт. Башкасын тандоо: /book.',
    'server.telegramAssistant.codeUnknown': 'Бул жерге азыр Telegram аркылуу жазылууга болбойт. Kezek\'теги барагынан жазылыңыз же башкасын тандаңыз: /book.',
    'server.telegramAssistant.stopped': 'Макул, мындан ары билдирүүлөргө жооп бербейм. Бул жерден кайра жазылуу үчүн /start басыңыз.\n\nЖазылууларыңыз жөнүндө билдирмелер келе берет. Аларды Kezek профилиңизден өчүрсөңүз болот.',
    'server.telegramAssistant.started': 'Кайра байланыштабыз. Жазылуу үчүн /book басыңыз.',
    'server.telegramAssistant.off': 'Telegram аркылуу жазылуу азыр иштебейт. Kezek\'теги тейлөө жайынын барагынан жазылыңыз.',
    'server.telegramAssistant.tryAgain': 'Билдирүүңүздү иштетүү мүмкүн болгон жок. Бир мүнөттөн кийин кайра жөнөтүңүз.',
    'server.telegramAssistant.tooFast': 'Билдирүүлөр өтө көп болуп кетти. Бир мүнөт күтүп, кайра басыңыз.',
};
