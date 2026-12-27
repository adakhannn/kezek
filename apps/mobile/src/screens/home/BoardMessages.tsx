import { Text, View } from 'react-native';
import { categoryName } from '@shared-client/categoryNames';
import type { HomeKind } from '@shared-client/homePlates';

import Button from '../../components/ui/Button';
import { useLanguage } from '../../i18n';

import { PhrasePlate, type OpenFoundPlace } from './PhrasePlate';
import type { HomeFilters } from './homeApi';
import { messageStyles } from './homeScreenStyles';

/** The list was not read: that is not an empty list. */
export function FailedPlate({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
    const { t } = useLanguage();
    return (
        <View style={messageStyles.message} accessibilityLiveRegion="polite" testID="home-failed">
            <Text style={messageStyles.title} accessibilityRole="header">{t('home.failed.title')}</Text>
            <Text style={messageStyles.text}>{t('home.failed.text')}</Text>
            <View style={messageStyles.actions}>
                <Button title={t('discovery.business.retry')} onPress={onRetry} variant="outline" loading={busy} testID="home-retry" />
            </View>
        </View>
    );
}

type NobodyPlateProps = {
    /** The filters nobody fits. */
    filters: HomeFilters;
    kinds: readonly HomeKind[];
    /** Everything: without the words and the filters. */
    onShowAll: () => void;
    /** The same words without the filters. */
    onEverywhere: () => void;
    onOpenPlace: OpenFoundPlace;
};

/** Nobody fits. A phrase the catalogue cannot answer («стрижка завтра вечером») is offered to the booking chat first. */
export function NobodyPlate({ onOpenPlace, ...props }: NobodyPlateProps) {
    const { q } = props.filters;
    const message = <NobodyMessage {...props} />;
    // A new phrase is a new question to the chat.
    return q.includes(' ')
        ? <PhrasePlate key={q} q={q} onShowAll={props.onShowAll} onOpenPlace={onOpenPlace} otherwise={message} />
        : message;
}

function NobodyMessage({ filters: { q, kind, audience }, kinds, onShowAll, onEverywhere }: Omit<NobodyPlateProps, 'onOpenPlace'>) {
    const { t } = useLanguage();
    const filters = [
        kind ? categoryName(kind, kinds.find(({ slug }) => slug === kind)?.name ?? kind, t.locale) : null,
        audience ? t(`audience.option.${audience}`).toLowerCase() : null,
    ].filter(Boolean);
    // «Для мужчин здесь пока ничего нет» has named the side already.
    const onlySide = !q && audience !== null && filters.length === 1;
    const text = filters.length > 0 && !onlySide
        ? t('home.none.narrow', { filters: filters.join(', ') })
        : q ? t('home.none.queryHint') : null;
    return (
        <View style={messageStyles.message} accessibilityLiveRegion="polite" testID="home-nobody">
            <Text style={messageStyles.title} accessibilityRole="header">
                {q ? t('home.none.query', { q }) : t(onlySide ? `audience.empty.${audience}` : 'home.none.title')}
            </Text>
            {text ? <Text style={messageStyles.text}>{text}</Text> : null}
            {q || filters.length > 0 ? (
                <View style={messageStyles.actions}>
                    {q && filters.length > 0 ? <Button title={t('home.none.everywhere')} onPress={onEverywhere} testID="home-everywhere" /> : null}
                    <Button title={t('home.none.showAll')} onPress={onShowAll} variant="outline" testID="home-show-all" />
                </View>
            ) : null}
        </View>
    );
}
