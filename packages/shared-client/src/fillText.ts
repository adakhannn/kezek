const PLACE = /«\{([a-zA-Z]\w*)\}»|“\{([a-zA-Z]\w*)\}”|\{([a-zA-Z]\w*)\}/g;
const OWN_QUOTES = /[«»“”„"]|&quot;/;

/**
 * The text with its {places} filled from `values`; a place nobody fills stays. A name with quotes of its own gets no second pair:
 * «{business}» and Барбершоп «Ак-Буура» read Барбершоп «Ак-Буура», not «Барбершоп «Ак-Буура»». One pass: a value is never searched for places.
 */
export function fillText(text: string, values: Readonly<Record<string, string | number>>): string {
    return text.replace(PLACE, (whole: string, ru: string | undefined, en: string | undefined, bare: string | undefined) => {
        const name = ru ?? en ?? bare ?? '';
        if (!Object.prototype.hasOwnProperty.call(values, name)) return whole;
        const value = String(values[name]);
        return bare !== undefined || OWN_QUOTES.test(value) ? value : `${whole[0]}${value}${whole[whole.length - 1]}`;
    });
}
