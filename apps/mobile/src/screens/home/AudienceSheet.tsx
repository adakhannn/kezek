import { View } from 'react-native';
import { CLIENT_AUDIENCES, type ClientAudience } from '@shared-client/audience';

import { RadioRow } from '../../components/ui/SelectionRow';
import Sheet from '../../components/ui/Sheet';
import { space } from '../../constants/theme';
import { useLanguage } from '../../i18n';

const CHOICES = [...CLIENT_AUDIENCES, 'all'] as const;

/** «Для кого» on the home screen (direction §5.1): the button «Кому: всем» opens Женщинам / Мужчинам / Всем. Nobody is asked first. */
export function AudienceSheet({ visible, audience, onClose, onChoose }: {
    visible: boolean;
    audience: ClientAudience | null;
    onClose: () => void;
    onChoose: (value: ClientAudience | null) => void;
}) {
    const { t } = useLanguage();
    const current = audience ?? 'all';
    return (
        <Sheet visible={visible} onClose={onClose} title={t('audience.prompt.title')} testID="home-audience-sheet">
            <View accessibilityRole="radiogroup" accessibilityLabel={t('audience.switch.label')} style={{ paddingBottom: space.lg }}>
                {CHOICES.map((choice) => (
                    <RadioRow
                        key={choice}
                        label={t(`audience.option.${choice}`)}
                        selected={choice === current}
                        onSelect={() => {
                            onClose();
                            if (choice !== current) onChoose(choice === 'all' ? null : choice);
                        }}
                        testID={`home-audience-${choice}`}
                    />
                ))}
            </View>
        </Sheet>
    );
}
