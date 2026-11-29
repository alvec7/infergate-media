# История изменений

## 1.0.0 — первая публичная версия

- Пакет `@infergate/media`, команда запуска `npx -y @infergate/media`.
- Картинки: `generate_image`, `list_image_models`.
- Видео: `generate_video`, `check_video`, `list_video_models`.
- Озвучка текста: `generate_speech` (для ElevenLabs по умолчанию голос `sarah`).
- Музыка: `generate_music` (Google Lyria, потоковый режим).
- Расшифровка аудио: `transcribe_audio`, с таймкодами по желанию.
- Поиск по документам: `index_documents`, `search_documents` (эмбеддинги + реранкинг).
- Каталог моделей: `list_models`.
- Ключ отправляется только на адрес API Infergate.
- Расширение Claude Desktop (`.mcpb`) с иконкой Infergate и ссылкой на политику конфиденциальности.
