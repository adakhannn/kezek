import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { HelpAppRole } from '@shared-client/help';

import { useLanguage } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import ListRow from './ui/ListRow';

/** «Помощь»: the same row in the profile, «Работа» and «Бизнес»; with a role it opens the guide of that role at once. */
export function HelpRow({ role }: { role?: HelpAppRole }) {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <ListRow
            icon="help-circle-outline"
            iconTone="neutral"
            title={t('help.title')}
            subtitle={t('help.hint')}
            onPress={() => navigation.navigate('Help', role ? { role } : undefined)}
            testID="help-row"
        />
    );
}
