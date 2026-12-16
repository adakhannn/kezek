/**
 * Request header with the language the person sees. The mobile app sends it with every request; the website sends it
 * where the server must remember or use the page language (a guest booking, a sign-in code), because the kezek_lang cookie
 * does not exist until somebody picks a language: until then the page follows the browser.
 */
export const LOCALE_HEADER = 'x-kezek-locale';
