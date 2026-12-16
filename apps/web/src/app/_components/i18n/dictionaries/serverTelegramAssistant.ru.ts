// The messages «Запись через Telegram» sends to a client (docs/assistant/TELEGRAM_ASSISTANT.md): the exact Russian text, ky and
// en translate it. Only what differs from WhatsApp; the rest is serverWhatsAppAssistant.*.ts (the texts there that name no
// messenger). Plain text: Telegram gets no parse_mode. Never ask the client to type «отмена», «cancel» or «да».
export const serverTelegramAssistantRu = {
    'server.telegramAssistant.welcome': 'Здравствуйте! Это запись в «{salon}» через Kezek. Напишите, какая услуга нужна и когда удобно, и я подберу свободное время.\n\nДругое заведение: /book. Не отвечать мне больше: /stop.',
    'server.telegramAssistant.intro': 'Здравствуйте! Это бот Kezek. Здесь можно записаться на услугу: выберите заведение, и я подберу свободное время.',
    'server.telegramAssistant.help': 'Я помогаю записаться на услугу и присылаю уведомления Kezek.\n\n/book: выбрать заведение\n/start: начать запись\n/stop: больше не отвечать на сообщения\n\nЧтобы войти в Kezek через Telegram, откройте страницу входа на сайте или в приложении и перейдите по ссылке оттуда.',
    'server.telegramAssistant.noBusinesses': 'Сейчас ни одно заведение не принимает запись через Telegram. Запишитесь на странице заведения в Kezek.',
    'server.telegramAssistant.resume': 'Мы давно не переписывались. Хотите записаться в «{salon}» или в другое место?',
    'server.telegramAssistant.button.resume': 'Продолжить: {salon}',
    'server.telegramAssistant.button.other': 'Другое место',
    'server.telegramAssistant.textOnly': 'Я понимаю только текст. Напишите, какая услуга нужна и когда удобно.',
    'server.telegramAssistant.contact.ask': 'Чтобы записать вас, заведению нужен ваш номер телефона. Нажмите «Поделиться номером» внизу, и я сразу завершу запись. Номер получит только это заведение.\n\nЕсли у вас есть аккаунт Kezek, можно не делиться номером: подключите Telegram в своём профиле Kezek и напишите мне снова.',
    'server.telegramAssistant.contact.foreign': 'Нужен ваш собственный номер. Нажмите «Поделиться номером» внизу: контакт другого человека или номер текстом не подойдут.',
    'server.telegramAssistant.contact.notNeeded': 'Спасибо, сейчас номер не нужен, я его не сохранил. Напишите, какая услуга нужна и когда удобно.',
    'server.telegramAssistant.contact.linked': 'Ваш Telegram теперь подключён к аккаунту Kezek, номер не нужен. Напишите ещё раз, на какое время вас записать, и я предложу запись заново.',
    'server.telegramAssistant.button.shareContact': 'Поделиться номером',
    'server.telegramAssistant.otherSalon': 'Чтобы записаться в другое заведение, откройте его страницу в Kezek и нажмите «Записаться через Telegram».',
    'server.telegramAssistant.choose.notFound': 'Не нашёл такого заведения среди тех, где можно записаться через Telegram. Проверьте название или нажмите /book, чтобы снова увидеть список.',
    'server.telegramAssistant.choose.none': 'Других заведений с записью через Telegram пока нет.',
    'server.telegramAssistant.choose.unavailable': 'Это заведение сейчас не принимает запись через Telegram. Выбрать другое: /book.',
    'server.telegramAssistant.codeUnknown': 'Это заведение сейчас не принимает запись через Telegram. Запишитесь на его странице в Kezek или выберите другое: /book.',
    'server.telegramAssistant.stopped': 'Хорошо, больше не буду отвечать на сообщения. Чтобы снова записываться здесь, нажмите /start.\n\nУведомления о ваших записях продолжат приходить. Отключить их можно в профиле Kezek.',
    'server.telegramAssistant.started': 'Снова на связи. Чтобы записаться, нажмите /book.',
    'server.telegramAssistant.off': 'Запись через Telegram сейчас недоступна. Запишитесь на странице заведения в Kezek.',
    'server.telegramAssistant.tryAgain': 'Не получилось обработать сообщение. Отправьте его ещё раз через минуту.',
    'server.telegramAssistant.tooFast': 'Слишком много сообщений подряд. Подождите минуту и нажмите ещё раз.',
} as const;
