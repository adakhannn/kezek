import { useQuery } from '@tanstack/react-query';
import { Alert } from 'react-native';

import { useLanguage } from '../i18n';
import { fetchCurrentUser } from '../lib/currentUser';
import { logWarn } from '../lib/log';
import { supabase } from '../lib/supabase';
import { openWebAsCurrentUser } from '../lib/webLinks';
import ListRow, { ListGroup } from './ui/ListRow';

/** The administrator's own workplace on the website (docs/ADMINISTRATOR.md); the app has none (admin work is web-only). */
export const ADMINISTRATOR_WEB_PATH = '/administrator';

/**
 * Whether the account is an administrator of a salon branch: a row of branch_admins, which the account may read for
 * itself only (policy branch_admins_select_own). A failed read is «no»: the row is a pointer, never a gate.
 */
export async function fetchIsAdministrator(userId: string): Promise<boolean> {
    const { count, error } = await supabase
        .from('branch_admins')
        .select('branch_id', { count: 'exact', head: true })
        .eq('user_id', userId);
    if (error) {
        logWarn('AdministratorDeskRow', 'Administrator check failed', { message: error.message });
        return false;
    }
    return (count ?? 0) > 0;
}

export function useIsAdministrator(): boolean {
    const userQuery = useQuery({ queryKey: ['user'], queryFn: fetchCurrentUser });
    const userId = userQuery.data?.id ?? null;
    const query = useQuery({
        queryKey: ['is-administrator', userId],
        queryFn: () => fetchIsAdministrator(userId as string),
        enabled: !!userId,
        staleTime: 5 * 60_000,
    });
    return query.data === true;
}

/**
 * An administrator gets the branch's booking pushes in the app but works at the desk on the website (audit U15):
 * where they land, one line says so and opens /administrator signed in. Renders nothing for anyone else.
 */
export function AdministratorDeskRow({ testID = 'administrator-desk-row' }: { testID?: string }) {
    const { t } = useLanguage();
    const isAdministrator = useIsAdministrator();
    if (!isAdministrator) return null;

    const open = async () => {
        try {
            await openWebAsCurrentUser(ADMINISTRATOR_WEB_PATH);
        } catch {
            Alert.alert(t('parity.workspaces.administrator'), t('parity.workspaces.administratorFailed'));
        }
    };

    return (
        <ListGroup>
            <ListRow
                icon="desktop-outline"
                iconTone="neutral"
                title={t('parity.workspaces.administrator')}
                subtitle={t('parity.workspaces.administratorHint')}
                onPress={() => void open()}
                testID={testID}
            />
        </ListGroup>
    );
}
