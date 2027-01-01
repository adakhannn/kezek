import type { shareRu } from './share.ru';

export const shareKy: Record<keyof typeof shareRu, string> = {
    'share.open': 'Тексттер жана плакаттар',
    'share.openMaster': 'Шилтеме жана плакат',
    'share.openMaster.text': 'Кардарларга жөнөтүңүз: алар кызматтарыңызды жана бош убактыңызды көрүшөт',
    'share.openHint': 'Kelchi сайты ачылат',
    'share.qr.show': 'QR-кодду көрсөтүү',
    'share.qr.own': 'Сиздин QR-кодуңуз',
    'share.qr.title': 'Жазылуу үчүн QR-код',
    'share.qr.alt': 'QR-код: {name}',
    'share.qr.hint.own': 'Кардар телефонунун камерасын каратып, сизге жазылат.',
    'share.qr.hint.master': 'Кардар телефонунун камерасын каратып, ушул чеберге жазылат.',
    'share.openFailed.title': 'Сайтты ачуу мүмкүн болгон жок',
    'share.openFailed.text': 'Интернетти текшерип, кайра аракет кылыңыз.',
};
