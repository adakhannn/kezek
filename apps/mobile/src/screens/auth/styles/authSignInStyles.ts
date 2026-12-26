import { StyleSheet } from 'react-native';

import { colors } from '../../../constants/colors';
import { layout, radii, space, typeScale } from '../../../constants/theme';

/*
 * Sign-in (client design §4.8, direction C §5.11): the canvas, no gradient and no card on a phone;
 * the wordmark, «Вход в Kelchi», one ink2 lead line, full-width 52-high outline methods, the danger
 * banner (radius 12), the legal caption in ink3 with ink links.
 */
export const authSignInStyles = StyleSheet.create({
  screenReaderStatus: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
  page: {
    flex: 1,
    backgroundColor: colors.surface.canvas,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: layout.gutter,
    paddingTop: space.md,
    paddingBottom: space.xxxl,
  },
  languageSwitcher: {
    alignSelf: 'flex-end',
  },
  header: {
    alignItems: 'center',
    marginTop: space.xl,
    marginBottom: space.xxl,
    gap: space.sm,
  },
  title: {
    ...typeScale.title,
    color: colors.text.primary,
    textAlign: 'center',
    marginTop: space.md,
  },
  lead: {
    ...typeScale.body,
    color: colors.text.secondary,
    textAlign: 'center',
    maxWidth: 340,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.md,
    marginBottom: space.lg,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.tone.danger.border,
    backgroundColor: colors.tone.danger.bg,
  },
  errorText: {
    ...typeScale.callout,
    fontWeight: '400',
    color: colors.text.primary,
    flex: 1,
  },
  methodsButtons: {
    gap: space.md,
  },
  methodButton: {
    minHeight: 52,
  },

  // Ionicons has no Yandex logo: the letter of the brand, as wide as the other marks.
  yandexMark: {
    width: 20,
    fontSize: 19,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.auth.yandexMark,
  },

  // Apple draws its own colours and title; only the size is ours (the method button height).
  appleButton: {
    width: '100%',
    height: 52,
  },
  appleButtonDisabled: {
    opacity: colors.interactive.disabledOpacity,
  },

  telegramPending: {
    alignItems: 'center',
    gap: space.xs,
  },
  telegramStatusText: {
    ...typeScale.callout,
    fontWeight: '400',
    color: colors.text.secondary,
    textAlign: 'center',
  },
  telegramFlowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
  },

  legal: {
    marginTop: space.xxl,
    alignItems: 'center',
    gap: space.xs,
  },
  legalText: {
    ...typeScale.caption,
    color: colors.text.tertiary,
    textAlign: 'center',
  },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
  },
});
