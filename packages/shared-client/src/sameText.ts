/**
 * Two texts that read the same: case, spaces and punctuation ignored. A branch whose short address is its name
 * shows the text once (audit U19). Shared by the website and the app.
 */
export function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
    const norm = (value: string | null | undefined) => (value ?? '').toLocaleLowerCase('ru').replace(/[\s.,;:«»"'()-]+/g, '');
    return norm(a) !== '' && norm(a) === norm(b);
}
