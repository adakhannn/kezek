import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * Text rules of the booking chats in messengers (docs/assistant/WHATSAPP_ASSISTANT.md): the salon code of a wa.me link, STOP
 * and START, «другое заведение», a bare «отмена» while a booking is proposed and the reply language.
 * Pure functions, no I/O.
 */

/** The salon code: «#k-» and 6 characters of [a-z2-9] (no 0/1/l/o: read aloud and typed by hand). */
export const SALON_CODE = /#k-([a-z2-9]{6})(?![a-z0-9])/i;

export function salonCodeOf(text: string): string | null {
    const match = SALON_CODE.exec(text);
    return match ? match[1].toLowerCase() : null;
}

/** The text without the code and the prefilled «Запись в … » words: what the client added, if anything. */
export function textWithoutCode(text: string): string {
    return text.replace(SALON_CODE, ' ').replace(/\s+/g, ' ').trim();
}

// Quotes go too: our texts say «напишите «стоп»», and a copied word keeps them.
const normalize = (text: string) => text.trim().toLowerCase().replace(/ё/g, '\u0435').replace(/^[«»“”"]+|[«»“”".!?,;:]+$/g, '').replace(/\s+/g, ' ');

/** STOP in the three languages (and the WhatsApp convention STOP / UNSUBSCRIBE): no more answers until START. */
export function isStopText(text: string): boolean {
    return /^(?:stop|unsubscribe|стоп|отписаться|токто|токтот)$/.test(normalize(text));
}

export function isStartText(text: string): boolean {
    return /^(?:start|subscribe|старт|начать|баштоо|башта)$/.test(normalize(text));
}

/**
 * «Другое заведение» is what our texts suggest (docs/GLOSSARY.md); «другой салон» stays: older messages in the chats name it,
 * and people say it.
 */
const SWITCH_SALON = [
    /^(?:другой|сменить|выбрать|поменять) салон$/,
    /^(?:другое|сменить|выбрать|поменять) (?:заведение|место)$/,
    /^(?:change|another|other|switch|choose)(?: the| a)? (?:salon|business|place)$/,
    /^башка (?:салон|жер|жай|тейлөө жайы)$/,
    /^(?:салонду|жерди|тейлөө жайын) алмаштыруу$/,
];

/** «Другое заведение»: the list of other salons; the present one stays until a row is tapped. */
export function isSwitchSalonText(text: string): boolean {
    const command = normalize(text);
    return SWITCH_SALON.some((phrase) => phrase.test(command));
}

/**
 * A bare «отмена» / «нет» while a booking is proposed: the proposal is dropped, nothing reaches the model. Without an
 * open proposal the word reaches the model as plain text: the assistant has no tool that cancels a booking, so a bare
 * cancel word in a live conversation never cancels a real booking (outside one it stays with the inbox).
 */
export function isCancelText(text: string): boolean {
    return /^(?:отмена|отменить(?: бронь| запись)?|не надо|нет|cancel|no|жок|керек эмес|жокко чыгаруу)$/.test(normalize(text));
}

const MY_BOOKINGS = [
    /^(?:отмен(?:а|ить|и|ите)|перенос|перенести|перенеси|перенесите|изменить)(?: (?:мою|мои|эту|моей|этой))?(?: (?:запись|записи|бронь|визит))?$/,
    /^(?:мо[ияю]|покажи(?:те)? мои) запис[иь]$/,
    /^(?:я )?не (?:приду|смогу(?: прийти)?|получится прийти)$/,
    /^(?:cancel|move|reschedule|change)(?: (?:my|the|this))?(?: (?:booking|appointment|visit))?$/,
    /^my (?:bookings?|appointments?)$/,
    /^i (?:can't|cannot|can’t) (?:come|make it)$/,
    /^(?:жазылуу(?:ну|мду)? )?(?:жокко чыгар(?:уу|ып бер|ып бериңиз|ыңыз)?|жылдыр(?:уу|ып бер|ып бериңиз|ыңыз)?)$/,
    /^(?:менин )?жазылуу(?:м|лар|ларым)$/,
    /^(?:мен )?(?:бара|келе) албайм$/,
];

/** «Отмена», «перенести запись», «не приду»: the client's own bookings with their buttons, no model. Never a bare «нет». */
export function isMyBookingsText(text: string): boolean {
    const words = normalize(text);
    return MY_BOOKINGS.some((phrase) => phrase.test(words));
}

const STAFF = [
    /^(?:позов(?:и|ите)|позвать|нужен|хочу|дай(?:те)?|соедини(?:те)?(?: с)?)(?: мне)? (?:сотрудник[аом]*|человек[аом]*|оператор[аом]*|администратор[аом]*|менеджер[аом]*)$/,
    /^(?:сотрудник|оператор|администратор|живой человек)$/,
    /^(?:call|get|i need|i want|(?:i want to |let me |can i )?(?:talk|speak) (?:to|with))(?: me)?(?: an?| the)?(?: real| live)? (?:person|human|operator|administrator|someone|manager|staff(?: member)?|member of staff|employee)$/,
    /^(?:operator|human|staff)$/,
    /^(?:кызматкерди|операторду|администраторду|адамды) (?:чакыр(?:уу|ып бер|ыңыз)?|чакырып бериңиз(?:чи)?)$/,
    /^(?:кызматкер|оператор|администратор|адам) менен (?:сүйлөшүү|сүйлөшкүм келет|сүйлөшсөм болобу|байланыштырыңыз)$/,
];

/** «Позвать сотрудника»: a person of the business instead of the bot. */
export function isStaffText(text: string): boolean {
    const words = normalize(text);
    return STAFF.some((phrase) => phrase.test(words));
}

const BOOKING_ASK = /(?:^|[^а-яёa-z])(?:запис(?:ать|аться|ь на )|запиши|запишусь|забронир|хочу на (?:стриж|маник|педик|массаж)|свободн(?:о|ое|ые) (?:время|врем|окн|мест)|жазыл|жазып кой|жазгыла|бош (?:убакыт|орун)|book(?:ing)?(?![a-z])|appointment)/;

/** About a booking that exists, or thanks for one: for the inbox and the business. */
const ABOUT_OWN_BOOKING = /отмен|перенес|перенос|опозда|спасибо|рахмат|жокко|жылдыр|cancel|reschedul|thank/;

/**
 * A wish to book from a WhatsApp number the chat does not know: only such a message starts a conversation without a
 * business code. «Спасибо» to a reminder or any other talk stays with the inbox.
 */
export function isBookingAskText(text: string): boolean {
    const words = normalize(text);
    return BOOKING_ASK.test(words) && !ABOUT_OWN_BOOKING.test(words);
}

/** A bare yes («да», «ок», «ооба»): while a salon is being chosen it is no salon name. */
export function isConfirmText(text: string): boolean {
    return /^(?:подтвердить|подтверди|подтверждаю|confirm|да|ок|ok|yes|ооба|макул)$/.test(normalize(text));
}

/** Kyrgyz words typed on a Russian keyboard (no ң ө ү) that are not Russian words. */
const KYRGYZ_WORD = /^(?:салам|саламатсызбы|саламатсыздарбы|кыргызча\S*|жаз(?:ыл|са|ып|ган|гыл|уу|дыр)\S*|канча\S*|качан|рахмат|ооба|мени|сени|убакыт\S*|бош|турат|алат|азыр|кийин|тушто\S*|кечинде|чебер\S*|кызмат\S*|баасы|жазды\S*|кечээ|бугун|эртен|мен|мага|сиз|сизде|сиздер\S*|силер\S*|бизге|болобу|болот|болсо|болбойбу|керек|барбы|жокпу|кайсы|кандай|кайда|саат\S*|жатам|жатат|жооп|тушун\S*|келе[мт]|келсем|башка|дагы|эмне|ушул|жума\S*|дуйшомбу|шейшемби|шаршемби|бейшемби|ишемби|жекшемби|чач|тырмак)$/;
/** Words that only a Russian message has; enough to leave Kyrgyz for Russian. */
const RUSSIAN_WORD = /^(?:я|мне|меня|вы|вас|у|на|в|во|к|ко|с|со|и|или|а|не|по|это|хочу|хотел|хотела|можно|нужно|надо|есть|запишите|записаться|запишусь|здравствуйте|привет|добрый|спасибо|когда|сколько|какой|какая|какие|где|другой|другая|другое|завтра|сегодня|понедельник|вторник|среда|среду|четверг|пятница|пятницу|суббота|субботу|воскресенье|утром|вечером|пожалуйста|русский)$/;

/** Kyrgyz words that people here put into Russian too: «Салам, можно завтра?», «Рахмат, буду». */
const SHARED_WORD = /^(?:салам|саламатсызбы|саламатсыздарбы|рахмат|ооба)$/;
/** A wish about the language of the answers: from then on the wish decides, not the language of the messages. */
const ANSWER_LANGUAGE_ASK = /(?:^|[^а-яё])(?:орусча|русск(?:и|ом)|англисче|английск(?:и|ом))(?![а-яё])|\b(?:english|russian)\b/;

/**
 * The last of the client's messages is Kyrgyz beyond doubt: at least two Kyrgyz words, one of them no name («Гүлнара» may answer a
 * Russian question), and more of them than of Russian ones. Everything else is left to the model (answerLanguageLine).
 */
export function surelyKyrgyz(messages: readonly string[]): boolean {
    const said = messages.map((message) => message.toLowerCase());
    if (said.some((message) => ANSWER_LANGUAGE_ASK.test(message))) return false;
    const words = (said[said.length - 1] ?? '').split(/[^а-яёңөү]+/).filter((word) => word && !SHARED_WORD.test(word));
    const known = words.filter((word) => KYRGYZ_WORD.test(word));
    const kyrgyz = words.filter((word) => /[ңөү]/.test(word) || KYRGYZ_WORD.test(word));
    return known.length > 0 && kyrgyz.length > 1 && kyrgyz.length > words.filter((word) => RUSSIAN_WORD.test(word)).length;
}

/**
 * The language of our own texts (greeting, booking card, buttons), from the message itself. The model picks the language
 * of its answer on its own (answerLanguageLine), so a miss here costs a card label, not the conversation.
 * Kyrgyz letters or words = Kyrgyz; «орусча» / «по-русски» = Russian; Latin without Cyrillic = English; other Cyrillic =
 * Russian, except that a Kyrgyz conversation stays Kyrgyz until a clearly Russian word («Адахан» changes nothing). Null
 * when the message has no letters (a code, digits, an emoji): the caller keeps the last language.
 * A name in quotes («» or “”) says nothing about the language: the English link reads «Booking at “Тестовый бизнес 2” #k-…». Mostly
 * Latin words with a Cyrillic name («Book a haircut with Адахан») are English too.
 */
export function detectLocale(text: string, previous: ReportsLocale | null = null): ReportsLocale | null {
    // In a link message the name is everything between the first and the last quote: a name may have quotes of its own.
    const quoted = salonCodeOf(text) ? /«.*»|“.*”/g : /«[^»]*»|“[^”]*”/g;
    const body = textWithoutCode(text).replace(quoted, ' ').toLowerCase();
    const words = body.split(/[^a-zа-яёңөү]+/).filter(Boolean);
    if (words.some((word) => /^(?:орусча|русски)$/.test(word))) return 'ru';
    if (/[ңөү]/.test(body) || words.some((word) => KYRGYZ_WORD.test(word))) return 'ky';
    const cyrillic = /[а-яё]/.test(body);
    const latinWords = words.filter((word) => /^[a-z]+$/.test(word)).length;
    if (latinWords && !cyrillic) return 'en';
    if (!cyrillic) return null;
    if (latinWords * 2 > words.length && !words.some((word) => RUSSIAN_WORD.test(word))) return 'en';
    return previous === 'ky' && !words.some((word) => RUSSIAN_WORD.test(word)) ? 'ky' : 'ru';
}

export function clip(text: string, max: number): string {
    if (text.length <= max) return text;
    // Never half of a surrogate pair (an emoji in a salon name): Meta would refuse the message.
    const cut = text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '');
    const boundary = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
    return `${(boundary > max * 0.6 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

/** A messenger profile name as a booking name: printable, one line, 1-60 characters; null when nothing usable is left. */
export function guestNameOf(profileName: string | null | undefined): string | null {
    const name = (profileName ?? '')
        .normalize('NFC')
        .replace(/[\p{C}\p{So}\p{Sk}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
        .trim();
    return /\p{L}/u.test(name) ? name : null;
}
