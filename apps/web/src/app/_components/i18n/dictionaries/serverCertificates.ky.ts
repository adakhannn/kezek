// See serverCertificates.ru.ts.
import type { serverCertificatesRu } from './serverCertificates.ru';

export const serverCertificatesKy: Record<keyof typeof serverCertificatesRu, string> = {
    'server.certificates.forbidden': 'Сертификаттарды бизнестин ээси гана сатат жана өзгөртөт.',
    'server.certificates.notFound': 'Мындай коду бар сертификат табылган жок. Кодду текшериңиз: анда 12 тамга жана цифра бар.',
    'server.certificates.saleInvalid': 'Сертификатты текшериңиз: сумма 1ден 1 000 000 сомго чейин, тыйынсыз, аттар 80 белгиге чейин.',
    'server.certificates.branchRequired': 'Акчаны кабыл алган филиалды тандаңыз.',
    'server.certificates.branchInvalid': 'Бул филиал жабык же жеткиликсиз. Баракты жаңылаңыз.',
    'server.certificates.keyRequired': 'Сертификатты сатуу мүмкүн болгон жок. Баракты жаңылап, кайра аракет кылыңыз.',
    'server.certificates.requestReused': 'Бул сертификат башка маалымат менен сатылган. Баракты жаңылаңыз.',
    'server.certificates.dateInvalid': 'Мөөнөттү узартууга гана болот: азыркыдан кийинки, беш жылдан ашпаган күндү тандаңыз.',
    'server.certificates.reasonRequired': 'Акчаны кайтаруунун себебин жазыңыз, 3төн 500 белгиге чейин.',
    'server.certificates.inOpenShift': 'Сертификат менен али ачык сменада төлөнүп жатат. Сменаны жабыңыз же сертификатты алып салыңыз, анан акчаны кайтарыңыз.',
    'server.certificates.stale': 'Сертификат бул убакытта өзгөрдү. Баракты жаңылаңыз.',
    'server.certificates.cancelled': 'Бул сертификаттын акчасы кайтарылган, ал мындан ары жараксыз.',
    'server.certificates.expired': 'Сертификаттын мөөнөтү бүттү. Бизнестин ээси аны узарта алат.',
    'server.certificates.soldLater': 'Сертификат бул сменанын күнүнөн кийин сатылган.',
    'server.certificates.empty': 'Сертификатта эч нерсе калган жок.',
    'server.certificates.shiftChanged': 'Смена өзгөрдү. Аны жаңылап, кайра аракет кылыңыз.',
    'server.certificates.shiftClosed': 'Смена жабылган.',
    'server.certificates.busy': 'Сертификат же смена менен азыр башка бирөө иштеп жатат. Бир нече секунддан кийин кайра аракет кылыңыз.',
    'server.certificates.noShiftAccess': 'Бул сменага мүмкүнчүлүк жок.',
    'server.certificates.failed': 'Сертификат менен аракет аткарылган жок. Кайра аракет кылыңыз.',
};
