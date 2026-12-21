# Начать за 10 минут

Kezek — онлайн-запись в салоны и управление ими (Кыргызстан): клиент записывается на сайте, в приложении или в чате; бизнес ведёт записи, график, мастеров, финансы и отзывы. Прод: https://kezek.vercel.app. Что работает и чего ждём — [состояние проекта](PROJECT_STATUS.md).

## Карта репозитория

| Папка | Что там |
| --- | --- |
| `apps/web` | Сайт и API на Next.js (App Router): страницы в `src/app`, маршруты API в `src/app/api`, логика в `src/lib` |
| `apps/mobile` | Приложение Expo / React Native для клиента, мастера и владельца |
| `packages/core-domain` | Правила записи, финансов и графика, общие для сайта и приложения |
| `packages/shared-client` | Общие типы и клиентские утилиты (запросы, прокси Supabase, рейтинги) |
| `supabase/migrations` | Схема базы: baseline прода и миграции по порядку префикса |
| `supabase/generated` | Сгенерированные каталог и тела SQL-функций всей цепочки (не править руками) |
| `scripts` | Проверки, генераторы, изолированные SQL-тесты (`test-*-isolated.*`) |
| `docs` | Справочники; индекс — [docs/README.md](README.md) |

## Пять команд

Нужны Node, pnpm 10.28.0 и Docker ([запуск проекта](../GETTING_STARTED.md)).

```bash
pnpm install --frozen-lockfile   # зависимости всего монорепозитория
pnpm db:start:check              # локальный Supabase: baseline, миграции, seed
pnpm -C apps/web dev             # сайт на http://localhost:3000
pnpm -C apps/mobile start        # приложение (Expo)
pnpm typecheck && pnpm lint      # то же, что первым делом проверяет CI
```

Тесты: затронутые наборы jest (`pnpm -C apps/web exec jest <путь>`), SQL-проверки и e2e — [руководство по проверкам](../TESTING_GUIDE.md). Полные прогоны делает CI.

## Перед первым изменением

1. Прочитать [CONTRIBUTING](../CONTRIBUTING.md): окончания строк, i18n на трёх языках, контракты API, порядок миграций, правило копирования SQL-функций.
2. Найти задачу: ошибка — [BUGS](BUGS.md), доработка — [аудит](AUDIT_2026-12-21.md).
3. Миграции на прод и откат — [APPLY_MIGRATIONS](../supabase/APPLY_MIGRATIONS.md); выкатка, откат и сбои — [руководства](RUNBOOKS.md); кроны и лимиты — [эксплуатация](OPERATIONS.md).
