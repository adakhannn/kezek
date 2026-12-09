// Paging of «Любой мастер» times on «Время» (the old wizard steps' copy was removed in W9).
export const bookingFlowRu = {
    'booking.slots.partial': 'Показана часть мастеров и времени. Можно загрузить следующие варианты.',
    'booking.slots.loadMore': 'Показать ещё мастеров и время',
};

export const bookingFlowEn: Record<keyof typeof bookingFlowRu, string> = {
    'booking.slots.partial': 'Some specialists and times are shown. Load more options to continue browsing.',
    'booking.slots.loadMore': 'Show more specialists and times',
};

export const bookingFlowKy: Record<keyof typeof bookingFlowRu, string> = {
    'booking.slots.partial': 'Адистер менен убакыттардын бир бөлүгү көрсөтүлдү. Кийинки варианттарды жүктөй аласыз.',
    'booking.slots.loadMore': 'Дагы адистерди жана убакыттарды көрсөтүү',
};
