import ListRow, { ListGroup } from './ui/ListRow';
import { useSignOut } from '../hooks/useSignOut';
import { useLanguage } from '../i18n';

/**
 * «Выйти из аккаунта»: the last row of «Мои записи», Profile, «Мой бизнес» and «Кабинет сотрудника», in
 * a group of its own, so every role finds it in the same place and nobody presses it with a neighbour.
 */
export function SignOutRow({ disabled = false }: { disabled?: boolean }) {
    const { t } = useLanguage();
    const { isSigningOut, signOut } = useSignOut();
    return (
        <ListGroup inset testID="sign-out">
            <ListRow
                icon="log-out-outline"
                title={isSigningOut ? t('cabinet.ui.signingOut') : t('cabinet.footer.signOut')}
                onPress={() => void signOut()}
                disabled={disabled || isSigningOut}
                destructive
                chevron={false}
            />
        </ListGroup>
    );
}
