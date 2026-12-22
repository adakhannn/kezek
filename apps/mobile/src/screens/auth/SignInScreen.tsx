import { useCallback } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { BusinessEntryRows } from '../../components/BusinessEntryRows';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import Button from '../../components/ui/Button';
import Section from '../../components/ui/Section';
import { colors } from '../../constants/colors';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { loadAppleAuthentication } from '../../lib/appleAuth';
import { webPageUrl } from '../../lib/webLinks';
import { getMobileApiUrl } from '../../navigation/useRootNavigationSession';
import AuthHeroBadge from './components/AuthHeroBadge';
import { useAuthAppStateRecovery } from './hooks/useAuthAppStateRecovery';
import { type AuthUiState, isBusyAuthState } from './hooks/authUiState';
import { useAppleSignInFlow } from './hooks/useAppleSignInFlow';
import { useGoogleSignInFlow } from './hooks/useGoogleSignInFlow';
import { useTelegramSignInFlow } from './hooks/useTelegramSignInFlow';
import { useWhatsAppSignInFlow } from './hooks/useWhatsAppSignInFlow';
import { useYandexSignInFlow } from './hooks/useYandexSignInFlow';
import { authSignInStyles as styles } from './styles/authSignInStyles';

/** The letter of the Yandex logo: a brand mark, the same in every language. */
const YANDEX_MARK = '\u042F';

const TELEGRAM_STATUS_LABEL: Record<AuthUiState, MobileI18nKey | null> = {
  idle: null,
  loading: 'auth.telegram.status.loading',
  pending: 'auth.telegram.status.pending',
  success: 'auth.telegram.status.success',
  error: 'auth.telegram.status.error',
  cancel: 'auth.telegram.status.cancel',
  expired: 'auth.telegram.status.expired',
};

const GOOGLE_STATUS_LABEL: Record<AuthUiState, MobileI18nKey | null> = {
  idle: null,
  loading: 'auth.google.status.loading',
  pending: 'auth.google.status.pending',
  success: 'auth.google.status.success',
  error: 'auth.google.status.error',
  cancel: 'auth.google.status.cancel',
  expired: 'auth.google.status.expired',
};

const APPLE_STATUS_LABEL: Record<AuthUiState, MobileI18nKey | null> = {
  idle: null,
  loading: 'auth.apple.status.loading',
  pending: null,
  success: null,
  error: 'auth.apple.status.error',
  cancel: null,
  expired: null,
};

/** Apple's own button (App Store guideline 4.8 and the HIG); rendered only where the module exists. */
function AppleSignInButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const { t } = useLanguage();
  const AppleAuthentication = loadAppleAuthentication();
  if (!AppleAuthentication) return null;
  return (
    <View
      pointerEvents={disabled ? 'none' : 'auto'}
      style={disabled ? styles.appleButtonDisabled : undefined}
      testID="apple-sign-in"
    >
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
        cornerRadius={colors.layout.radiusMd}
        style={styles.appleButton}
        onPress={onPress}
        accessibilityLabel={t('auth.signIn.apple')}
        accessibilityHint={t('auth.signIn.appleHint')}
        accessibilityState={{ disabled }}
      />
    </View>
  );
}

export default function SignInScreen() {
  const { showToast } = useToast();
  const { t } = useLanguage();
  const apiUrl = getMobileApiUrl();

  const { googleLoading, googleState, handleGoogleSignIn, recoverGoogleOnAppActive } =
    useGoogleSignInFlow({
      apiUrl,
      showToast,
    });

  const {
    telegramLoading,
    telegramState,
    telegramNonce,
    startTelegramMobileLogin,
    openTelegramAgain,
    cancelTelegramLogin,
    recoverTelegramOnAppActive,
    telegramDeeplinkEnabled,
  } = useTelegramSignInFlow({
    apiUrl,
    showToast,
  });

  const { whatsAppMobileAuthEnabled, openWhatsAppSignIn } = useWhatsAppSignInFlow();
  const { yandexState, handleYandexSignIn } = useYandexSignInFlow({ apiUrl, showToast });
  const { appleAvailable, appleState, handleAppleSignIn } = useAppleSignInFlow({ showToast });

  useAuthAppStateRecovery({
    onAppActive: useCallback(async () => {
      await recoverGoogleOnAppActive();
      await recoverTelegramOnAppActive();
    }, [recoverGoogleOnAppActive, recoverTelegramOnAppActive]),
  });

  const anyBusyAuth =
    isBusyAuthState(googleState) || isBusyAuthState(telegramState) || isBusyAuthState(yandexState) || isBusyAuthState(appleState);
  const appleStatusKey = APPLE_STATUS_LABEL[appleState];
  const appleStatusLabel = appleStatusKey ? t(appleStatusKey) : null;
  const googleStatusKey = GOOGLE_STATUS_LABEL[googleState];
  const telegramStatusKey = TELEGRAM_STATUS_LABEL[telegramState];
  const googleStatusLabel = googleStatusKey ? t(googleStatusKey) : null;
  const telegramStatusLabel = telegramStatusKey ? t(telegramStatusKey) : null;
  const hasTelegramStateCard = telegramState !== 'idle' && (Boolean(telegramStatusLabel) || Boolean(telegramNonce));

  // Errors: one danger banner above the methods; the buttons stay enabled (§4.8).
  const errorLabel =
    googleState === 'error'
      ? googleStatusLabel
      : appleState === 'error'
        ? appleStatusLabel
        : telegramState === 'error' || telegramState === 'expired'
          ? telegramStatusLabel
          : yandexState === 'error'
            ? t('auth.yandex.error.failed')
            : null;
  const telegramPending = Boolean(telegramNonce) && (telegramState === 'pending' || telegramState === 'loading');

  const openLegal = (path: '/terms' | '/privacy') => {
    Linking.openURL(webPageUrl(path)).catch(() => showToast(t('auth.signIn.legalOpenError'), 'error'));
  };

  return (
    <View style={styles.page}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.scrollContent} testID="sign-in-page">
        {/* The language can be chosen before signing in. */}
        <LanguageSwitcher style={styles.languageSwitcher} />
        <View style={styles.header}>
          <AuthHeroBadge />
          <Text style={styles.title} accessibilityRole="header">{t('auth.signIn.title')}</Text>
          <Text style={styles.lead}>{t('auth.signIn.lead')}</Text>
        </View>

        {googleStatusLabel && googleState !== 'error' ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.screenReaderStatus}>
            {googleStatusLabel}
          </Text>
        ) : null}
        {appleStatusLabel && appleState !== 'error' ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.screenReaderStatus}>
            {appleStatusLabel}
          </Text>
        ) : null}

        {yandexState === 'loading' ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.screenReaderStatus}>
            {t('auth.yandex.status.loading')}
          </Text>
        ) : null}

        {errorLabel ? (
          <View style={styles.errorBanner} testID="sign-in-error">
            <Ionicons name="alert-circle-outline" size={20} color={colors.tone.danger.fg} />
            <Text accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorText}>
              {errorLabel}
            </Text>
          </View>
        ) : null}

        <View style={styles.methodsButtons}>
          {/* iOS only: first, so it is at least as prominent as Google (guideline 4.8). */}
          {appleAvailable && (
            <AppleSignInButton
              disabled={anyBusyAuth}
              onPress={() => void handleAppleSignIn()}
            />
          )}

          <Button
            title={t('auth.signIn.google')}
            onPress={() => void handleGoogleSignIn()}
            loading={googleLoading}
            disabled={anyBusyAuth}
            variant="outline"
            style={styles.methodButton}
            leadingIcon={<Ionicons name="logo-google" size={20} color={colors.text.primary} />}
            accessibilityHint={t('auth.signIn.googleHint')}
            fullWidth
            testID="sign-in-google"
          />

          <Button
            title={t('auth.signIn.telegram')}
            onPress={() => void startTelegramMobileLogin()}
            loading={telegramLoading || telegramPending}
            disabled={anyBusyAuth || !telegramDeeplinkEnabled}
            variant="outline"
            style={styles.methodButton}
            leadingIcon={<Ionicons name="paper-plane" size={20} color={colors.auth.telegramButtonBorder} />}
            accessibilityHint={t('auth.signIn.telegramHint')}
            fullWidth
            testID="sign-in-telegram"
          />

          {hasTelegramStateCard && telegramState !== 'error' && telegramState !== 'expired' ? (
            <View style={styles.telegramPending} testID="sign-in-telegram-pending">
              {telegramStatusLabel ? (
                <Text accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.telegramStatusText}>
                  {telegramStatusLabel}
                </Text>
              ) : null}
              {telegramNonce ? (
                <View style={styles.telegramFlowActions}>
                  <Button
                    title={t('auth.signIn.telegramCancel')}
                    onPress={cancelTelegramLogin}
                    variant="ghost"
                    size="sm"
                    accessibilityHint={t('auth.signIn.telegramCancelHint')}
                  />
                  <Button
                    title={t('auth.signIn.telegramAgain')}
                    onPress={() => void openTelegramAgain()}
                    variant="ghost"
                    size="sm"
                    accessibilityHint={t('auth.signIn.telegramAgainHint')}
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          <Button
            title={t('auth.signIn.yandex')}
            onPress={() => void handleYandexSignIn()}
            loading={yandexState === 'loading'}
            disabled={anyBusyAuth}
            variant="outline"
            style={styles.methodButton}
            leadingIcon={<Text style={styles.yandexMark} accessibilityElementsHidden importantForAccessibility="no">{YANDEX_MARK}</Text>}
            accessibilityHint={t('auth.signIn.yandexHint')}
            fullWidth
            testID="sign-in-yandex"
          />

          {whatsAppMobileAuthEnabled && (
            <Button
              title={t('auth.signIn.whatsapp')}
              onPress={openWhatsAppSignIn}
              disabled={anyBusyAuth}
              variant="outline"
              style={styles.methodButton}
              leadingIcon={<Ionicons name="logo-whatsapp" size={20} color={colors.auth.whatsAppButtonBorder} />}
              accessibilityHint={t('auth.signIn.whatsappHint')}
              fullWidth
              testID="sign-in-whatsapp"
            />
          )}
        </View>

        <View style={styles.legal}>
          <Text style={styles.legalText}>{t('auth.signIn.legal')}</Text>
          <View style={styles.legalLinks}>
            <Button title={t('auth.signIn.terms')} onPress={() => openLegal('/terms')} variant="ghost" size="sm" testID="sign-in-terms" />
            <Button title={t('auth.signIn.privacy')} onPress={() => openLegal('/privacy')} variant="ghost" size="sm" testID="sign-in-privacy" />
          </View>
        </View>

        <Section title={t('cabinet.forBusiness.title')}>
          <BusinessEntryRows testID="sign-in-for-business" />
        </Section>
      </ScrollView>
    </View>
  );
}
