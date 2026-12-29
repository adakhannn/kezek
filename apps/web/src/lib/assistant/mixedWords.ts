import { clientAssistantRu } from '@/app/_components/i18n/dictionaries/clientAssistant.ru';

const table = (pairs: string) => new Map(pairs.split(' ').map((pair) => [pair.slice(0, -1), pair.slice(-1)]));

/** Latin letters that look like a Cyrillic one, and the others by sound. */
const TWINS = table('aа cс eе oо pр xх yу');
const SOUNDS = table('chч shш aа bб cц dд eе fф gг hх iи jж kк lл mм nн oо pп qк rр sс tт uу vв wв xх yы zз öө üү ıы şш çч ğг ñң');

const MAX_LATIN_LETTERS = 4;
/** Short terms that take Cyrillic endings and are never written in Cyrillic. */
const TERMS = new Set(['wifi', 'fi', 'qr']);

/**
 * A word begun in Latin letters and finished in Cyrillic («basканга»): a slip of the small model of the booking chat, mostly
 * in Kyrgyz (B-110). It is written in Cyrillic: by look when every Latin letter has a twin («cалам»), else by sound. Names
 * and terms stay as they are: a capital («WhatsAppка», «Kelchiге»), a longer Latin part («emailге»), a word in one alphabet.
 */
export function repairMixedWords(text: string): string {
    return text.replace(/\p{L}+/gu, (word) => {
        const latin = word.match(/\p{Script=Latin}+/gu)?.join('') ?? '';
        if (!latin || latin === word || latin.length > MAX_LATIN_LETTERS || latin !== latin.toLowerCase() || TERMS.has(latin)) return word;
        const letters = [...latin].every((letter) => TWINS.has(letter)) ? TWINS : SOUNDS;
        return word.replace(/ch|sh|\p{Script=Latin}/gu, (letter) => letters.get(letter) ?? letter);
    });
}

const count = (text: string, letters: RegExp) => text.match(letters)?.length ?? 0;

/**
 * What an answer of the booking chat goes through before it is sent. The tools name the currency «som»: right in an English answer,
 * but the small model also wrote «700 som» in Kyrgyz (B-112).
 */
export function tidyAnswer(text: string): string {
    const answer = repairMixedWords(text);
    if (count(answer, /\p{Script=Cyrillic}/gu) <= count(answer, /\p{Script=Latin}/gu)) return answer;
    return answer.replace(/(?<!\p{L})som(?!\p{L})/giu, clientAssistantRu['clientChat.draft.som']);
}
