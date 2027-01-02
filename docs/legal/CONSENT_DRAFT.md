# Тексты согласий Kelchi — черновик

Статус: **черновик для практикующего юриста, 1 января 2027 года, не опубликован.** Ни одной из этих галочек на сайте и в приложении ещё нет.

> Это не юридическая консультация: до публикации тексты должен проверить практикующий юрист. Русский текст главный, кыргызский и английский его повторяют.

Парные документы: [политика конфиденциальности](PRIVACY_DRAFT.md) и [условия использования](TERMS_DRAFT.md).

Заполнители:

| Заполнитель | Что подставить |
| --- | --- |
| [ВАРИАНТ А], [ВАРИАНТ Б] | Оставить один: А — компания зарегистрирована, Б — компании ещё нет |
| [ОПЕРАТОР] | Название компании или полное имя предпринимателя |
| [ПРАВОВАЯ ФОРМА] | Например ОсОО или ИП |
| [ИМЯ ВЕДУЩЕГО СЕРВИС] | Только для варианта Б: полное имя человека, который ведёт сервис |
| [АДРЕС] | Юридический адрес; в варианте Б — адрес для писем |
| osorovadahan04@gmail.com, WhatsApp +996 500 574 029 | Уже подставлены: контакты поддержки |
| {link} | Подставит программа: адрес страницы с полным текстом согласия |
| [Д1] … [Д9] | Метка: чего ещё нет в продукте. Список — в конце [черновика политики](PRIVACY_DRAFT.md). При публикации метка убирается |

## Русская версия

### 1. Данные за границей

Показываем на странице входа, в записи без аккаунта, перед первым сообщением в чате с ИИ, перед первой диктовкой голосом и в заявке бизнеса. Галочка не стоит заранее и не смешана с условиями [Д1].

**Заголовок:** «Нужно ваше согласие»

**Галочка:** «Даю согласие на передачу моих данных за границу: в Швецию, где находится база Kelchi, и в страны из списка»

**Ссылка рядом:** «Куда, кому и зачем»

**Если нажали кнопку без галочки:** «Без этого согласия записаться через Kelchi нельзя: другой базы данных у нас нет. Запишитесь напрямую — позвоните заведению или придите»

**По ссылке открывается:**

- **Кому вы даёте согласие.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] «[ОПЕРАТОР]», [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС]. А также заведениям, к которым вы записываетесь: свои записи они ведут в Kelchi.
- **Зачем.** Чтобы записать вас, сообщать о записи, вести ваш аккаунт и защищать сервис. На рекламу это согласие не распространяется.
- **Что происходит с данными.** Мы храним их, показываем вам и заведению, отправляем сообщения о записи, делаем копию на случай сбоя и стираем, когда выйдет срок.

| Куда | Кому | Какие данные |
| --- | --- | --- |
| Швеция | Supabase, Vercel | Всё, что вы оставили в Kelchi: имя, телефон, e-mail, записи, сообщения, отзывы |
| США | GitHub | Ночная копия базы, в зашифрованном виде |
| США | Supabase, Vercel, Cloudflare, Upstash | То, что нужно для работы сайта и защиты: IP-адрес, сведения о браузере, номер аккаунта |
| США | Resend, Meta, Expo, Google, Apple | Сообщения о записи и адрес, куда их доставить; данные, с которыми вы входите |
| США | Anthropic, ElevenLabs | Ваши слова и голос — только если вы пишете ИИ или говорите с ним |
| Европейский союз | Sentry | Отчёты об ошибках, без IP-адреса и контактов |
| Венгрия, Германия, Финляндия | OpenFreeMap | IP-адрес и область карты — только когда вы открываете карту |
| Россия | Яндекс | Данные входа — только если вы входите через Яндекс |
| Британские Виргинские острова, ОАЭ | Telegram | Telegram ID, имя и сообщения — только если вы пользуетесь Telegram |

- **Чей закон там действует.** Данные обрабатывают по законам той страны, где они находятся. Государственное агентство по защите персональных данных пока не подтвердило ни для одной из этих стран, что данные там защищены достаточно, — поэтому мы спрашиваем ваше согласие.
- **На какой срок.** Пока у вас есть аккаунт или запись и пока не вышли сроки из раздела 8 [политики](PRIVACY_DRAFT.md).
- **Как отозвать.** «Профиль» → «Согласия» → «Отозвать» [Д1] или письмо на osorovadahan04@gmail.com. Если аккаунта нет, укажите в письме телефон из записи.
- **Что будет потом.** Мы перестанем принимать от вас новые данные. Предстоящие записи нужно будет отменить, аккаунт удалится через 7 дней, а в прошлых записях у заведения не останется вашего имени и контактов.
- **Если не согласиться.** Записаться через Kelchi нельзя. Заведение запишет вас само, по телефону или на месте.

### 2. Реклама

Показываем после записи и в профиле, но никогда — внутри самой записи. Галочка не стоит заранее, и от неё ничего не зависит [Д2].

**Галочка:** «Даю согласие: заведения, где у меня были визиты, могут напоминать мне о повторном визите»

**Под ней:** «Одно сообщение, когда подойдёт срок. От одного заведения — не чаще раза в 30 дней»

**Ссылка рядом:** «Подробнее»

**По ссылке открывается:**

- **Кому вы даёте согласие.** Kelchi и заведениям, где у вас были визиты. Сообщение отправляет Kelchi по их поручению.
- **Какие данные нужны.** Ваши визиты: услуга, дата, мастер, заведение — и канал, куда писать.
- **Как считается срок.** По тому, как часто вы приходите, или по сроку, который задало заведение. Это делает программа.
- **Куда придёт.** В один из каналов, которые вы включили: приложение, Telegram или WhatsApp.
- **На какой срок.** Пока вы не откажетесь или не удалите аккаунт.
- **Как отказаться.** Нажмите «Больше не напоминать» по ссылке из сообщения или выключите напоминания в профиле. Подействует сразу.
- **Если не согласиться.** Ничего не изменится: запись и сообщения о ней останутся.

**Вторая галочка, на будущее:** «Даю согласие получать новости и акции Kelchi». Сейчас Kelchi таких сообщений не отправляет. Показывать её нужно, только когда они появятся, и отдельно от первой.

### 3. Ребёнок до 14 лет

Показываем на последнем шаге записи, когда выбрано «Кто придёт» → «Другой человек» [Д4].

**Вопрос:** «Этому человеку уже есть 14 лет?» Ответы: «Да» и «Нет». Галочка появляется после ответа «Нет».

**Галочка:** «Я родитель или законный представитель ребёнка. Даю согласие Kelchi и заведению использовать его имя для этой записи и хранить его за границей»

**Под ней:** «Пишите только имя. Возраст, школа и здоровье не нужны»

**Ссылка рядом:** «Подробнее»

**По ссылке открывается:**

- **Зачем имя.** Чтобы мастер знал, кого ждать.
- **Кто его увидит.** Заведение, к которому вы записываете ребёнка: владелец, администратор и мастер.
- **Где оно хранится.** В базе Kelchi в Швеции, зашифрованная копия — в США.
- **Сколько.** 7 лет с даты визита, потом стирается. Если вы удалите аккаунт — стирается вместе с ним.
- **Как отозвать.** Отмените запись и напишите нам: мы сотрём имя.
- **Если не согласиться.** Позвоните заведению: оно займёт время без имени ребёнка.
- **Что сказать ребёнку.** «Здесь записано только твоё имя, чтобы мастер знал, кого ждать».

### 4. Заявка бизнеса

Показываем в форме заявки вместо сегодняшней строки «Отправляя заявку, вы соглашаетесь на обработку контактных данных…» [Д1]. Тому, кто вошёл и уже дал согласие из раздела 1, галочку не показываем.

**Строка без галочки:** «По этим контактам мы свяжемся с вами, чтобы подключить бизнес. Рекламы не пришлём»

**Галочка:** «Даю согласие Kelchi передать данные из заявки за границу: они хранятся в Швеции, копия — в США»

**Ссылка рядом:** «Подробнее»

**По ссылке открывается:**

- **Кому вы даёте согласие.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] «[ОПЕРАТОР]», [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС].
- **Какие данные.** Ваше имя и телефон, название бизнеса и вид услуг; e-mail, комментарий и ссылки — если вы их указали.
- **Зачем.** Чтобы проверить бизнес, связаться с вами и подключить его.
- **Где и у кого.** В Швеции — Supabase и Vercel, в США — GitHub: ночная копия базы, в зашифрованном виде. Там действуют законы этих стран.
- **На какой срок.** Год после решения по заявке или её последнего изменения, потом ваши имя, телефон, e-mail, комментарий и ссылки в ней стираются. Раньше — по вашей просьбе.
- **Как отозвать.** Напишите на osorovadahan04@gmail.com, и мы удалим заявку. Если бизнес уже подключён, его данные хранятся по договору.
- **Если не согласиться.** Подключить бизнес не получится: другой базы данных у нас нет. На вопросы ответим и без заявки.

### 5. Строки без галочки

Здесь согласие не нужно: человек сам просит его записать, а лишнее согласие закон считает недействительным. Но сказать, что будет с данными, мы обязаны.

| Где | Текст |
| --- | --- |
| Под кнопками входа [Д4] | «Продолжая, вы принимаете [условия](TERMS_DRAFT.md). Что мы делаем с данными, написано в [политике](PRIVACY_DRAFT.md). Kelchi можно пользоваться с 14 лет» |
| Над кнопкой записи без аккаунта [Д4] | «Записываясь, вы принимаете [условия](TERMS_DRAFT.md). Что мы делаем с данными, написано в [политике](PRIVACY_DRAFT.md). Вам меньше 14 лет? Попросите родителей записать вас» |
| Под полем телефона | «Номер увидит заведение: по нему с вами свяжутся о записи, а после визита могут попросить отзыв. Реклама — только с вашего согласия» |
| Когда записывают другого взрослого | «Имя увидит заведение. Скажите этому человеку, что записали его через Kelchi» |
| Первое сообщение бота в WhatsApp и Telegram [Д1] [Д6] | «Здравствуйте! Вам отвечает ИИ Kelchi, он поможет записаться. Сообщения и запись обрабатываются за границей: {link}. Нажмите «Даю согласие», и начнём» |
| Просьба бота о номере в Telegram [Д7] | «Чтобы записать вас, заведению нужен ваш номер. Нажмите «Поделиться номером» внизу. Номер сохранится в вашей записи, в базе Kelchi в Швеции» |
| Поиск по фразе на главной | «Подбирает ИИ. Имя и телефон здесь не нужны. Запись появится, только когда вы её подтвердите» |

### 6. Памятка: как записать клиента со слов

Для владельца, администратора и мастера.

**Скажите до того, как вносите имя:** «Запишу вас в Kelchi, это программа, где мы ведём записи. Имя и телефон хранятся на сервере в Швеции. Хорошо?»

- **Клиент согласен.** Внесите имя и телефон, и больше ничего.
- **Клиент против.** Владелец выбирает «Без клиента». Администратор пишет вместо имени «Гость», а телефон не вносит. В очереди выберите «Клиент в зале». Время займётся, но имя и телефон в Kelchi не попадут. Мастер без телефона записать не может: он просит владельца или администратора.
- **Ребёнок до 14 лет.** Говорите с родителем. Внесите имя ребёнка и телефон родителя.
- **Проще всего** дать клиенту ссылку или QR-код заведения: он запишется сам и сам всё прочитает.
- **В список клиентов без записи** добавляйте, только если человек сказал «да».
- **Не вносите** здоровье, аллергии, беременность, национальность, религию, возраст ребёнка, адрес, паспорт.
- **Рекламу** не обещайте и не присылайте, если человек на неё не согласился.
- **Клиент просит показать или стереть данные о себе.** В тот же день передайте просьбу владельцу: ответить нужно за 7 рабочих дней.

**Строка у поля имени:** «Скажите клиенту, что данные хранятся в Kelchi, в Швеции. Он против — запишите его без имени и телефона»

**Отметка, когда добавляют в список клиентов:** «Клиент знает, что его данные хранятся в Kelchi, в Швеции, и согласен»

**Отметка, когда загружают файл:** «Это мои клиенты. За 7 рабочих дней я сообщу им, что веду их в Kelchi и что данные хранятся в Швеции»

---

## Кыргызча

> **Кыргыз тилин эне тили болгон адам текшериши керек.** Мыйзамдагы терминдер Санарип кодексинин расмий кыргызча текстинен алынды.

### 1. Чет өлкөдөгү маалымат

Кирүү барагында, аккаунтсуз жазылууда, ЖИ менен чаттагы биринчи билдирүүнүн алдында, биринчи жолу үн менен айтып жазуунун алдында жана бизнестин арызында көрсөтөбүз. Белгиче алдын ала коюлган эмес жана шарттар менен аралаштырылган эмес [Д1].

**Аталышы:** «Сиздин макулдугуңуз керек»

**Белгиче:** «Маалыматымды чет өлкөгө берүүгө макулдугумду берем: Kelchi базасы турган Швецияга жана тизмедеги өлкөлөргө»

**Жанындагы шилтеме:** «Кайда, кимге жана эмне үчүн»

**Белгичесиз баскычты басса:** «Бул макулдуксуз Kelchi аркылуу жазылууга болбойт: бизде башка маалымат базасы жок. Түз жазылыңыз — тейлөө жайына чалыңыз же барыңыз»

**Шилтеме боюнча ачылат:**

- **Макулдукту кимге бересиз.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] «[ОПЕРАТОР]», [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС]. Ошондой эле сиз жазылган тейлөө жайларына: алар өз жазылууларын Kelchi'де жүргүзөт.
- **Эмне үчүн.** Сизди жазуу, жазылуу жөнүндө билдирүү, аккаунтуңузду жүргүзүү жана сервисти коргоо үчүн. Бул макулдук жарнамага тиешелүү эмес.
- **Маалымат менен эмне болот.** Биз аны сактайбыз, сизге жана тейлөө жайына көрсөтөбүз, жазылуу жөнүндө билдирүүлөрдү жөнөтөбүз, бузулуу учуруна көчүрмө жасайбыз жана мөөнөтү бүткөндө өчүрөбүз.

| Кайда | Кимге | Кандай маалымат |
| --- | --- | --- |
| Швеция | Supabase, Vercel | Kelchi'де калтырганыңыздын баары: атыңыз, телефонуңуз, e-mail, жазылуулар, билдирүүлөр, пикирлер |
| АКШ | GitHub | Базанын түнкү көчүрмөсү, шифрленген түрдө |
| АКШ | Supabase, Vercel, Cloudflare, Upstash | Сайттын иштеши жана коргоо үчүн керектүүсү: IP-дарек, браузер жөнүндө маалымат, аккаунттун номери |
| АКШ | Resend, Meta, Expo, Google, Apple | Жазылуу жөнүндө билдирүүлөр жана аларды жеткирүүчү дарек; кирүү үчүн колдонгон маалыматыңыз |
| АКШ | Anthropic, ElevenLabs | Сөздөрүңүз жана үнүңүз — ЖИге жазсаңыз же аны менен сүйлөшсөңүз гана |
| Европа Биримдиги | Sentry | Ката отчёттору, IP-дареги жана байланыш маалыматы жок |
| Венгрия, Германия, Финляндия | OpenFreeMap | IP-дарек жана картанын аймагы — картаны ачканыңызда гана |
| Россия | Яндекс | Кирүү маалыматы — Яндекс аркылуу кирсеңиз гана |
| Британдык Виргин аралдары, БАЭ | Telegram | Telegram ID, атыңыз жана билдирүүлөр — Telegram'ды колдонсоңуз гана |

- **Ал жерде кимдин мыйзамы колдонулат.** Маалымат ал турган өлкөнүн мыйзамдары боюнча иштетилет. Жеке маалыматтарды коргоо боюнча мамлекеттик агенттик бул өлкөлөрдүн бирөөсүндө да маалымат жетиштүү корголоорун азырынча ырастай элек, ошондуктан макулдугуңузду сурайбыз.
- **Канча мөөнөткө.** Аккаунтуңуз же жазылууңуз бар болгончо жана [саясаттын](PRIVACY_DRAFT.md) 8-бөлүмүндөгү мөөнөттөр бүткөнчө.
- **Кантип чакыртып алса болот.** «Профиль» → «Макулдуктар» → «Чакыртып алуу» [Д1] же osorovadahan04@gmail.com дарегине кат. Аккаунтуңуз жок болсо, катта жазылуудагы телефонду көрсөтүңүз.
- **Андан кийин эмне болот.** Сизден жаңы маалымат кабыл албайбыз. Алдыдагы жазылууларды жокко чыгаруу керек болот, аккаунт 7 күндөн кийин өчүрүлөт, ал эми тейлөө жайындагы мурунку жазылууларда атыңыз жана байланышыңыз калбайт.
- **Макул болбосоңуз.** Kelchi аркылуу жазылууга болбойт. Тейлөө жайы сизди өзү, телефон менен же ордунда жазат.

### 2. Жарнама

Жазылгандан кийин жана профилде көрсөтөбүз, бирок эч качан жазылуунун ичинде эмес. Белгиче алдын ала коюлган эмес жана андан эч нерсе көз каранды эмес [Д2].

**Белгиче:** «Макулдугумду берем: мен барган тейлөө жайлары мага кайра келүүнү эскерте алат»

**Анын астында:** «Мөөнөтү келгенде бир билдирүү. Бир тейлөө жайынан — 30 күндө бир жолудан көп эмес»

**Жанындагы шилтеме:** «Толугураак»

**Шилтеме боюнча ачылат:**

- **Макулдукту кимге бересиз.** Kelchi'ге жана сиз барган тейлөө жайларына. Билдирүүнү Kelchi алардын тапшырмасы боюнча жөнөтөт.
- **Кандай маалымат керек.** Барууларыңыз: кызмат, күнү, чебер, тейлөө жайы — жана кайда жазуу керек болгон канал.
- **Мөөнөт кантип эсептелет.** Канчалык тез-тез келериңизге же тейлөө жайы койгон мөөнөткө карап. Муну программа эсептейт.
- **Кайда келет.** Сиз күйгүзгөн каналдардын бирине: тиркемеге, Telegram'га же WhatsApp'ка.
- **Канча мөөнөткө.** Баш тартканга же аккаунтту өчүргөнгө чейин.
- **Кантип баш тартса болот.** Билдирүүдөгү шилтеме боюнча «Мындан ары эскертпеңиз» баскычын басыңыз же профилден эскертүүлөрдү өчүрүңүз. Дароо күчүнө кирет.
- **Макул болбосоңуз.** Эч нерсе өзгөрбөйт: жазылуу жана ал жөнүндө билдирүүлөр калат.

**Экинчи белгиче, келечекке:** «Kelchi'нин жаңылыктарын жана акцияларын алууга макулдугумду берем». Азыр Kelchi мындай билдирүүлөрдү жөнөтпөйт. Аны алар пайда болгондо гана жана биринчисинен өзүнчө көрсөтүү керек.

### 3. 14 жашка чейинки бала

Жазылуунун акыркы кадамында, «Ким келет» → «Башка адам» тандалганда көрсөтөбүз [Д4].

**Суроо:** «Бул адам 14 жашка толгонбу?» Жооптор: «Ооба» жана «Жок». Белгиче «Жок» деген жооптон кийин чыгат.

**Белгиче:** «Мен баланын ата-энесимин же мыйзамдуу өкүлүмүн. Kelchi'ге жана тейлөө жайына анын атын ушул жазылуу үчүн колдонууга жана чет өлкөдө сактоого макулдугумду берем»

**Анын астында:** «Атын гана жазыңыз. Жашы, мектеби жана ден соолугу керек эмес»

**Жанындагы шилтеме:** «Толугураак»

**Шилтеме боюнча ачылат:**

- **Аты эмне үчүн керек.** Чебер кимди күтөрүн билиши үчүн.
- **Аны ким көрөт.** Баланы жазган тейлөө жайы: ээси, администратор жана чебер.
- **Ал кайда сакталат.** Kelchi'нин Швециядагы базасында, шифрленген көчүрмөсү — АКШда.
- **Канча убакыт.** Барган күндөн тартып 7 жыл, андан кийин өчүрүлөт. Аккаунтту өчүрсөңүз — аны менен кошо өчүрүлөт.
- **Кантип чакыртып алса болот.** Жазылууну жокко чыгарып, бизге жазыңыз: атын өчүрөбүз.
- **Макул болбосоңуз.** Тейлөө жайына чалыңыз: ал убакытты баланын атысыз ээлеп коёт.
- **Балага эмне деп айтса болот.** «Бул жерде сенин атың гана жазылган, чебер кимди күтөрүн билиши үчүн».

### 4. Бизнестин арызы

Арыздын формасында азыркы «Арызды жөнөтүү менен … жеке маалыматтарды иштетүүгө макулдугуңузду бересиз» деген саптын ордуна көрсөтөбүз [Д1]. Кирген жана 1-бөлүмдөгү макулдукту берген адамга белгичени көрсөтпөйбүз.

**Белгичесиз сап:** «Бизнести кошуу үчүн сиз менен ушул байланыштар аркылуу сүйлөшөбүз. Жарнама жөнөтпөйбүз»

**Белгиче:** «Kelchi'ге арыздагы маалыматты чет өлкөгө берүүгө макулдугумду берем: ал Швецияда, көчүрмөсү АКШда сакталат»

**Жанындагы шилтеме:** «Толугураак»

**Шилтеме боюнча ачылат:**

- **Макулдукту кимге бересиз.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] «[ОПЕРАТОР]», [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС].
- **Кандай маалымат.** Атыңыз жана телефонуңуз, бизнестин аталышы жана кызматтын түрү; e-mail, комментарий жана шилтемелер — көрсөткөн болсоңуз.
- **Эмне үчүн.** Бизнести текшерүү, сиз менен байланышуу жана аны кошуу үчүн.
- **Кайда жана кимде.** Швецияда — Supabase жана Vercel, АКШда — GitHub: базанын түнкү көчүрмөсү, шифрленген түрдө. Ал жерде ошол өлкөлөрдүн мыйзамдары колдонулат.
- **Канча мөөнөткө.** Арыз боюнча чечимден же анын акыркы өзгөрүшүнөн кийин бир жыл, андан соң андагы атыңыз, телефонуңуз, e-mail, комментарий жана шилтемелер өчүрүлөт. Андан эрте — өтүнүчүңүз боюнча.
- **Кантип чакыртып алса болот.** osorovadahan04@gmail.com дарегине жазыңыз, арызды өчүрөбүз. Бизнес кошулуп калган болсо, анын маалыматы келишим боюнча сакталат.
- **Макул болбосоңуз.** Бизнести кошууга болбойт: бизде башка маалымат базасы жок. Суроолорго арызсыз эле жооп беребиз.

### 5. Белгичесиз саптар

Бул жерде макулдук керек эмес: адам өзү жазып коюуну сурайт, ал эми ашыкча макулдукту мыйзам жараксыз деп эсептейт. Бирок маалымат менен эмне болорун айтууга милдеттүүбүз.

| Кайда | Текст |
| --- | --- |
| Кирүү баскычтарынын астында [Д4] | «Улантуу менен [шарттарды](TERMS_DRAFT.md) кабыл аласыз. Маалымат менен эмне кыларыбыз [саясатта](PRIVACY_DRAFT.md) жазылган. Kelchi'ни 14 жаштан тартып колдонсо болот» |
| Аккаунтсуз жазылуу баскычынын үстүндө [Д4] | «Жазылуу менен [шарттарды](TERMS_DRAFT.md) кабыл аласыз. Маалымат менен эмне кыларыбыз [саясатта](PRIVACY_DRAFT.md) жазылган. 14 жашка толо элексизби? Ата-энеңизден жазып коюуну сураныңыз» |
| Телефон талаасынын астында | «Номерди тейлөө жайы көрөт: ал аркылуу сиз менен жазылуу жөнүндө байланышат, баруудан кийин пикир сурашы мүмкүн. Жарнама — сиз макул болсоңуз гана» |
| Башка чоң адамды жазганда | «Атын тейлөө жайы көрөт. Бул адамга аны Kelchi аркылуу жазганыңызды айтыңыз» |
| WhatsApp'тагы жана Telegram'дагы боттун биринчи билдирүүсү [Д1] [Д6] | «Саламатсызбы! Сизге Kelchi'нин ЖИси жооп берет, ал жазылууга жардам берет. Билдирүүлөр жана жазылуу чет өлкөдө иштетилет: {link}. «Макулдугумду берем» баскычын басыңыз, анан баштайбыз» |
| Боттун Telegram'да номер суроосу [Д7] | «Сизди жазуу үчүн тейлөө жайына номериңиз керек. Ылдыйдагы «Номерди бөлүшүү» баскычын басыңыз. Номер жазылууңузда, Kelchi'нин Швециядагы базасында сакталат» |
| Башкы беттеги сүйлөм боюнча издөө | «ЖИ тандап берет. Бул жерде атыңыз жана телефонуңуз керек эмес. Жазылуу сиз ырастаганда гана пайда болот» |

### 6. Кыскача нускама: кардарды анын айтуусу боюнча кантип жазуу керек

Бизнестин ээси, администратор жана чебер үчүн.

**Атын киргизгенге чейин айтыңыз:** «Сизди Kelchi'ге жазам, бул биз жазылууларды жүргүзгөн программа. Атыңыз жана телефонуңуз Швециядагы серверде сакталат. Макулсузбу?»

- **Кардар макул.** Атын жана телефонун киргизиңиз, андан башка эч нерсе жазбаңыз.
- **Кардар каршы.** Ээси «Кардарсыз» дегенди тандайт. Администратор аттын ордуна «Конок» деп жазат, телефонду киргизбейт. Кезекте «Залдагы кардар» дегенди тандаңыз. Убакыт ээленет, бирок аты жана телефону Kelchi'ге түшпөйт. Чебер телефонсуз жаза албайт: ал ээсинен же администратордон сурайт.
- **14 жашка чейинки бала.** Ата-энеси менен сүйлөшүңүз. Баланын атын жана ата-эненин телефонун киргизиңиз.
- **Эң оңою** — кардарга тейлөө жайынын шилтемесин же QR-кодун берүү: ал өзү жазылып, баарын өзү окуйт.
- **Жазылуусуз кардарлардын тизмесине** адам «ооба» дегенде гана кошуңуз.
- **Жазбаңыз:** ден соолук, аллергия, кош бойлуулук, улут, дин, баланын жашы, дарек, паспорт.
- **Жарнаманы** адам ага макул болбосо, убада кылбаңыз жана жөнөтпөңүз.
- **Кардар өзү жөнүндө маалыматты көрсөтүүнү же өчүрүүнү сураса.** Өтүнүчтү ошол эле күнү ээсине бериңиз: 7 жумуш күндө жооп берүү керек.

**Ат талаасынын жанындагы сап:** «Кардарга маалымат Kelchi'де, Швецияда сакталарын айтыңыз. Ал каршы болсо — атын жана телефонун киргизбей жазыңыз»

**Кардарлардын тизмесине кошкондогу белги:** «Кардар маалыматы Kelchi'де, Швецияда сакталарын билет жана макул»

**Файл жүктөгөндөгү белги:** «Бул — менин кардарларым. Аларды Kelchi'де жүргүзөрүмдү жана маалымат Швецияда сакталарын 7 жумуш күндө билдирем»

---

## English

### 1. Data abroad

Shown on the sign-in page, in a booking without an account, before the first message in the AI chat, before the first dictation by voice and in a business's application. The box is not ticked in advance and is not mixed with the terms [Д1].

**Heading:** “We need your consent”

**Tick box:** “I consent to the transfer of my data abroad: to Sweden, where the Kelchi database is, and to the countries on the list”

**Link next to it:** “Where, to whom and why”

**If the button is pressed without the tick:** “Without this consent you cannot book through Kelchi: we have no other database. Book directly: call the business or come in”

**The link opens:**

- **Who you give consent to.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] “[ОПЕРАТОР]”, [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС]. Also to the businesses you book with: they keep their bookings in Kelchi.
- **Why.** To book you, tell you about the booking, keep your account and protect the service. This consent does not cover advertising.
- **What happens to the data.** We store it, show it to you and the business, send messages about the booking, make a copy in case of a failure and erase it when the period ends.

| Where | To whom | What data |
| --- | --- | --- |
| Sweden | Supabase, Vercel | Everything you left in Kelchi: name, phone, e-mail, bookings, messages, reviews |
| USA | GitHub | The nightly copy of the database, encrypted |
| USA | Supabase, Vercel, Cloudflare, Upstash | What the website and its protection need: IP address, browser details, account number |
| USA | Resend, Meta, Expo, Google, Apple | Messages about the booking and the address to deliver them to; the data you sign in with |
| USA | Anthropic, ElevenLabs | Your words and voice, only if you write or talk to AI |
| European Union | Sentry | Error reports, without IP address and contacts |
| Hungary, Germany, Finland | OpenFreeMap | IP address and map area, only when you open the map |
| Russia | Yandex | Sign-in data, only if you sign in with Yandex |
| British Virgin Islands, UAE | Telegram | Telegram ID, name and messages, only if you use Telegram |

- **Whose law applies there.** Data is processed under the laws of the country where it is. The State Agency for Personal Data Protection has not yet confirmed for any of these countries that data is protected well enough there, so we ask for your consent.
- **For how long.** While you have an account or a booking and until the periods in section 8 of the [policy](PRIVACY_DRAFT.md) end.
- **How to withdraw.** “Profile” → “Consents” → “Withdraw” [Д1], or write to osorovadahan04@gmail.com. If you have no account, give the phone number from the booking.
- **What happens after that.** We stop taking new data from you. Upcoming bookings have to be cancelled, the account is deleted after 7 days, and past bookings at the business no longer have your name and contacts.
- **If you do not agree.** You cannot book through Kelchi. The business will book you itself, by phone or on site.

### 2. Advertising

Shown after a booking and in the profile, but never inside the booking itself. The box is not ticked in advance, and nothing depends on it [Д2].

**Tick box:** “I consent: the businesses I have visited may remind me to come back”

**Under it:** “One message when the time comes. From one business, no more than once in 30 days”

**Link next to it:** “More”

**The link opens:**

- **Who you give consent to.** Kelchi and the businesses you have visited. Kelchi sends the message on their instructions.
- **What data is needed.** Your visits: service, date, master, business, and the channel to write to.
- **How the time is worked out.** From how often you come, or from the period the business has set. A program does this.
- **Where it comes.** To one of the channels you turned on: the app, Telegram or WhatsApp.
- **For how long.** Until you refuse or delete your account.
- **How to refuse.** Press “Stop reminders” by the link in the message or turn the reminders off in your profile. It works at once.
- **If you do not agree.** Nothing changes: the booking and the messages about it stay.

**A second tick box, for later:** “I consent to receive Kelchi news and promotions”. Kelchi does not send such messages now. Show this box only when they appear, and separately from the first one.

### 3. A child under 14

Shown at the last step of a booking when “Who is coming” → “Someone else” is chosen [Д4].

**Question:** “Is this person 14 or older?” Answers: “Yes” and “No”. The tick box appears after “No”.

**Tick box:** “I am the child's parent or legal representative. I consent to Kelchi and the business using the child's name for this booking and storing it abroad”

**Under it:** “Write only the name. Age, school and health are not needed”

**Link next to it:** “More”

**The link opens:**

- **Why the name is needed.** So that the master knows who to expect.
- **Who will see it.** The business you book the child with: the owner, the administrator and the master.
- **Where it is stored.** In the Kelchi database in Sweden; an encrypted copy is in the USA.
- **For how long.** 7 years from the date of the visit, then it is erased. If you delete your account, it is erased with it.
- **How to withdraw.** Cancel the booking and write to us: we will erase the name.
- **If you do not agree.** Call the business: it will hold the time without the child's name.
- **What to tell the child.** “Only your name is written here, so that the master knows who to expect”.

### 4. A business's application

Shown in the application form instead of today's line “By submitting the application, you consent to the processing of your contact details…” [Д1]. Those who are signed in and have already given the consent from section 1 do not see the box.

**Line without a tick box:** “We will contact you by these details to connect your business. We will not send advertising”

**Tick box:** “I consent to Kelchi transferring the data from this application abroad: it is stored in Sweden, with a copy in the USA”

**Link next to it:** “More”

**The link opens:**

- **Who you give consent to.** [ВАРИАНТ А] [ПРАВОВАЯ ФОРМА] “[ОПЕРАТОР]”, [АДРЕС]. [ВАРИАНТ Б] [ИМЯ ВЕДУЩЕГО СЕРВИС], [АДРЕС].
- **What data.** Your name and phone, the business name and kind of service; e-mail, comment and links if you gave them.
- **Why.** To check the business, contact you and connect it.
- **Where and with whom.** In Sweden, Supabase and Vercel; in the USA, GitHub: the nightly copy of the database, encrypted. The laws of those countries apply there.
- **For how long.** One year after the decision on the application or its last change, then your name, phone, e-mail, comment and links in it are erased. Earlier if you ask.
- **How to withdraw.** Write to osorovadahan04@gmail.com and we will delete the application. If the business is already connected, its data is kept under the agreement.
- **If you do not agree.** We cannot connect the business: we have no other database. We will answer your questions without an application.

### 5. Lines without a tick box

No consent is needed here: the person asks to be booked, and the law treats an unnecessary consent as invalid. But we must say what will happen to the data.

| Where | Text |
| --- | --- |
| Under the sign-in buttons [Д4] | “By continuing, you accept the [terms](TERMS_DRAFT.md). What we do with data is described in the [policy](PRIVACY_DRAFT.md). You can use Kelchi from the age of 14” |
| Above the button for a booking without an account [Д4] | “By booking, you accept the [terms](TERMS_DRAFT.md). What we do with data is described in the [policy](PRIVACY_DRAFT.md). Under 14? Ask your parents to book for you” |
| Under the phone field | “The business will see the number: it will use it to contact you about the booking and may ask for a review after the visit. Advertising only with your consent” |
| When booking another adult | “The business will see the name. Tell this person that you booked them through Kelchi” |
| The bot's first message in WhatsApp and Telegram [Д1] [Д6] | “Hello! This is Kelchi's AI, it will help you book. Messages and the booking are processed abroad: {link}. Press “I consent” and we will start” |
| The bot's request for a number in Telegram [Д7] | “To book you, the business needs your number. Press “Share my number” below. The number will be kept in your booking, in the Kelchi database in Sweden” |
| Search by phrase on the home page | “AI finds the places. Your name and phone are not needed here. A booking appears only when you confirm it” |

### 6. Staff note: booking a client who asks in person or by phone

For the owner, the administrator and the master.

**Say this before you enter the name:** “I will book you in Kelchi, the program where we keep our bookings. Your name and phone are stored on a server in Sweden. Is that all right?”

- **The client agrees.** Enter the name and phone and nothing else.
- **The client does not agree.** The owner chooses “No client”. An administrator writes “Guest” instead of the name and leaves the phone empty. In the queue choose “Walk-in client”. The time will be held, but the name and phone will not get into Kelchi. A master cannot book without a phone: they ask the owner or an administrator.
- **A child under 14.** Talk to the parent. Enter the child's name and the parent's phone.
- **The easiest way** is to give the client the business's link or QR code: they will book and read everything themselves.
- **Add to the client list without a booking** only if the person said yes.
- **Do not enter** health, allergies, pregnancy, ethnicity, religion, a child's age, address, passport.
- **Do not promise or send advertising** if the person has not agreed to it.
- **The client asks to see or erase their data.** Pass the request to the owner the same day: it must be answered within 7 working days.

**Line next to the name field:** “Tell the client that data is stored in Kelchi, in Sweden. If they do not agree, book them without a name and phone”

**Mark when adding to the client list:** “The client knows that their data is stored in Kelchi, in Sweden, and agrees”

**Mark when loading a file:** “These are my clients. Within 7 working days I will tell them that I keep them in Kelchi and that data is stored in Sweden”

---

## Для команды (не публикуется)

Здесь только то, что нужно сделать, чтобы галочки появились. Разбор по статьям закона и вопросы юристу лежат отдельно, у владельца.

### Как должны работать галочки

Всё это нужно сделать: сегодня в продукте таких галочек нет.

1. Ни одна не стоит заранее. Каждая — отдельно от условий и от других галочек.
2. Кнопка без нужной галочки не молчит, а объясняет, как записаться напрямую.
3. Первую галочку спрашиваем один раз. Снова — только если поменялись страна, получатель или цель.
4. Тем, у кого аккаунт уже есть, показываем её при следующем входе на сайт или в приложение. Пока её нет, можно смотреть и отменять свои записи и удалить аккаунт, но не записываться.
5. Рекламная галочка никогда не стоит рядом с кнопкой «Записаться».
6. Отозвать согласие не труднее, чем дать: один экран «Согласия» в профиле.
7. Ребёнка до 14 лет чат с ИИ не записывает, а даёт ссылку на обычную запись. Иначе имя ребёнка уйдёт в модель раньше, чем родитель согласится.
8. Напоминания о повторном визите выключены, пока человек сам их не включит.

### Журнал согласий

Готовый образец — принятие оферты бизнесом, `billing_offer_acceptances` в [миграции тарифов](../../supabase/migrations/20261203090000_billing_tariffs.sql): кто, какой бизнес, версия, время, IP-адрес, браузер. Для согласий нужно вот что:

| Поле | Зачем |
| --- | --- |
| Кто: аккаунт, а у гостя — его запись и необратимый ключ номера | Показать, что согласился именно этот человек. Сам номер в журнале не нужен |
| Какое согласие: заграница, реклама, ребёнок, заявка бизнеса; отдельной строкой — принятые условия и отметка сотрудника | Каждая цель — отдельно |
| Дано или отозвано | Отзыв — новая строка, старая не меняется |
| Версия и язык текста | Знать, что именно человек прочитал. Тексты прошлых версий хранить рядом |
| Где: сайт, приложение, WhatsApp, Telegram; какой экран | Восстановить, как это выглядело |
| Когда: время сервера | Согласие должно быть раньше передачи |
| IP-адрес, браузер или версия приложения | Как в `billing_offer_acceptances` |
| Кто отметил: сам человек, родитель или сотрудник | Для ребёнка и для отметок сотрудника из раздела 6 |

Строки только добавляются. Пишет их сервер, а не браузер. Из строки должен собираться документ: полный текст этой версии, имя из аккаунта или записи, дата и место. Хранить — пока согласие действует и ещё 3 года. Удаление аккаунта журнал не стирает: об этом сказано в разделе 8 [политики](PRIVACY_DRAFT.md). Свои согласия человек видит в профиле и может сохранить.

### Где появится каждая галочка

«Галочка 1» — раздел 1 (заграница), «галочка 2» — раздел 2 (реклама), «галочка 3» — раздел 3 (ребёнок).

| Место | Где в коде | Что показать |
| --- | --- | --- |
| Вход | `auth.signIn.legal`: [сайт](../../apps/web/src/app/auth/sign-in/SignInPageView.tsx), [приложение](../../apps/mobile/src/screens/auth/SignInScreen.tsx) | Галочка 1 над кнопками входа, под ними — первая строка раздела 5. На одном устройстве — один раз |
| Аккаунт уже есть | Новое окно | Галочка 1 при следующем входе (правило 4 выше) |
| Запись без аккаунта (только сайт) | [Окно гостя](../../apps/web/src/app/b/[slug]/components/GuestBookingModal.tsx), перед ним — [выбор, войти или нет](../../apps/web/src/app/b/[slug]/components/AuthChoiceModal.tsx) | Галочка 1 и две строки раздела 5: над кнопкой и под полем телефона. Ссылки на условия и политику |
| Последний шаг записи | [Сайт](../../apps/web/src/app/b/[slug]/flow/ReviewStep.tsx), [приложение](../../apps/mobile/src/screens/booking/BookingStep6Confirm.tsx) | Новая строка под телефоном. У «Другого человека» — вопрос о возрасте, потом галочка 3 или строка о взрослом |
| Чат на странице бизнеса | `clientChat.smallPrint`: [сайт](../../apps/web/src/app/b/[slug]/chat/ClientBookingChat.tsx), [приложение](../../apps/mobile/src/screens/business/chat/ClientBookingChat.tsx) | Галочка 1 над полем сообщения, если человек её ещё не ставил. Рядом — ссылка на условия. Правило 7 о детях |
| Поиск по фразе на главной | `home.phrase.text`: [сайт](../../apps/web/src/app/_components/home/PhrasePlate.tsx), [приложение](../../apps/mobile/src/screens/home/PhrasePlate.tsx) | Последняя строка раздела 5 |
| Микрофон в поиске на главной | [Сайт](../../apps/web/src/app/_components/home/HomeSearchField.tsx), [приложение](../../apps/mobile/src/screens/home/HomeSearchField.tsx) | Галочка 1 при первом нажатии, если человек её ещё не ставил |
| WhatsApp | `server.whatsAppAssistant.welcome` в [словаре](../../apps/web/src/app/_components/i18n/dictionaries/serverWhatsAppAssistant.ru.ts) | Первое сообщение из раздела 5 с кнопкой «Даю согласие» |
| Telegram | `server.telegramAssistant.intro`, `.welcome` и `.contact.ask` в [словаре](../../apps/web/src/app/_components/i18n/dictionaries/serverTelegramAssistant.ru.ts) | То же и новая просьба о номере |
| Напоминания гостю в Telegram | [GuestKeepBooking.tsx](../../apps/web/src/app/booking/[id]/GuestKeepBooking.tsx) | Ничего: гость уже поставил галочку 1, Telegram в её списке есть |
| Живая очередь со страницы бизнеса | [Сайт](../../apps/web/src/app/b/[slug]/queue/QueueJoinForm.tsx), [приложение](../../apps/mobile/src/screens/queue/QueueJoinScreen.tsx) | Очередь — только после входа, галочка 1 уже есть. Меняется строка под телефоном |
| Планшет ресепшена | На планшете — [DoorScreen.tsx](../../apps/web/src/app/reception/DoorScreen.tsx); на телефоне — [PhoneClient.tsx](../../apps/web/src/app/q/[code]/PhoneClient.tsx) и [DeskPhoneScreen.tsx](../../apps/mobile/src/screens/reception/DeskPhoneScreen.tsx) | Галочка 1 — на телефоне, при входе. На планшете — ничего: согласие даёт сам человек на своём телефоне |
| Заявка бизнеса | `business.apply.consent`: [сайт](../../apps/web/src/app/business/apply/BusinessApplicationForm.tsx); `parity.apply.consent`: [приложение](../../apps/mobile/src/screens/apply/BusinessApplicationForm.tsx) | Строка и галочка из раздела 4 |
| Оферта при выборе тарифа | `billing.offer.accept` | Не менять: галочка есть, принятие записывается |
| Сотрудник записывает клиента | Владелец: [сайт](../../apps/web/src/app/dashboard/bookings/components/QuickDeskClientSection.tsx), [приложение](../../apps/mobile/src/screens/manage/bookings/QuickDeskTab.tsx); [администратор](../../apps/web/src/app/administrator/new/DeskNewBookingClient.tsx); мастер: [сайт](../../apps/web/src/app/staff/bookings/CreateBookingForm.tsx), [приложение](../../apps/mobile/src/screens/StaffCreateBookingScreen.tsx) | Строка у поля имени из раздела 6. Выбор «Без клиента» — ещё администратору и мастеру |
| Сотрудник ставит в очередь | [Сайт](../../apps/web/src/app/dashboard/bookings/components/WalkInQueueAddForm.tsx), [приложение](../../apps/mobile/src/screens/queue/AddToQueueSheet.tsx) | Та же строка. Выбор «Клиент в зале» уже есть |
| Мастер принимает клиента без записи | «Принять клиента»: [сайт](../../apps/web/src/app/staff/components/TakeClientForm.tsx), [приложение](../../apps/mobile/src/screens/queue/TakeClientSheet.tsx) | Строка у поля имени из раздела 6. Имя и телефон не обязательны |
| QR визита | [Сайт](../../apps/web/src/app/v/[token]/page.tsx): человек сам сохраняет визит в свой аккаунт | Ничего: визит сохраняют только после входа, галочка 1 уже есть. На странице сказано, что увидит заведение |
| Добавить в список клиентов | [Сайт](../../apps/web/src/app/dashboard/clients/ClientsPageClient.tsx), [приложение](../../apps/mobile/src/screens/manage/clients/ClientAddSheet.tsx), [администратор](../../apps/web/src/app/administrator/DeskAddClient.tsx) | Отметка из раздела 6. Без неё клиент не добавляется |
| Клиенты из файла | [Сайт](../../apps/web/src/app/dashboard/clients/ClientsImportDialog.tsx), [приложение](../../apps/mobile/src/screens/manage/clients/ClientsImportSheet.tsx) | Отметка из раздела 6 |
| Готовая запись | [BookingSuccess.tsx](../../apps/web/src/app/booking/[id]/BookingSuccess.tsx), [BookingDoneScreen.tsx](../../apps/mobile/src/screens/booking/BookingDoneScreen.tsx) | Галочка 2, только тем, кто вошёл |
| Профиль: напоминания | [Сайт](../../apps/web/src/app/_components/returnReminders/ReturnRemindersProfileSwitch.tsx), [приложение](../../apps/mobile/src/screens/profile/ReturnRemindersSwitch.tsx) | Выключено, пока человек сам не включит; рядом — текст раздела 2 |
| Профиль: согласия | Новый раздел: [сайт](../../apps/web/src/app/cabinet/profile/ProfilePageClient.tsx), [приложение](../../apps/mobile/src/screens/ProfileScreen.tsx) | «Согласия»: какое, когда дано, текст, «Отозвать», «Сохранить» |

Тем, кого сотрудник записывает на визит со слов, галочка не нужна: их предупреждают словами, памятка — в разделе 6. Поставить галочку 1 вместо клиента сотрудник не может: согласие даёт сам человек.

### Источники в коде

[Запись для другого человека](../../supabase/migrations/20261231380000_booking_for_other.sql): имя хранится в самой записи и стирается вместе с аккаунтом. [Напоминания о повторном визите](../RETURN_REMINDERS.md): каналы и частота. [Чат записи](../assistant/ASSISTANT.md): гость без аккаунта, запись для другого человека. [Распознавание речи](../../apps/web/src/lib/speech/voiceHttpService.ts). [Заявка бизнеса](../../apps/web/src/lib/businessApplicationService.ts). [Кто ставит в очередь](../WALK_IN_QUEUE.md). [Администратор](../ADMINISTRATOR.md). [Планшет ресепшена](../RECEPTION_DESK.md).
