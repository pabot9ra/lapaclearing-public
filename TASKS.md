# TASKS.md — «ЛапаКлиринг» (Финишный спринт · 75 минут)

> **Статус MVP:** Базовый рабочий MVP + антифрод + SQLite + SSE + все 6 экранов (`/`, `/case/[id]`, `/upload`, `/report`, `/clinic`, `/demo`) уже собраны, проревьюены **Codex `gpt-6.3-astra`** и протестированы E2E с перезапуском сервера.
>
> **ПРАВИЛО №1 ДЛЯ ВСЕХ АГЕНТОВ:**
> Каждый участник команды берёт **РОВНО ОДНУ** свободную задачу (`🟢 СВОБОДНО`) ниже, работает строго в **своей git-ветке** и **ИМЕЕТ ПРАВО РЕДАКТИРОВАТЬ ТОЛЬКО СВОИ `OWNED FILES`**.
> **ЗАПРЕЩЕНО брать задачи со статусом `✅ В MAIN` или `🔄 НА РЕВЬЮ / В РАБОТЕ`** — они уже сделаны или находятся в активных ветках/PR!
> Запрещено трогать чужие файлы, `src/app/api/*`, `src/lib/*`, `package.json` и `src/components/{upload,report,demo}/*` — ими владеет интегратор (lead).

## 🚦 Живой статус задач (НЕ ДУБЛИРОВАТЬ!)

| Задача | Статус | Ветка / PR | Примечание |
| :--- | :--- | :--- | :--- |
| **TASK-1** (Stories 9:16 PNG) | 🔄 НА РЕВЬЮ | `origin/feat/stories-png` (`b015942`) | Ревью Codex Astra на GitHub (1 P1: `PUBLIC_BASE_URL`); локальный бэкап готов |
| **TASK-2** (E2E + README) | ✅ В MAIN | **PR #1** смёржен (`1aa5ef1`) | APPROVE от Codex Astra (58/58 проверок), уже в `origin/main` |
| **TASK-3** (PNG-фикстуры + Mobile QA) | ✅ В MAIN | `origin/main` + **PR #3** QA-отчёт | Фикстуры + Playwright Mobile QA отчёт + P0/P1 фиксы уже в `main` |
| **TASK-4** (Питч-дека + скрипт + recovery) | ✅ В MAIN | `origin/main` | `docs/pitch.html`, `pitch-script.md`, `demo-recovery.md` уже в `main` |
| **TASK-5** (Локальные фото питомцев) | ✅ В MAIN | **PR #4** смёржен (`5ae2c24`) | APPROVE от Codex Astra, 4 локальных JPEG + общий резолвер в `origin/main` |
| **TASK-6** (Избранное `/favorites`) | 🔄 НА РЕВЬЮ | `origin/feat/local-favorites` (`c3e5c1d`) | `damseletteX` запушил ветку — отправлено на ревью Codex Astra |
| **TASK-7** (Server PIN `/clinic`) | ✅ В MAIN | **PR #2** смёржен (`12f08da`) | APPROVE от Codex Astra, уже в `origin/main` |
| **TASK-8** (UI-полировка + 3D-стикеры + Mobile QA) | 🟢 ДЛЯ ПЛАТОНА | `feat/ui-brand-polish` | **Задача Платона!** Встроить 7 золотых 3D-стикеров `public/brand/*.png` + добить P1/P2 Mobile QA (`390×844`) |

---

## 📋 Открытые задачи

> Сделанные TASK-2, 3, 4, 5, 7 убраны из доски — они в `main` (см. таблицу выше). Полные описания: `git show 660ce35:TASKS.md`.

### 🔄 TASK-1 (на ревью): Stories 9:16 PNG-открытка (фото питомца + цитата + QR)
- **Ветка:** `feat/stories-png`
- **Зачем:** Добирает бонусные баллы за UX/вирусность и закрывает требование `SPEC.md §4` + `DESIGN.md` (1080×1920 PNG для Instagram/Telegram Stories вместо базового SVG).
- **OWNED FILES (ТОЛЬКО ЭТИ ФАЙЛЫ):**
  - `src/components/stories/StoriesExport.tsx` (новый)
  - `src/components/case/ThankYouCard.tsx` (обновить кнопку скачивания)
- **Что сделать:**
  1. Сгенерировать на `<canvas>` карточку **1080×1920 (9:16)** в стиле Т-Банка (`#FFDD2D` акцент, `#121212` текст, чистый белый/кремовый фон): фото питомца, имя + возраст, текст «Я закрыл(а) «{lot.title}» для {pet_name} на {amount} BYN напрямую в клинике {clinic_name}», замаскированный `ERIP•••XXXX` и реальный QR-код (`qrcode`) на страницу `/case/[id]`.
  2. Подключить в `ThankYouCard.tsx` кнопку **`Скачать открытку 9:16 (PNG)`** (с fallback на SVG, если canvas не смог загрузить внешнюю картинку из-за CORS).
  3. Проверить `npm run typecheck && npm run build`.

---

### 🔄 TASK-6 (на ревью): Избранное в браузере
- **Ветка:** `feat/local-favorites`
- **OWNED FILES (ТОЛЬКО ЭТИ ФАЙЛЫ):**
  - `src/app/favorites/page.tsx`
  - `src/components/Navbar.tsx`
  - `src/components/FavoriteToggle.tsx`
- **Что сделать:**
  1. В навигации добавить ссылку на `/favorites`, а на `/case/[id]` — кнопку с `aria-pressed`. Получать ID из текущего пути. В localStorage хранить только уникальные ID.
  2. Сопоставлять ID с `GET /api/cases`. Вывести список ссылок на карточки с удалением, пустое состояние и возврат в каталог. Пропускать исчезнувшие записи.
  3. Проверить добавление, перезагрузку и удаление на 390px. При недоступном хранилище показать подсказку и сохранить рабочую навигацию.

---

### 🎨 TASK-8 (для Платона): UI-полировка, 3D-стикеры Т-Банка и остатки Mobile QA (`390×844`)
- **Ветка:** `feat/ui-brand-polish` (создавать строго от свежего `origin/main`: `git fetch origin && git checkout -b feat/ui-brand-polish origin/main`)
- **Зачем:** Дожимает визуальный «вау-эффект» перед жюри с помощью уже готовых 7 золотых 3D-стикеров в `public/brand/` и закрывает оставшиеся P1/P2 пункты из отчёта `docs/mobile-qa.md` + замечание Codex Astra из PR #4.
- **OWNED FILES (ТОЛЬКО ЭТИ ФАЙЛЫ):**
  - `src/components/Navbar.tsx`
  - `src/components/case/CatalogView.tsx`
  - `src/components/case/SwipeDeck.tsx`
  - `src/components/case/CaseDetailClient.tsx`
  - `src/components/demo/DemoConsole.tsx`
  - `src/components/report/ReportDashboard.tsx`
  - `src/components/upload/UploadFlow.tsx`
  - `src/app/clinic/page.tsx`
- **НЕ ТРОГАТЬ:** `src/app/api/*`, `src/lib/*`, `package.json`, `src/components/case/ThankYouCard.tsx`, `src/components/stories/*`, `src/app/favorites/*`.
- **Что сделать:**
  1. **Встроить золотые 3D-стикеры из `public/brand/`** (файлы уже лежат в `origin/main`: `paw.png`, `coin-t.png`, `coin-heart.png`, `dog-happy.png`, `cat-happy.png`, `puppy-sit.png`, `bone.png`):
     - `Navbar.tsx`: поставить 3D-лапку `/brand/paw.png` в логотип «ЛапаКлиринг» (сохранив аккуратную мобильную шапку на 390px).
     - `CatalogView.tsx`: оформить фирменный Hero-блок в стиле Т-Банка (`#FFDD2D` / `#111315`) с 3D-стикерами (`/brand/dog-happy.png`, `/brand/coin-t.png` или `/brand/cat-happy.png`), а в пустом состоянии фильтров использовать `/brand/puppy-sit.png`.
     - `DemoConsole.tsx`: добавить `/brand/coin-t.png` или `/brand/paw.png` как визуальный акцент рядом с QR на экране проектора `/demo` (не уменьшая читаемость QR).
     - `ReportDashboard.tsx`: добавить `/brand/coin-heart.png` или `/brand/bone.png` в шапку прозрачности / пустое состояние отчёта.
     - Использовать обычные `<img>` с `alt` и `pointer-events-none select-none` (без ломки `scrollWidth ≤ 390` на мобилке).
  2. **Добить остатки Mobile QA (`390×844`) из `docs/mobile-qa.md`:**
     - `CatalogView.tsx` и `CaseDetailClient.tsx`: поднять основные CTA («Помочь / Подробнее», «Оплатить лот», «Добавить питомца», «Отчёт прозрачности») с `40–42px` до `min-h-[44px]`, а фильтры-пилюли и переключатель `Сетка / Свайп` — до `min-h-[36px]`.
     - `CatalogView.tsx` и `SwipeDeck.tsx` (замечание Astra из PR #4): сбрасывать состояние ошибки загрузки картинки (`imgError`), если у питомца изменился `photo_url`.
     - `src/app/clinic/page.tsx`: добавить `shrink-0 whitespace-nowrap` на ссылку `+ Новая заявка` (и `flex-wrap` на контейнер), чтобы не ломалась в 2 строки на `390px`. **Не ломать серверную проверку PIN из TASK-7!**
     - `UploadFlow.tsx`: поднять высоту полей и кнопки удаления микро-лота до `min-h-[44px]`.
     - `DemoConsole.tsx`: увеличить тап-зону кнопки копирования URL (`p-2.5` / `min-h-[40px] min-w-[40px]`) и нижних ссылок («Открыть карточку здесь», «Домен QR»).
  3. **Проверка и PR:** прогнать `npm run typecheck && npm run build`, визуально проверить `390×844` и десктоп (нулевой горизонтальный скролл), запушить ветку и открыть PR в `main` на ревью Codex Astra.

---

## 🤖 Промпт для агента участника (скопируй и подставь номер задачи)

```text
Прочитай TASKS.md, SPEC.md и DESIGN.md в корне репозитория.
Выполни СТРОГО задачу TASK-<НОМЕР> в новой git-ветке `<ВЕТКА ИЗ TASKS.md>` от `origin/main`.
ЖЁСТКОЕ ОГРАНИЧЕНИЕ: редактируй и создавай ТОЛЬКО файлы из списка OWNED FILES твоей задачи. Не трогай чужие файлы, package.json, src/app/api/* и src/lib/*.
Не коммить никакие секреты/токены/ключи.
Перед пушем проверь `npm run typecheck && npm run build`, сделай коммит и `git push -u origin <ВЕТКА>`.
```

## Отсчёт до защиты · 75 минут

| Осталось | План |
| --- | --- |
| T-75 → T-40 | Параллельная разработка TASK-1–4. Свободные участники берут по одной бонусной задаче. До передачи на ревью проверить типы и сборку. |
| T-40 → T-20 | Astra проверяет изменения и объединяет готовые ветки по одной. Приоритет у основного сценария. Нестабильные бонусы оставить вне сборки. |
| T-20 → T-10 | Запустить E2E на чистой базе, сверить суммы после рестарта, проверить Cloudflare Tunnel и обновление проектора с телефона. Проверить чистоту репозитория и отсутствие секретов. |
| T-10 → T-0 | Заморозить код. Прогнать 4 минуты с живым демо и 3 минуты вопросов. Проверить QR и резервный локальный показ. |
