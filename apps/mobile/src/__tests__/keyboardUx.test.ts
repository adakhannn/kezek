import fs from 'node:fs';
import path from 'node:path';

const mobileRoot = path.resolve(__dirname, '../..');

function read(relativePath: string) {
    return fs.readFileSync(path.join(mobileRoot, relativePath), 'utf8');
}

function screens(dir = path.join(mobileRoot, 'src')): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === '__tests__' ? [] : screens(full);
        return entry.name.endsWith('.tsx') ? [full] : [];
    });
}

describe('keyboard and input UX contracts', () => {
    // KeyboardAvoidingView does nothing on Android here, and the window is drawn edge to edge: the keyboard covered the
    // booking chat's field and button (device check of 22 December 2026).
    test('only KeyboardArea makes room for the keyboard, and every sheet stands on it', () => {
        const direct = screens().filter((file) => fs.readFileSync(file, 'utf8').includes('<KeyboardAvoidingView')).map((file) => path.basename(file));
        expect(direct).toEqual(['KeyboardArea.tsx']);
        expect(read('src/components/ui/Sheet.tsx')).toContain('<KeyboardArea');
    });

    // A list without it takes the first tap to close the keyboard, also from a sheet opened above the page.
    test('every scrolling area lets a tap through while the keyboard is open', () => {
        const swallowing = screens().filter((file) => {
            const source = fs.readFileSync(file, 'utf8');
            const lists = source.match(/(?<!\w)<(?:Animated\.)?(?:ScrollView|FlatList|SectionList|FlashList)(?=[\s>])/g)?.length ?? 0;
            return lists > (source.match(/keyboardShouldPersistTaps=/g)?.length ?? 0);
        }).map((file) => path.basename(file));
        expect(swallowing).toEqual([]);
    });

    test('Android uses resize mode so the keyboard does not cover screen content', () => {
        const appConfig = JSON.parse(read('app.json')) as {
            expo?: { android?: { softwareKeyboardLayoutMode?: string } };
        };

        expect(appConfig.expo?.android?.softwareKeyboardLayoutMode).toBe('resize');
    });

    test.each([
        'src/screens/auth/VerifyScreen.tsx',
        'src/screens/auth/WhatsAppScreen.tsx',
        'src/screens/shiftQuick/ShiftQuickSections.tsx',
    ])('%s keeps forms reachable while the keyboard is open', (relativePath) => {
        const source = read(relativePath);

        expect(source).toContain('<KeyboardArea');
        expect(source).toContain('keyboardShouldPersistTaps="handled"');
        expect(source).toContain('keyboardDismissMode="on-drag"');
        expect(source).toContain('automaticallyAdjustKeyboardInsets');
    });

    test.each([
        'src/screens/profile/ProfileScreenSections.tsx',
        'src/screens/manage/catalog/ServiceEditScreen.tsx',
    ])('%s is a keyboard-aware Screen', (relativePath) => {
        expect(read(relativePath)).toMatch(/<Screen[^>]*\bkeyboard\b/);
        // The shared page gives every <Screen keyboard> form the same behavior.
        const page = read('src/components/ui/Screen.tsx');
        expect(page).toContain('<KeyboardArea');
        expect(page).toContain('keyboardShouldPersistTaps="handled"');
        expect(page).toContain("keyboardDismissMode={keyboard ? 'on-drag' : undefined}");
        expect(page).toContain('automaticallyAdjustKeyboardInsets={keyboard}');
    });

    test('multi-field forms define next/done focus progression', () => {
        const profile = read('src/screens/profile/ProfileScreenSections.tsx');
        const shift = read('src/screens/shiftQuick/ShiftQuickSections.tsx');

        expect(profile).toContain('returnKeyType="next"');
        expect(profile).toContain('phoneInputRef.current?.focus()');
        expect(profile).toContain('returnKeyType="done"');
        expect(shift).toContain('serviceInputRef.current?.focus()');
        expect(shift).toContain('amountInputRef.current?.focus()');
        expect(shift).toContain('consumablesInputRef.current?.focus()');
    });

    test('search and OTP fields expose keyboard submit behavior', () => {
        const search = read('src/screens/home/HomeSearchField.tsx');
        const verify = read('src/screens/auth/VerifyScreen.tsx');
        const whatsapp = read('src/screens/auth/WhatsAppScreen.tsx');

        expect(search).toContain('returnKeyType="search"');
        expect(search).toContain('onSubmitEditing={submit}');
        expect(verify).toContain('onSubmitEditing');
        expect(whatsapp).toContain('onSubmitEditing');
    });
});
