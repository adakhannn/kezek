import { Alert } from 'react-native';

import { useLanguage } from '../i18n';
import { openWebAsCurrentUser } from '../lib/webLinks';

/**
 * «Как рассказать клиентам» is a page of the website: there the poster is a ready PDF and a text is copied with one tap. The app opens it
 * signed in: for the business (with a branch or a master already chosen), or for the master themself.
 */
export function useOpenShare() {
    const { t } = useLanguage();
    const open = async (path: string) => {
        try {
            await openWebAsCurrentUser(path);
        } catch {
            Alert.alert(t('share.openFailed.title'), t('share.openFailed.text'));
        }
    };
    return {
        ofBusiness: (chosenId?: string) => open(chosenId ? `/dashboard/share?for=${encodeURIComponent(chosenId)}` : '/dashboard/share'),
        ofMaster: () => open('/staff/share'),
    };
}
