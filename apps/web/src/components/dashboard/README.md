# Dashboard UI Kit

Единый UI-кит для операторских компонентов дашборда.

## Компоненты

### ShiftCard
Карточка смены с возможностью раскрытия.

```tsx
import { ShiftCard } from '@/components/dashboard';

<ShiftCard
    shiftDate="2024-01-01"
    status="open"
    totalAmount={5000}
    clientCount={5}
    openedAt="10:00"
>
    {/* Дополнительный контент при раскрытии */}
</ShiftCard>
```

### StatusPanel
Панель статуса с заголовком и действиями.

```tsx
import { StatusPanel, StatusItem } from '@/components/dashboard';

<StatusPanel
    title="Статус на сегодня/завтра"
    loading={false}
    actions={<button>Действие</button>}
>
    <div className="grid grid-cols-2 gap-4">
        <StatusItem
            label="Сегодня"
            value="10 записей"
            subtitle="5 свободных слотов"
        />
        <StatusItem
            label="Завтра"
            value="8 записей"
        />
    </div>
</StatusPanel>
```

### FilterPanel
Панель фильтров с поиском и дополнительными фильтрами.

```tsx
import { FilterPanel, FilterSelect } from '@/components/dashboard';

<FilterPanel
    searchPlaceholder="Поиск..."
    searchValue={searchQuery}
    onSearchChange={setSearchQuery}
    filters={
        <FilterSelect
            value={filterValue}
            onChange={setFilterValue}
            options={[
                { value: 'all', label: 'Все' },
                { value: 'active', label: 'Активные' },
            ]}
        />
    }
    actions={<button>Действие</button>}
/>
```

### ConfirmDialog
Модальное окно подтверждения.

```tsx
import { ConfirmDialog } from '@/components/dashboard';

<ConfirmDialog
    isOpen={isOpen}
    title="Подтверждение"
    message="Вы уверены, что хотите выполнить это действие?"
    confirmLabel="Подтвердить"
    cancelLabel="Отмена"
    variant="danger"
    onConfirm={handleConfirm}
    onCancel={handleCancel}
/>
```

## Токены

Все компоненты используют единые токены из `tokens.ts`:

- `spacing` - отступы
- `sizes` - размеры компонентов, иконок, текста
- `shiftStatusColors` - цвета статусов смен
- `statusIcons` - иконки статусов

```tsx
import { spacing, sizes, shiftStatusColors } from '@/components/dashboard/tokens';
```

## Использование

Все компоненты экспортируются из `@/components/dashboard`:

```tsx
import {
    ShiftCard,
    StatusPanel,
    StatusItem,
    FilterPanel,
    FilterSelect,
    ConfirmDialog,
    spacing,
    sizes,
} from '@/components/dashboard';
```

