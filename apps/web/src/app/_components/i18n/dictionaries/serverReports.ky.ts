import type { serverReportsRu } from './serverReports.ru';

// Kyrgyz server messages of the owner reports («Отчёттор»); see serverReports.ru.ts.
export const serverReportsKy: Record<keyof typeof serverReportsRu, string> = {
    'server.reports.rangeInvalid': '366 күндөн ашпаган мезгилди тандаңыз, башталышы аягынан кеч болбосун.',
    'server.reports.scopeInvalid': 'Филиал же чебер сиздин бизнесиңизден табылган жок.',
    'server.reports.forbidden': 'Отчёттор бизнестин ээсине, администраторуна жана менеджерине жеткиликтүү.',
    'server.reports.failed': 'Отчётту түзүү мүмкүн болгон жок. Дагы бир жолу аракет кылыңыз.',
    'server.reports.untitledService': 'Аталышы жок',
};
