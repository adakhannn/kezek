import { Linking } from 'react-native';

import { HelpRow } from '../../components/HelpRow';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from '../../constants/support';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { whatsAppUrl } from '../../lib/contactLinks';

/**
 * «Поддержка» in the profile, for every role: the guides («Помощь»), then the support e-mail and WhatsApp the website publishes on its legal pages
 * (R25-24, owner's follow-up «show the contact in the app profile»). A tap opens the mail app or WhatsApp; when the
 * phone has neither, a toast names the address to write to.
 */
export function SupportContactSection() {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const open = (url: string | null, contact: string) => {
        if (!url) return;
        Linking.openURL(url).catch(() => showToast(t('support.openError', { contact }), 'error'));
    };
    return (
        <Section title={t('support.title')} caption={t('support.caption')} testID="profile-support">
            <ListGroup inset>
                <HelpRow />
                <ListRow
                    icon="mail-outline"
                    iconTone="neutral"
                    title={t('support.email')}
                    subtitle={SUPPORT_EMAIL}
                    onPress={() => open(`mailto:${SUPPORT_EMAIL}`, SUPPORT_EMAIL)}
                    accessibilityHint={t('support.emailHint')}
                    testID="profile-support-email"
                />
                <ListRow
                    icon="logo-whatsapp"
                    iconTone="neutral"
                    title={t('support.whatsapp')}
                    subtitle={SUPPORT_WHATSAPP}
                    onPress={() => open(whatsAppUrl(SUPPORT_WHATSAPP), SUPPORT_WHATSAPP)}
                    accessibilityHint={t('support.whatsappHint')}
                    testID="profile-support-whatsapp"
                />
            </ListGroup>
        </Section>
    );
}
