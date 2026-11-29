# Infergate Media

Коннектор даёт вашему AI-агенту то, чего у языковых моделей нет: он рисует картинки, снимает видео, озвучивает текст, пишет музыку, расшифровывает аудио и ищет по смыслу в ваших документах. Все модели работают через один ключ [Infergate](https://infergate.ru), а оплата идёт с рублёвого баланса.

Коннектор работает по открытому протоколу MCP (Model Context Protocol) и подключается к Claude Desktop, Claude Code, Codex, Cursor, VS Code, Hermes и другим агентам с поддержкой MCP.

## Что умеет

| Инструмент | Что делает |
| --- | --- |
| `generate_image` | Генерирует картинки (FLUX, Recraft, Nano Banana, GPT-Image и другие) и сохраняет их в папку |
| `generate_video`, `check_video` | Генерирует видео (Veo, Kling, Seedance, Grok Imagine и другие) и скачивает MP4 |
| `generate_speech` | Озвучивает текст (ElevenLabs, Fish Audio и другие) и сохраняет MP3 |
| `generate_music` | Пишет музыку по описанию (Google Lyria) и сохраняет аудиофайл |
| `transcribe_audio` | Расшифровывает аудио в текст, по желанию с таймкодами |
| `index_documents`, `search_documents` | Индексирует папку с документами и находит в ней фрагменты по смыслу |
| `list_models`, `list_image_models`, `list_video_models` | Показывает доступные модели и цены в рублях |

Готовые файлы сохраняются на ваш компьютер, по умолчанию в папку `Infergate-media` в домашней папке.

## Что понадобится

- **Ключ Infergate.** Зарегистрируйтесь на [infergate.ru](https://infergate.ru), откройте в личном кабинете раздел «API-ключи» и создайте ключ. Ключ показывается один раз, сразу скопируйте его.
- **Баланс.** Каждая генерация платная, цены есть в [каталоге моделей](https://infergate.ru/models). Для первых проб хватит 100–300 ₽.
- **Node.js 20 или новее.** Для расширения Claude Desktop Node.js не нужен. Проверить, установлен ли Node.js, можно командой `node -v` в терминале, а скачать — на [nodejs.org](https://nodejs.org).

## Подключение

Во всех инструкциях ниже замените `sk-...` на свой ключ.

### Расширение для Claude Desktop

Это самый простой способ, Node.js ставить не нужно.

1. Скачайте файл `infergate-media-X.Y.Z.mcpb` из последнего [релиза](https://github.com/alvec7/infergate-media/releases/latest).
2. Откройте его двойным кликом или перетащите в Claude Desktop → Settings → Extensions.
3. Нажмите Install, вставьте ключ в поле «API-ключ Infergate» и при желании выберите папку для результатов.

Расширение работает и в Claude Desktop, и в режиме Cowork.

### Claude Desktop через файл настроек

Откройте Claude Desktop → Settings → Developer → Edit Config и добавьте блок в `mcpServers`:

```json
{
  "mcpServers": {
    "infergate-media": {
      "command": "npx",
      "args": ["-y", "@infergate/media"],
      "env": {
        "INFERGATE_API_KEY": "sk-..."
      }
    }
  }
}
```

После этого полностью закройте Claude (на Mac — Cmd+Q) и откройте снова.

### Claude Code

```bash
claude mcp add infergate-media -e INFERGATE_API_KEY=sk-... -- npx -y @infergate/media
```

### Codex

Одной командой:

```bash
codex mcp add infergate-media --env INFERGATE_API_KEY=sk-... -- npx -y @infergate/media
```

Или добавьте в `~/.codex/config.toml`:

```toml
[mcp_servers.infergate-media]
command = "npx"
args = ["-y", "@infergate/media"]
env = { INFERGATE_API_KEY = "sk-..." }
```

### Cursor

Откройте Cursor → Settings → MCP → Add new MCP server или добавьте в `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "infergate-media": {
      "command": "npx",
      "args": ["-y", "@infergate/media"],
      "env": {
        "INFERGATE_API_KEY": "sk-..."
      }
    }
  }
}
```

### VS Code

Добавьте в `.vscode/mcp.json` проекта. VS Code сам спросит ключ при первом запуске и сохранит его в защищённом хранилище:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "infergate-media-key",
      "description": "API-ключ Infergate",
      "password": true
    }
  ],
  "servers": {
    "infergate-media": {
      "command": "npx",
      "args": ["-y", "@infergate/media"],
      "env": {
        "INFERGATE_API_KEY": "${input:infergate-media-key}"
      }
    }
  }
}
```

### Hermes

Добавьте в `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  infergate-media:
    command: "npx"
    args: ["-y", "@infergate/media"]
    env:
      INFERGATE_API_KEY: "sk-..."
```

### OpenClaw и другие агенты

Подойдёт любой агент, который умеет запускать MCP-серверы через stdio. В его настройках укажите команду `npx`, аргументы `-y @infergate/media` и переменную окружения `INFERGATE_API_KEY` со значением вашего ключа.

## Настройки

| Переменная | Обязательна | Что задаёт |
| --- | --- | --- |
| `INFERGATE_API_KEY` | да | Ваш ключ Infergate |
| `INFERGATE_OUTPUT_DIR` | нет | Папка для готовых файлов. По умолчанию `~/Infergate-media` |
| `INFERGATE_BASE_URL` | нет | Адрес API. По умолчанию `https://infergate.ru/api/v1`, менять не нужно |

## Примеры запросов к агенту

- «Покажи модели для генерации видео в Infergate и их цены»
- «Нарисуй акварельную лису в снежном лесу моделью recraft/recraft-v4.1-flash»
- «Сделай видео на 5 секунд: бумажный журавлик машет крыльями, модель x-ai/grok-imagine-video-1.5-lite»
- «Озвучь этот абзац моделью elevenlabs/eleven-multilingual-v2, голос sarah»
- «Напиши спокойный инструментальный лоу-фай трек на 30 секунд для ролика про кофейню»
- «Расшифруй запись planerka.m4a с таймкодами и сделай протокол с задачами»
- «Проиндексируй папку „База знаний“ и найди, кто согласует отпуск»

## Цены

Каждый вызов, который генерирует или распознаёт контент, списывает деньги с баланса Infergate по ценам [каталога](https://infergate.ru/models). Просмотр списка моделей бесплатный. Чтобы контролировать расходы, создайте для агента отдельный ключ и поставьте на него лимит в личном кабинете.

## Безопасность и данные

- Ключ передаётся только на адрес API Infergate. На другие адреса коннектор его не отправляет.
- Если вы вписываете ключ в файл настроек агента, он хранится там открытым текстом. Расширение Claude Desktop и VS Code хранят ключ в защищённом хранилище.
- Тексты, аудио и документы, которые вы отправляете на генерацию, распознавание или индексацию, уходят провайдеру выбранной модели. Не отправляйте данные, которые нельзя передавать третьим лицам.
- Поисковый индекс хранится у вас на компьютере, в файле `.infergate-index.json` в папке с документами.

## Частые проблемы

| Симптом | Что сделать |
| --- | --- |
| Агент не видит инструменты Infergate Media | Полностью перезапустите агента. Проверьте, что Node.js установлен: `node -v` должен показать версию 20 или новее |
| Windows: ошибка запуска `npx` | Укажите команду `cmd` и аргументы `/c npx -y @infergate/media` |
| «Не задан API-ключ Infergate» | Ключ не дошёл до коннектора: проверьте переменную `INFERGATE_API_KEY` в настройках агента |
| Ошибка 401 | Ключ неверный или отключён. Создайте новый в личном кабинете |
| Ошибка 402 | Не хватает баланса или лимита ключа |
| «Unknown voice» при озвучке | Голос не подходит к модели. Для ElevenLabs используйте имена строчными буквами, например `sarah` или `george` |
| Видео не успело сгенерироваться | Это нормально: агент получит номер задачи и проверит её позже через `check_video`. Повторная проверка бесплатна |
| Файл для расшифровки больше 25 МБ | Сожмите его в mp3 моно 32–64 кбит/с или разрежьте на части |

Не нашли решение — напишите в [Issues](https://github.com/alvec7/infergate-media/issues).

## Для разработчиков

```bash
npm install
npm test              # проверка: сервер запускается и отдаёт все инструменты
npm run build:mcpb    # сборка расширения для Claude Desktop в dist/
```

Сервер написан на Node.js, зависимости — только `@modelcontextprotocol/sdk` и `zod`. Документация API Infergate: [infergate.ru/docs](https://infergate.ru/docs).

## Лицензия

MIT
