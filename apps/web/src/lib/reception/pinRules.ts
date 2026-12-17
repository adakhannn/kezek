export const PIN_PATTERN = /^\d{4}$/;

/** The PINs people try first: one digit, pairs, a run up or down, the middle column of a keypad, a year of birth. */
export function isWeakPin(pin: string): boolean {
    const digits = [...pin].map(Number);
    const step = digits[1] - digits[0];
    const run = Math.abs(step) <= 1 && digits.every((digit, index) => index === 0 || digit - digits[index - 1] === step);
    return run || (pin[0] === pin[2] && pin[1] === pin[3]) || (pin[0] === pin[1] && pin[2] === pin[3])
        || pin === '2580' || pin === '0852' || /^(19[4-9]|20[0-3])\d$/.test(pin);
}
