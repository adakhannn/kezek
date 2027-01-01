import { useLayoutEffect, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { type RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { HELP_APP_ROLES, HELP_ROLES, helpGuide, helpSlides, type HelpAppRole, type HelpPart, type HelpRole, helpTexts, type HelpTopicView, type HelpView } from '@shared-client/help';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import Button from '../../components/ui/Button';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { SUPPORT_WHATSAPP } from '../../constants/support';
import { radii, space, typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { whatsAppUrl } from '../../lib/contactLinks';
import { webFileUrl, webPageUrl } from '../../lib/webLinks';
import { createNavigationHeaderTitle } from '../../navigation/mainNavigatorConfig';
import type { RootStackParamList } from '../../navigation/types';
import { HelpChapter, HelpFront, HelpGives, HelpPlan } from './HelpParts';

const ICONS: Record<HelpRole, keyof typeof Ionicons.glyphMap> = {
    client: 'calendar-outline', master: 'person-outline', administrator: 'clipboard-outline', owner: 'storefront-outline', reception: 'tablet-portrait-outline',
};
const inApp = (role: HelpRole): role is HelpAppRole => (HELP_APP_ROLES as readonly string[]).includes(role);
const plain = (parts: HelpPart[]) => parts.map(({ text }) => text).join('');

/**
 * «Помощь»: the guides of the site (/help, docs/HELP.md) with the names of the app's own buttons. The administrator's
 * cabinet and the tablet are on the site only, and so are their guides.
 */
export default function HelpScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'Help'>>();
    return params?.role ? <Guide key={params.role} role={params.role} topic={params.topic} /> : <Index />;
}

function useGuides() {
    const { t, locale } = useLanguage();
    return (role: HelpRole): HelpView => helpGuide(role, locale, inApp(role) ? 'app' : 'site', (key) => t(key as MobileI18nKey));
}

function Index() {
    const { t } = useLanguage();
    return (
        <Screen testID="help-screen">
            <HelpFront title={t('help.title')} lead={t('help.lead')} />
            <GuideRows roles={HELP_ROLES} />
            <Ask />
        </Screen>
    );
}

function GuideRows({ roles }: { roles: readonly HelpRole[] }) {
    const { t } = useLanguage();
    const guideOf = useGuides();
    const open = useOpenGuide();
    return (
        <ListGroup inset>
            {roles.map((role) => {
                const { title, lead } = guideOf(role);
                return (
                    <ListRow
                        key={role}
                        icon={ICONS[role]}
                        iconTone="neutral"
                        title={title}
                        subtitle={plain(lead)}
                        subtitleNumberOfLines={5}
                        accessibilityHint={inApp(role) ? undefined : t('help.openSite')}
                        chevron={inApp(role)}
                        trailing={inApp(role) ? undefined : <Ionicons name="open-outline" size={18} color={colors.text.tertiary} />}
                        onPress={() => open(role)}
                        testID={`help-${role}`}
                    />
                );
            })}
        </ListGroup>
    );
}

function useOpenGuide() {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (role: HelpRole) => {
        if (inApp(role)) navigation.push('Help', { role });
        else Linking.openURL(webPageUrl(`/help/${role}`)).catch(() => showToast(t('help.openError', { address: `kelchi.kg/help/${role}` }), 'error'));
    };
}

/** The same guide as slides, to show to the team or to send on. */
function Slides({ role }: { role: HelpAppRole }) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const file = helpSlides(role, locale);
    if (!file) return null;
    return (
        <ListGroup inset>
            <ListRow
                icon="document-outline"
                iconTone="neutral"
                title={t('help.slides')}
                subtitle={t('help.slidesHint')}
                accessibilityHint={t('help.openSite')}
                chevron={false}
                trailing={<Ionicons name="open-outline" size={18} color={colors.text.tertiary} />}
                onPress={() => { Linking.openURL(webFileUrl(file)).catch(() => showToast(t('help.openError', { address: `kelchi.kg${file}` }), 'error')); }}
                testID="help-slides"
            />
        </ListGroup>
    );
}

/** Whom to ask when the guide did not help. */
function Ask() {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const url = whatsAppUrl(SUPPORT_WHATSAPP);
    return (
        <Section title={t('help.ask.title')} caption={t('help.ask.text')}>
            <ListGroup inset>
                <ListRow
                    icon="logo-whatsapp"
                    iconTone="neutral"
                    title={t('support.whatsapp')}
                    subtitle={SUPPORT_WHATSAPP}
                    onPress={() => { if (url) Linking.openURL(url).catch(() => showToast(t('support.openError', { contact: SUPPORT_WHATSAPP }), 'error')); }}
                    accessibilityHint={t('support.whatsappHint')}
                    testID="help-whatsapp"
                />
            </ListGroup>
        </Section>
    );
}

function Guide({ role, topic }: { role: HelpAppRole; topic?: string }) {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const guide = useGuides()(role);
    const [opened, setOpened] = useState<string | null>(topic ?? null);
    useLayoutEffect(() => {
        navigation.setOptions({ title: guide.title, headerTitle: createNavigationHeaderTitle(guide.title) });
    }, [navigation, guide.title]);
    return (
        <Screen testID="help-guide">
            <HelpFront title={guide.title} lead={plain(guide.lead)} />
            <HelpGives points={guide.gives} />
            {guide.chapters.map((chapter) => (
                <View key={chapter.id} style={styles.chapter}>
                    <HelpChapter title={chapter.title} />
                    <ListGroup>
                        {chapter.topics.map((item) => (
                            <Topic key={item.id} topic={item} open={opened === item.id} onToggle={() => setOpened(opened === item.id ? null : item.id)} />
                        ))}
                    </ListGroup>
                </View>
            ))}
            {guide.plan ? <HelpPlan points={guide.plan} /> : null}
            <Slides role={role} />
            <Ask />
            <Section title={t('help.others')}>
                <GuideRows roles={HELP_ROLES.filter((other) => other !== role)} />
            </Section>
        </Screen>
    );
}

/** A question of the guide; its steps unfold under it, one topic at a time. */
function Topic({ topic, open, onToggle }: { topic: HelpTopicView; open: boolean; onToggle: () => void }) {
    const { t, locale } = useLanguage();
    const openGuide = useOpenGuide();
    return (
        <View testID={`help-topic-${topic.id}`}>
            <Pressable
                onPress={onToggle}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={topic.title}
                style={({ pressed }) => [styles.head, pressed ? styles.pressed : null]}
            >
                <Text style={styles.title}>{topic.title}</Text>
                <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
            </Pressable>
            {open ? (
                <View style={styles.body}>
                    {topic.steps.map((parts, index) => (
                        <View key={index} style={styles.step} accessible accessibilityLabel={`${index + 1}. ${plain(parts)}`}>
                            <View style={styles.number}><Text style={styles.numberText}>{index + 1}</Text></View>
                            <Line parts={parts} style={styles.text} />
                        </View>
                    ))}
                    {topic.note ? <View style={styles.note}><Ionicons name="bulb-outline" size={18} color={colors.home.sign} /><Line parts={topic.note} style={styles.noteText} /></View> : null}
                    {topic.more ? (
                        <Button title={t('help.more', { guide: helpTexts(locale)[topic.more].title })} variant="outline" fullWidth onPress={() => openGuide(topic.more!)} />
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

/** A line of a guide: the words of a button stand out, in the quotes of the language. */
function Line({ parts, style }: { parts: HelpPart[]; style: (typeof styles)['text' | 'noteText'] }) {
    const { locale } = useLanguage();
    const [open, close] = locale === 'en' ? ['“', '”'] : ['«', '»'];
    return (
        <Text style={style}>
            {parts.map(({ text, label }, index) => (label ? <Text key={index} style={styles.label}>{`${open}${text}${close}`}</Text> : text))}
        </Text>
    );
}

const styles = StyleSheet.create({
    chapter: { gap: space.md },
    head: { minHeight: MIN_TOUCH_TARGET + space.sm, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
    pressed: { opacity: colors.interactive.pressedOpacity },
    title: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    body: { gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.lg },
    step: { flexDirection: 'row', gap: space.md },
    number: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.home.front },
    numberText: { ...typeScale.bodyStrong, color: colors.home.onFront },
    text: { ...typeScale.body, color: colors.text.primary, flex: 1, paddingTop: 4 },
    label: { fontWeight: '600', color: colors.home.sign },
    note: { flexDirection: 'row', gap: space.sm, borderRadius: radii.md, backgroundColor: colors.surface.elevated, paddingHorizontal: space.md, paddingVertical: space.sm },
    noteText: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary, flex: 1 },
});
