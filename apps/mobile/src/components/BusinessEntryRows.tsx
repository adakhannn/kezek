import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { StyleProp, ViewStyle } from 'react-native';

import { useLanguage } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import ListRow, { ListGroup } from './ui/ListRow';

/**
 * «Подключить бизнес» and «Стать сотрудником»: the same two quiet rows wherever somebody may look for
 * them (Home, «Мои записи», Profile, the sign-in), as the website's BusinessEntryLinks.
 */
export function BusinessEntryRows({ testID, style }: { testID?: string; style?: StyleProp<ViewStyle> }) {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <ListGroup inset testID={testID} style={style}>
            <ListRow
                icon="storefront-outline"
                iconTone="neutral"
                title={t('parity.workspaces.connectBusiness')}
                subtitle={t('parity.workspaces.connectHint')}
                onPress={() => navigation.navigate('BusinessApply')}
            />
            <ListRow
                icon="person-add-outline"
                iconTone="neutral"
                title={t('parity.workspaces.joinBusiness')}
                subtitle={t('parity.workspaces.joinHint')}
                onPress={() => navigation.navigate('RoleApplication', { mode: 'staff' })}
            />
        </ListGroup>
    );
}
