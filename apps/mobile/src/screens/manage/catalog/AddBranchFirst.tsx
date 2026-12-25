import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import { useLanguage } from '../../../i18n';

/** Services and masters belong to a branch: without one the screen offers the branch instead of a form that cannot be saved. */
export function AddBranchFirst({ onAdd }: { onAdd: () => void }) {
    const { t } = useLanguage();
    return (
        <EmptyState
            icon="storefront-outline"
            title={t('catalog.branches.first.title')}
            message={t('catalog.branches.first.hint')}
            action={<Button title={t('catalog.branches.addBranch')} onPress={onAdd} fullWidth testID="add-branch-first" />}
        />
    );
}
