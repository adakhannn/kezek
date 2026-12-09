// Server messages of the staff day-off picks (day-off CONTRACT §4, §7.1; FE-10): each value is the exact Russian text a
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it. Not part of the
// client bundle: only src/lib/serverMessages.ts and src/lib/dayOff/* import these.
export const serverDayOffKy = {
    'server.dayOff.unavailable': 'Дем алыш күндү тандоо азырынча жеткиликсиз.',
    'server.dayOff.disabled': 'Бул бизнесте дем алыш күндү тандоо өчүрүлгөн.',
    'server.dayOff.forbidden': 'Бул кызматкердин дем алыш күндөрүнө кирүү укугуңуз жок.',
    'server.dayOff.notFound': 'Дем алыш күн табылган жок. Баракты жаңыртыңыз.',
    'server.dayOff.invalid': 'Дем алыш күндүн датасын текшериңиз.',
    'server.dayOff.modeFixed': 'Дем алыш күндөрүңүздү жетекчи белгилейт.',
    'server.dayOff.past': 'Бул күн өтүп кеткен.',
    'server.dayOff.frozen': 'Бул жума жабылды. Дем алыш күндү жетекчи гана өзгөртө алат.',
    'server.dayOff.notOpen': 'Бул жумага тандоо {date} саат {time} ачылат.',
    'server.dayOff.notWorkingDay': 'Бул күнү графигиңиз боюнча иштебейсиз.',
    'server.dayOff.quota.one': 'Бул жумада сиз {quota} дем алыш күн тандап койгонсуз — мындан ашык болбойт.',
    'server.dayOff.quota.few': 'Бул жумада сиз {quota} дем алыш күн тандап койгонсуз — мындан ашык болбойт.',
    'server.dayOff.quota.many': 'Бул жумада сиз {quota} дем алыш күн тандап койгонсуз — мындан ашык болбойт.',
    'server.dayOff.taken': 'Бул күн бош эмес: {name}.',
    'server.dayOff.hasBookings': 'Бул күнгө жазылуу бар. Жетекчиден аны башка убакытка которууну сураныңыз.',
    'server.dayOff.stale': 'График азыр эле өзгөрдү. Экранды жаңыртып, кайра аракет кылыңыз.',
    'server.dayOff.overlap': 'Чеберде тандалган дем алыш күн бар: {dates}. Адегенде аны алып салыңыз.',
    'server.dayOff.occupied': 'Бул күндөрү филиалдар тобунда бирөө эс алып жатат. Эрежеден тышкары коюу үчүн ырастаңыз.',
    'server.dayOff.busy': 'Азыр суроо-талаптар көп. Бир нече секунддан кийин кайталаңыз.',
    'server.dayOff.failed': 'Дем алыш күн сакталган жок. Өзгөртүүлөр колдонулган жок.',
    'server.dayOff.invalidWeekStart': 'Жума дүйшөмбүдөн башталышы керек.',
    'server.dayOff.invalidProfile': '«Туруктуу» же «Өзү тандайт» режимин жана 0дөн 7ге чейинки лимитти көрсөтүңүз.',
} as const;
