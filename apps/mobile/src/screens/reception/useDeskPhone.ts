import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { watchPhone, type PhonePress, type PhoneRefusal, type PhoneView, type PhoneWatch } from '@shared-client/receptionPhone';

import { closeDesk, openDesk, readDeskPhone } from './deskPhoneApi';

/**
 * The phone of whoever stands at the tablet, the website's usePhone: what the tablet and the server say about this person, and the two presses. It asks only while
 * the screen is in front and the app is open.
 */
export function useDeskPhone(code: string) {
    const navigation = useNavigation();
    const [view, setView] = useState<PhoneView>({ state: null, offline: false, pressed: false, missed: false });
    const watch = useRef<PhoneWatch | null>(null);

    useEffect(() => {
        const visible = () => AppState.currentState !== 'background' && navigation.isFocused();
        const watching = watchPhone({ first: null, ask: () => readDeskPhone(code), visible, onChange: setView });
        watch.current = watching;
        // A screen that has just been opened asks by itself; coming back to it asks again, and so does coming out from under the sign-in.
        let away = !visible();
        const leave = () => { away = true; watching.hidden(); };
        const comeBack = () => {
            if (!visible()) { leave(); return; }
            if (away) watching.seen();
            away = false;
        };
        const offFocus = navigation.addListener('focus', comeBack);
        const offBlur = navigation.addListener('blur', leave);
        const app = AppState.addEventListener('change', comeBack);
        return () => {
            watching.stop();
            watch.current = null;
            offFocus();
            offBlur();
            app.remove();
        };
    }, [code, navigation]);

    /** Opens the tablet; null: it is opening. */
    const press = useCallback(async (body: PhonePress): Promise<PhoneRefusal | null> => {
        const refusal = await openDesk(code, body);
        // What has changed meanwhile, or a press whose answer was lost, is seen on the screen itself.
        if (refusal) watch.current?.look();
        else watch.current?.pressed(body.as);
        return refusal;
    }, [code]);

    const close = useCallback(async (): Promise<PhoneRefusal | null> => {
        const refusal = await closeDesk();
        if (refusal) watch.current?.look();
        else watch.current?.closed();
        return refusal;
    }, []);

    const touched = useCallback(() => watch.current?.touched(), []);

    return { ...view, press, close, touched };
}
