import type { financeRu } from './finance.ru';

export const financeKy: Record<keyof typeof financeRu, string> = {
    'finance.payment.method': 'Төлөм ыкмасы',
    'finance.payment.cash': 'Накталай',
    'finance.payment.card': 'Карта',
    'finance.payment.transfer': 'Которуу',
    'finance.payment.package': 'Пакет',
    'finance.payment.transferHint': 'Которуу — Mbank, O!Dengi, QR.',
    'finance.payment.packageHint': 'Визиттер пакети менен төлөндү — ыкманы система коёт.',
    'finance.tips': 'Чайпулдар',
    'finance.tipHint': '100% чеберге, жүгүртүүгө кирбейт',
    'finance.tipLine': 'Чайпулдар: {amount}',
    'finance.discountLine': 'Акция боюнча арзандатуу: {amount} — салон төлөйт',
    'finance.bookingLocked': 'Жазылуу сменада сакталган — аны алмаштырууга болбойт',
    'finance.bookingRowLocked': 'Сакталгандан кийин кардардын жазылуусу бар сапты өчүрүүгө же башка жазылууга байлоого болбойт.',
    'finance.topup.master': 'Минимумга чейин кошумча төлөм',
    'finance.topup.owner': 'Минимумга чейин кошумча төлөм (салондун кассасынан)',
    'finance.discount': 'Акциялар боюнча арзандатуулар (салон төлөйт)',
    'finance.autoClosed': 'Автоматтык түрдө жабылды — сааттарды текшериңиз',
    'finance.autoClosedHint': 'Чебер сменаны жапкан жок, система аны графиги боюнча өзү жапты.',
    'finance.salonNegativeHint': 'Минус: минимумга чейин кошумча төлөмдү же акциялык арзандатууну салон өз кассасынан төлөдү.',
};
