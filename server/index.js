#!/usr/bin/env node
// Infergate Media — MCP server: images, video, speech, music, transcription and document search
// through the Infergate API (https://infergate.ru). License: MIT.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";

const PKG = createRequire(import.meta.url)("../package.json");

const BASE_URL = ((process.env.INFERGATE_BASE_URL && !process.env.INFERGATE_BASE_URL.includes("${")) ? process.env.INFERGATE_BASE_URL : "https://infergate.ru/api/v1").replace(/\/+$/, "");
const API_KEY = process.env.INFERGATE_API_KEY || "";
const OUTPUT_DIR = expandHome(process.env.INFERGATE_OUTPUT_DIR || "") || path.join(os.homedir(), "Infergate-media");
const INLINE_IMAGE_LIMIT = 900 * 1024; // bytes of raw image to also return inline to the chat

function expandHome(p) {
  if (!p) return p;
  p = p.replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, os.homedir());
  if (/\$\{[^}]*\}/.test(p)) return undefined; // unresolved placeholder from host config
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(1));
  return p;
}

class ApiError extends Error {}
const NO_KEY = "Не задан API-ключ Infergate. Создайте ключ в личном кабинете infergate.ru (раздел «API-ключи») и укажите его в настройках агента в переменной INFERGATE_API_KEY.";

async function api(method, pathname, { body, raw = false, timeoutMs = 300_000 } = {}) {
  if (!API_KEY) throw new ApiError(NO_KEY);
  const url = pathname.startsWith("http") ? pathname : `${BASE_URL}${pathname}`;
  // Never leak the key: send it only to the configured Infergate origin (scheme + host + port).
  const sameHost = new URL(url).origin === new URL(BASE_URL).origin;
  const res = await fetch(url, {
    method,
    headers: {
      ...(sameHost ? { Authorization: `Bearer ${API_KEY}` } : {}),
      "User-Agent": `infergate-media/${PKG.version}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      if (j?.error) msg += `: ${j.error.message || ""}${j.error.code ? ` (code=${j.error.code})` : ""}`;
      else msg += `: ${JSON.stringify(j).slice(0, 500)}`;
    } catch { /* non-JSON body */ }
    throw new ApiError(msg);
  }
  if (raw) return res;
  return res.json();
}

const MIME_BY_EXT = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const EXT_BY_MIME = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4" };

// Accepts http(s) URL, data: URI or a local file path; returns a URL/data URI the API accepts.
const MAX_IMAGE_REF_BYTES = 20 * 1024 * 1024;
async function toImageRef(ref) {
  if (/^(https?:|data:image\/)/i.test(ref)) return ref;
  const p = expandHome(ref);
  const mime = MIME_BY_EXT[path.extname(p).toLowerCase()];
  if (!mime) throw new ApiError(`Можно передать только картинку (png, jpg, webp, gif): ${path.basename(p)}`);
  const st = await fs.stat(p);
  if (st.size > MAX_IMAGE_REF_BYTES) throw new ApiError(`Картинка ${path.basename(p)} больше 20 МБ.`);
  const buf = await fs.readFile(p);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function slug(s, n = 40) {
  return (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, n) || "gen";
}
function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
}
async function ensureDir(d) {
  await fs.mkdir(d, { recursive: true });
  return d;
}

function text(t) {
  return { type: "text", text: t };
}
function errorResult(e) {
  return { isError: true, content: [text(`Ошибка: ${e?.message || e}`)] };
}

function fmtModels(list) {
  return list
    .map((m) => {
      const parts = [`• ${m.id}`];
      if (m.input_modalities) parts.push(`вход: ${m.input_modalities.join(",")}`);
      if (m.supported_parameters?.length) parts.push(`параметры: ${m.supported_parameters.join(", ")}`);
      if (m.media_price) parts.push(`цена: ${m.media_price.per_unit} ${m.media_price.currency}/${m.media_price.unit}`);
      else if (m.pricing && (m.pricing.prompt || m.pricing.completion))
        parts.push(`цена за 1M ток.: вход ${m.pricing.prompt ?? "—"} / выход ${m.pricing.completion ?? "—"} ${m.pricing.currency || ""}`);
      return parts.join(" | ");
    })
    .join("\n");
}

function filterModels(data, query) {
  if (!query) return data;
  const q = query.toLowerCase();
  return data.filter((m) => m.id.toLowerCase().includes(q));
}

const server = new McpServer({ name: "infergate-media", version: PKG.version });

server.registerTool(
  "list_image_models",
  {
    title: "Модели изображений Infergate",
    description: "Список моделей Infergate, которые генерируют изображения (GET /images/models), с поддерживаемыми параметрами и ценами в рублях.",
    inputSchema: { query: z.string().optional().describe("Фильтр по подстроке в id модели, например 'gemini' или 'flux'") },
    annotations: { readOnlyHint: true },
  },
  async ({ query }) => {
    try {
      const r = await api("GET", "/images/models");
      const data = filterModels(r.data || [], query);
      return { content: [text(data.length ? fmtModels(data) : "Моделей не найдено.")] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "list_video_models",
  {
    title: "Модели видео Infergate",
    description: "Список моделей Infergate, которые генерируют видео (GET /videos/models), с поддерживаемыми параметрами и ценой (₽ за секунду, если задана).",
    inputSchema: { query: z.string().optional().describe("Фильтр по подстроке в id модели, например 'veo' или 'kling'") },
    annotations: { readOnlyHint: true },
  },
  async ({ query }) => {
    try {
      const r = await api("GET", "/videos/models");
      const data = filterModels(r.data || [], query);
      return { content: [text(data.length ? fmtModels(data) : "Моделей не найдено.")] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "generate_image",
  {
    title: "Сгенерировать изображение",
    description:
      "Генерирует изображения через Infergate (POST /images), сохраняет файлы на диск и возвращает пути и стоимость. " +
      "Платный вызов — списывается с баланса Infergate. Если не знаете id модели, сначала вызовите list_image_models. " +
      "Для редактирования/генерации по образцу передайте input_images (локальные пути, URL или data: URI).",
    inputSchema: {
      model: z.string().describe("id модели, например google/gemini-2.5-flash-image"),
      prompt: z.string().describe("Текстовое описание изображения"),
      aspect_ratio: z.string().optional().describe("Например 1:1, 16:9, 9:16"),
      size: z.string().optional().describe("Например 1024x1024 (если модель поддерживает)"),
      quality: z.string().optional().describe("Например low/medium/high (если поддерживается)"),
      output_format: z.string().optional().describe("png / jpeg / webp (если поддерживается)"),
      n: z.number().int().min(1).max(10).optional().describe("Количество изображений, 1–10"),
      seed: z.number().int().optional(),
      input_images: z.array(z.string()).optional().describe("Референсы: локальные пути к файлам, http(s) URL или data: URI"),
      extra: z.record(z.string(), z.any()).optional().describe("Дополнительные поля запроса, передаются как есть"),
      output_dir: z.string().optional().describe("Куда сохранить (по умолчанию папка из настроек)"),
      filename_prefix: z.string().optional(),
    },
  },
  async (a) => {
    try {
      const body = { model: a.model, prompt: a.prompt };
      for (const k of ["aspect_ratio", "size", "quality", "output_format", "n", "seed"]) if (a[k] !== undefined) body[k] = a[k];
      if (a.input_images?.length) body.input_references = await Promise.all(a.input_images.map(toImageRef));
      Object.assign(body, a.extra || {});

      const r = await api("POST", "/images", { body });
      const dir = await ensureDir(expandHome(a.output_dir) || OUTPUT_DIR);
      const prefix = a.filename_prefix ? slug(a.filename_prefix) : slug(a.prompt);
      const ts = stamp();
      const content = [];
      const saved = [];
      let i = 0, inlineBytes = 0;
      for (const item of r.data || []) {
        i++;
        let buf, mime = item.media_type || "image/png";
        if (item.b64_json) buf = Buffer.from(item.b64_json, "base64");
        else if (item.url) {
          const res = await fetch(item.url, { signal: AbortSignal.timeout(120_000) });
          if (!res.ok) throw new ApiError(`Не удалось скачать картинку: ${res.status} ${res.statusText}`);
          buf = Buffer.from(await res.arrayBuffer());
          mime = (res.headers.get("content-type") || mime).split(";")[0].trim();
        } else continue;
        const file = path.join(dir, `${ts}_${prefix}${(r.data.length > 1) ? `_${i}` : ""}.${EXT_BY_MIME[mime] || "png"}`);
        await fs.writeFile(file, buf);
        saved.push(file);
        mime = String(mime).split(";")[0].trim();
        if (inlineBytes + buf.length <= INLINE_IMAGE_LIMIT) {
          inlineBytes += buf.length;
          content.push({ type: "image", data: buf.toString("base64"), mimeType: mime });
        }
      }
      const u = r.usage || {};
      const summary = [
        saved.length ? `Сохранено ${saved.length} файл(ов):\n${saved.join("\n")}` : "API не вернул изображений.",
        u.cost !== undefined ? `Стоимость (usage.cost): ${u.cost}` : null,
        u.total_tokens !== undefined ? `Токены: ${u.total_tokens}` : null,
      ].filter(Boolean).join("\n");
      return { content: [text(summary), ...content] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "list_models",
  {
    title: "Каталог моделей Infergate",
    description:
      "Полный каталог моделей Infergate (GET /models) с фильтрами. Полезно, чтобы найти модели синтеза речи (output_modality='audio' или query='tts'), транскрибации и т. п.",
    inputSchema: {
      query: z.string().optional().describe("Подстрока в id модели, например 'tts', 'fish', 'eleven'"),
      output_modality: z.string().optional().describe("Фильтр по выходной модальности: audio, image, video, text"),
      input_modality: z.string().optional().describe("Фильтр по входной модальности: audio, image, text…"),
      limit: z.number().int().min(1).max(500).optional().describe("Максимум строк (по умолчанию 100)"),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ query, output_modality, input_modality, limit }) => {
    try {
      const r = await api("GET", "/models");
      let data = filterModels(r.data || [], query);
      const mods = (m, key) => m[key] || m.architecture?.[key] || [];
      if (output_modality) data = data.filter((m) => mods(m, "output_modalities").includes(output_modality));
      if (input_modality) data = data.filter((m) => mods(m, "input_modalities").includes(input_modality));
      const total = data.length;
      data = data.slice(0, limit ?? 100);
      const lines = data.map((m) => {
        const o = mods(m, "output_modalities"), i = mods(m, "input_modalities");
        const p = m.media_price ? ` | цена: ${m.media_price.per_unit} ${m.media_price.currency}/${m.media_price.unit}` : "";
        return `• ${m.id}${m.kind ? ` [${m.kind}]` : ""}${i.length ? ` | вход: ${i.join(",")}` : ""}${o.length ? ` | выход: ${o.join(",")}` : ""}${p}`;
      });
      return { content: [text(lines.length ? `${lines.join("\n")}${total > data.length ? `\n… ещё ${total - data.length}` : ""}` : "Моделей не найдено.")] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "generate_speech",
  {
    title: "Синтез речи (озвучка)",
    description:
      "Озвучивает текст через Infergate (POST /audio/speech, формат OpenAI audio.speech) и сохраняет аудиофайл (mp3 или pcm) на диск. " +
      "Платный вызов. Модели TTS ищите через list_models (query='tts' или output_modality='audio').",
    inputSchema: {
      model: z.string().describe("id TTS-модели, например fish-audio/s1"),
      input: z.string().describe("Текст для озвучки"),
      voice: z.string().optional().describe("Голос (зависит от модели). ElevenLabs — имя строчными: sarah, george; Fish Audio и OpenAI — alloy. По умолчанию подбирается сам"),
      response_format: z.enum(["mp3", "pcm"]).optional().describe("mp3 (по умолчанию) или pcm"),
      speed: z.number().optional().describe("Скорость речи, например 1.0"),
      extra: z.record(z.string(), z.any()).optional().describe("Дополнительные поля запроса, передаются как есть"),
      output_dir: z.string().optional(),
      filename_prefix: z.string().optional(),
    },
  },
  async (a) => {
    try {
      const body = { model: a.model, input: a.input, voice: a.voice || (a.model.startsWith("elevenlabs/") ? "sarah" : "alloy"), response_format: a.response_format || "mp3" };
      if (a.speed !== undefined) body.speed = a.speed;
      Object.assign(body, a.extra || {});
      const res = await api("POST", "/audio/speech", { body, raw: true });
      const buf = Buffer.from(await res.arrayBuffer());
      const ct = res.headers.get("content-type") || "";
      const ext = ct.includes("pcm") || body.response_format === "pcm" ? "pcm" : ct.includes("wav") ? "wav" : "mp3";
      const dir = await ensureDir(expandHome(a.output_dir) || OUTPUT_DIR);
      const file = path.join(dir, `${stamp()}_${a.filename_prefix ? slug(a.filename_prefix) : slug(a.input)}.${ext}`);
      await fs.writeFile(file, buf);
      return {
        content: [text(`Аудио сохранено: ${file} (${(buf.length / 1024).toFixed(0)} КБ, ${ct || "тип не указан"})` + (ext === "pcm" ? "\nPCM без заголовка: обычно 24 кГц, 16 бит, моно." : ""))],
      };
    } catch (e) {
      return errorResult(e);
    }
  }
);

const AUDIO_MIME = { ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".webm": "audio/webm", ".flac": "audio/flac", ".mpeg": "audio/mpeg", ".mpga": "audio/mpeg" };
const MAX_TRANSCRIBE_BYTES = 25 * 1024 * 1024;

function fmtTime(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:` : "") + `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

server.registerTool(
  "transcribe_audio",
  {
    title: "Расшифровка аудио (транскрибация)",
    description:
      "Распознаёт речь в аудиофайле через Infergate (POST /audio/transcriptions) и сохраняет текст рядом с файлом (.txt). " +
      "Платный вызов, оплата по длительности. Лимит файла — 25 МБ: длинные записи заранее сожмите в mp3 моно 32–64 кбит/с или разрежьте на части. " +
      "Модели: openai/whisper-1, openai/gpt-4o-mini-transcribe, elevenlabs/scribe-v2, assemblyai/universal-3-5-pro, microsoft/mai-transcribe-2 и др.",
    inputSchema: {
      file_path: z.string().describe("Путь к аудиофайлу на компьютере (mp3, m4a, wav, ogg/opus, webm, flac)"),
      model: z.string().optional().describe("id модели распознавания (по умолчанию openai/whisper-1)"),
      language: z.string().optional().describe("Код языка, например ru или en — повышает точность"),
      timestamps: z.boolean().optional().describe("true — вернуть текст с таймкодами по сегментам (verbose_json)"),
      output_dir: z.string().optional().describe("Куда сохранить .txt (по умолчанию рядом с аудио)"),
    },
  },
  async (a) => {
    try {
      const p = expandHome(a.file_path);
      const st = await fs.stat(p);
      if (st.size > MAX_TRANSCRIBE_BYTES)
        throw new ApiError(`Файл ${(st.size / 1048576).toFixed(1)} МБ больше лимита 25 МБ. Сожмите в mp3 моно 32–64 кбит/с или разрежьте на части и расшифруйте по очереди.`);
      const buf = await fs.readFile(p);
      const ext = path.extname(p).toLowerCase();
      const form = new FormData();
      form.append("model", a.model || "openai/whisper-1");
      form.append("file", new Blob([buf], { type: AUDIO_MIME[ext] || "application/octet-stream" }), path.basename(p));
      if (a.language) form.append("language", a.language);
      if (a.timestamps) {
        form.append("response_format", "verbose_json");
        form.append("timestamp_granularities[]", "segment");
      }
      if (!API_KEY) throw new ApiError(NO_KEY);
      const res = await fetch(`${BASE_URL}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${API_KEY}` },
        body: form,
        signal: AbortSignal.timeout(600_000),
      });
      if (!res.ok) {
        let msg = `${res.status} ${res.statusText}`;
        try { const j = await res.json(); if (j?.error) msg += `: ${j.error.message || ""}${j.error.code ? ` (code=${j.error.code})` : ""}`; } catch {}
        throw new ApiError(msg);
      }
      const r = await res.json();
      let out = r.text || "";
      if (a.timestamps && Array.isArray(r.segments) && r.segments.length)
        out = r.segments.map((s) => `[${fmtTime(s.start ?? 0)}] ${(s.text || "").trim()}`).join("\n");
      const dir = await ensureDir(expandHome(a.output_dir) || path.dirname(p));
      const file = path.join(dir, `${path.basename(p, ext)}.transcript.txt`);
      await fs.writeFile(file, out, "utf8");
      const u = r.usage || {};
      const meta = [
        `Текст сохранён: ${file}`,
        r.duration || u.seconds ? `Длительность: ${fmtTime(r.duration || u.seconds)}` : null,
        u.cost !== undefined ? `Стоимость (usage.cost): ${u.cost}` : null,
        r.language ? `Язык: ${r.language}` : null,
      ].filter(Boolean).join("\n");
      const LIMIT = 60000;
      return { content: [text(meta), text(out.length > LIMIT ? out.slice(0, LIMIT) + `\n…[обрезано, полный текст в файле: ${out.length} символов]` : out)] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

// ---------- Semantic search over local documents (embeddings + rerank) ----------
const TEXT_EXT = new Set([".txt", ".md", ".markdown", ".html", ".htm", ".csv", ".json", ".rst", ".org"]);
const CONVERT_EXT = new Set([".pdf", ".docx", ".doc", ".pptx", ".xlsx", ".rtf", ".odt", ".epub"]);
const INDEX_NAME = ".infergate-index.json";
const MAX_INDEX_FILES = 5000;
const MAX_INDEX_FILE_BYTES = 5 * 1024 * 1024;

async function walk(dir, out = []) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}
function htmlToText(s) {
  return s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}
function chunkText(t, size, overlap) {
  const paras = t.replace(/\r/g, "").split(/\n\s*\n/).map((s) => s.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
  const chunks = [];
  let cur = "";
  const push = () => { if (cur.trim()) chunks.push(cur.trim()); };
  for (const p of paras) {
    if (p.length > size) {
      push(); cur = "";
      for (let i = 0; i < p.length; i += size - overlap) chunks.push(p.slice(i, i + size));
      continue;
    }
    if ((cur + "\n\n" + p).length > size) { push(); cur = cur.slice(-overlap) + "\n\n" + p; }
    else cur = cur ? cur + "\n\n" + p : p;
  }
  push();
  return chunks;
}
async function embed(model, inputs) {
  const out = [];
  let tokens = 0, cost = 0;
  for (let i = 0; i < inputs.length; i += 64) {
    const r = await api("POST", "/embeddings", { body: { model, input: inputs.slice(i, i + 64) } });
    const data = (r.data || []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    for (const d of data) {
      if (!Array.isArray(d.embedding)) throw new ApiError("API вернул эмбеддинг в неожиданном формате.");
      out.push(d.embedding.map((x) => Math.round(x * 1e5) / 1e5));
    }
    tokens += r.usage?.total_tokens || r.usage?.prompt_tokens || 0;
    cost += r.usage?.cost || 0;
  }
  return { vectors: out, tokens, cost };
}
function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / (Math.sqrt(na * nb) || 1);
}

server.registerTool(
  "index_documents",
  {
    title: "Проиндексировать документы для поиска",
    description:
      "Строит поисковый индекс по папке с документами: режет тексты на фрагменты и считает эмбеддинги через Infergate (POST /embeddings). " +
      "Индекс сохраняется в файл .infergate-index.json в этой папке. Повторный запуск обновляет только изменённые файлы. " +
      "Понимает .txt, .md, .html, .csv, .json; PDF и Word сначала переведите в .txt или .md. Платный вызов (копейки за сотни страниц).",
    inputSchema: {
      folder: z.string().describe("Папка с документами (ищет во вложенных папках тоже)"),
      model: z.string().optional().describe("Модель эмбеддингов (по умолчанию baai/bge-m3 — многоязычная, хорошо понимает русский)"),
      chunk_chars: z.number().int().min(300).max(6000).optional().describe("Размер фрагмента в символах (по умолчанию 1500)"),
    },
  },
  async (a) => {
    try {
      const dir = path.resolve(expandHome(a.folder));
      if (dir === path.resolve(os.homedir()) || dir === path.parse(dir).root)
        throw new ApiError("Укажите конкретную папку с документами, а не всю домашнюю папку или корень диска.");
      const idxPath = path.join(dir, INDEX_NAME);
      const model = a.model || "baai/bge-m3";
      const size = a.chunk_chars || 1500, overlap = Math.round(size * 0.12);
      let old = null;
      try { old = JSON.parse(await fs.readFile(idxPath, "utf8")); } catch {}
      if (old && (old.model !== model || old.chunk_chars !== size)) old = null; // settings changed → full rebuild
      const files = await walk(dir);
      const skipped = [], tooBig = [], kept = [], fresh = [];
      let considered = 0, truncated = false;
      for (const f of files) {
        const ext = path.extname(f).toLowerCase();
        const rel = path.relative(dir, f).split(path.sep).join("/");
        if (!TEXT_EXT.has(ext)) { if (CONVERT_EXT.has(ext)) skipped.push(rel); continue; }
        if (++considered > MAX_INDEX_FILES) { truncated = true; break; }
        const st = await fs.stat(f);
        if (st.size > MAX_INDEX_FILE_BYTES) { tooBig.push(rel); continue; }
        const prev = old?.files?.[rel];
        if (prev && prev.mtime === st.mtimeMs && prev.size === st.size) { kept.push(rel); continue; }
        let t = await fs.readFile(f, "utf8");
        if (ext === ".html" || ext === ".htm") t = htmlToText(t);
        fresh.push({ rel, mtime: st.mtimeMs, size: st.size, chunks: chunkText(t, size, overlap) });
      }
      const inputs = fresh.flatMap((f) => f.chunks);
      const { vectors, tokens, cost } = inputs.length ? await embed(model, inputs) : { vectors: [], tokens: 0, cost: 0 };
      if (vectors.length !== inputs.length) throw new ApiError(`API вернул ${vectors.length} эмбеддингов вместо ${inputs.length}. Индекс не изменён, попробуйте ещё раз.`);
      const keptSet = new Set(kept);
      const chunks = (old?.chunks || []).filter((c) => keptSet.has(c.file));
      const filesMeta = {};
      for (const rel of kept) filesMeta[rel] = old.files[rel];
      let k = 0;
      for (const f of fresh) {
        filesMeta[f.rel] = { mtime: f.mtime, size: f.size };
        f.chunks.forEach((text, i) => chunks.push({ file: f.rel, n: i + 1, text, emb: vectors[k++] }));
      }
      await fs.writeFile(idxPath + ".tmp", JSON.stringify({ model, chunk_chars: size, updated: new Date().toISOString(), files: filesMeta, chunks }));
      await fs.rename(idxPath + ".tmp", idxPath);
      const lines = [
        `Индекс: ${idxPath}`,
        `Модель: ${model}`,
        `Файлов в индексе: ${Object.keys(filesMeta).length} (новых или изменённых: ${fresh.length}, без изменений: ${kept.length})`,
        `Фрагментов: ${chunks.length} (посчитано сейчас: ${inputs.length})`,
        tokens ? `Токенов на эмбеддинги: ${tokens}` : null,
        cost ? `Стоимость (usage.cost): ${Math.round(cost * 1e6) / 1e6}` : null,
        skipped.length ? `Пропущены, нужно сначала перевести в .txt/.md (${skipped.length}): ${skipped.slice(0, 20).join(", ")}${skipped.length > 20 ? " …" : ""}` : null,
        tooBig.length ? `Пропущены файлы больше 5 МБ (${tooBig.length}): ${tooBig.slice(0, 10).join(", ")}${tooBig.length > 10 ? " …" : ""}` : null,
        truncated ? `Проиндексированы первые ${MAX_INDEX_FILES} файлов. Для большой базы проиндексируйте подпапки по отдельности.` : null,
      ].filter(Boolean);
      return { content: [text(lines.join("\n"))] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "search_documents",
  {
    title: "Найти в документах по смыслу",
    description:
      "Ищет в проиндексированной папке фрагменты, отвечающие на вопрос: эмбеддинг запроса + косинусная близость, затем реранкинг (POST /rerank). " +
      "Возвращает фрагменты с именем файла и номером фрагмента — используйте их как цитаты в ответе. Сначала нужен index_documents.",
    inputSchema: {
      folder: z.string().describe("Папка, которую индексировали"),
      query: z.string().describe("Вопрос или поисковый запрос своими словами"),
      top_k: z.number().int().min(1).max(30).optional().describe("Сколько фрагментов вернуть (по умолчанию 6)"),
      rerank_model: z.string().optional().describe("Модель реранкинга (по умолчанию cohere/rerank-v3.5); 'none' — без реранкинга"),
    },
    annotations: { readOnlyHint: true },
  },
  async (a) => {
    try {
      const dir = expandHome(a.folder);
      let idx;
      try { idx = JSON.parse(await fs.readFile(path.join(dir, INDEX_NAME), "utf8")); }
      catch { throw new ApiError(`В папке нет индекса ${INDEX_NAME} — сначала вызовите index_documents.`); }
      if (!idx.chunks?.length) return { content: [text("Индекс пуст.")] };
      const topK = a.top_k || 6;
      const { vectors } = await embed(idx.model, [a.query]);
      const q = vectors[0];
      let cands = idx.chunks.filter((c) => Array.isArray(c.emb)).map((c) => ({ c, s: cosine(q, c.emb) })).sort((x, y) => y.s - x.s).slice(0, Math.max(topK * 4, 20));
      const rr = a.rerank_model === "none" ? null : a.rerank_model || "cohere/rerank-v3.5";
      let results;
      if (rr) {
        const r = await api("POST", "/rerank", { body: { model: rr, query: a.query, documents: cands.map((x) => x.c.text), top_n: topK } });
        results = (r.results || []).filter((x) => cands[x.index]).map((x) => ({ c: cands[x.index].c, s: x.relevance_score }));
      } else results = cands.slice(0, topK);
      const out = results.map((x, i) => `#${i + 1} · ${x.c.file}, фрагмент ${x.c.n} · релевантность ${x.s.toFixed(3)}\n${x.c.text}`).join("\n\n---\n\n");
      return { content: [text(out || "Ничего не найдено.")] };
    } catch (e) {
      return errorResult(e);
    }
  }
);

// ---------- Music / audio output via chat completions (Lyria, GPT Audio) ----------
function sniffAudio(buf) {
  const h = buf.subarray(0, 4).toString("latin1");
  if (h.startsWith("ID3") || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "mp3";
  if (h === "RIFF") return "wav";
  if (h === "OggS") return "ogg";
  if (h === "fLaC") return "flac";
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return "m4a";
  return null;
}
// Walks any JSON and collects base64 audio payloads in the shapes providers use.
function findAudio(node, out = [], texts = []) {
  if (!node || typeof node !== "object") return { out, texts };
  if (Array.isArray(node)) { node.forEach((n) => findAudio(n, out, texts)); return { out, texts }; }
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === "string") {
      const m = v.match(/^data:audio\/([\w.+-]+);base64,(.+)$/s);
      if (m) out.push({ b64: m[2], format: m[1] });
      else if (k === "data" && v.length > 1000 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 2000))) out.push({ b64: v, format: node.format || node.mime_type || node.mimeType || null });
      else if ((k === "transcript" || (k === "text" && node.type !== "input_text") || k === "content") && v.length < 20000 && !/^[A-Za-z0-9+/=]{1000,}$/.test(v)) texts.push(v);
    } else if (v && typeof v === "object") findAudio(v, out, texts);
  }
  return { out, texts };
}
function shapeOf(node, depth = 0) {
  if (depth > 5) return "…";
  if (Array.isArray(node)) return node.length ? [shapeOf(node[0], depth + 1)] : [];
  if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, shapeOf(v, depth + 1)]));
  if (typeof node === "string") return node.length > 80 ? `string(${node.length})` : node;
  return node;
}

server.registerTool(
  "generate_music",
  {
    title: "Сгенерировать музыку или аудио (Lyria и др.)",
    description:
      "Генерирует музыку моделями с аудиовыходом (google/lyria-3-clip-preview — клип ~30 с, google/lyria-3-pro-preview — полноценный трек) через Infergate POST /chat/completions " +
      "и сохраняет аудиофайл на диск. Промпт: жанр, настроение, темп, инструменты, вокал или инструментал, длительность. Можно приложить картинку как референс настроения. " +
      "Платный вызов, цены — в каталоге infergate.ru/models.",
    inputSchema: {
      prompt: z.string().describe("Описание музыки: жанр, настроение, темп (BPM), инструменты, вокал/инструментал, для чего трек"),
      model: z.string().optional().describe("По умолчанию google/lyria-3-clip-preview"),
      reference_image: z.string().optional().describe("Картинка-референс: локальный путь, URL или data: URI"),
      stream: z.boolean().optional().describe("Потоковый режим (SSE). По умолчанию true — Infergate отдаёт аудио только так"),
      extra: z.record(z.string(), z.any()).optional().describe("Дополнительные поля запроса /chat/completions, передаются как есть"),
      output_dir: z.string().optional(),
      filename_prefix: z.string().optional(),
    },
  },
  async (a) => {
    try {
      const model = a.model || "google/lyria-3-clip-preview";
      const content = a.reference_image
        ? [{ type: "text", text: a.prompt }, { type: "image_url", image_url: { url: await toImageRef(a.reference_image) } }]
        : a.prompt;
      const body = { model, messages: [{ role: "user", content }], modalities: ["text", "audio"], ...(a.stream === false ? {} : { stream: true }), ...(a.extra || {}) };
      let found = [], texts = [], shape = null, usage = null;
      if (body.stream) {
        const res = await api("POST", "/chat/completions", { body, raw: true, timeoutMs: 600_000 });
        const raw = await res.text();
        const chunks = {};
        for (const line of raw.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const d = line.slice(5).trim();
          if (!d || d === "[DONE]") continue;
          let j; try { j = JSON.parse(d); } catch { continue; }
          if (j.error) throw new ApiError(`${j.error.code || ""} ${j.error.message || JSON.stringify(j.error)}`.trim());
          if (j.usage) usage = j.usage;
          const delta = j.choices?.[0]?.delta || {};
          if (delta.audio?.data) (chunks[delta.audio.id || "0"] ||= []).push(delta.audio.data);
          if (delta.audio?.transcript) texts.push(delta.audio.transcript);
          if (typeof delta.content === "string" && delta.content) texts.push(delta.content);
          else if (Array.isArray(delta.content)) { const r = findAudio(delta.content); found.push(...r.out); texts.push(...r.texts); }
          if (!shape) shape = shapeOf(j);
        }
        for (const parts of Object.values(chunks)) found.push({ b64: parts.join(""), format: null });
      } else {
        const r = await api("POST", "/chat/completions", { body, timeoutMs: 600_000 });
        if (r.error) throw new ApiError(`${r.error.code || ""} ${r.error.message || JSON.stringify(r.error)}`.trim());
        usage = r.usage;
        const msg = r.choices?.[0]?.message || r;
        ({ out: found, texts } = findAudio(msg));
        shape = shapeOf(r);
      }
      if (!found.length) {
        return {
          isError: true,
          content: [text(`Модель ответила без аудио. Структура ответа (для отладки):\n${JSON.stringify(shape, null, 1).slice(0, 4000)}\n\nТекст ответа: ${texts.join(" ").slice(0, 1500) || "—"}\n\nПопробуйте stream: false или поле extra (например {"audio": {"format": "mp3"}}).`)],
        };
      }
      const dir = await ensureDir(expandHome(a.output_dir) || OUTPUT_DIR);
      const prefix = a.filename_prefix ? slug(a.filename_prefix) : slug(a.prompt);
      const ts = stamp();
      const files = [];
      for (let i = 0; i < found.length; i++) {
        const buf = Buffer.from(found[i].b64.replace(/\s+/g, ""), "base64");
        const fmt = sniffAudio(buf) || String(found[i].format || "").replace(/^audio\//, "").replace("mpeg", "mp3") || "bin";
        const file = path.join(dir, `${ts}_${prefix}${found.length > 1 ? `_${i + 1}` : ""}.${fmt}`);
        await fs.writeFile(file, buf);
        files.push(`${file} (${(buf.length / 1024).toFixed(0)} КБ)`);
      }
      const lyrics = texts.join("").trim();
      return {
        content: [text([`Сохранено:\n${files.join("\n")}`, usage?.cost !== undefined ? `Стоимость (usage.cost): ${usage.cost}` : null, lyrics ? `Текст от модели (описание/слова песни):\n${lyrics.slice(0, 3000)}` : null].filter(Boolean).join("\n\n"))],
      };
    } catch (e) {
      return errorResult(e);
    }
  }
);

async function downloadVideo(job, outDir, prefix) {
  const dir = await ensureDir(expandHome(outDir) || OUTPUT_DIR);
  const urls = job.unsigned_urls?.length ? job.unsigned_urls : [`${BASE_URL}/videos/${encodeURIComponent(job.id)}/content?index=0`];
  const files = [];
  for (let i = 0; i < urls.length; i++) {
    const res = await api("GET", urls[i], { raw: true, timeoutMs: 600_000 });
    const buf = Buffer.from(await res.arrayBuffer());
    const file = path.join(dir, `${stamp()}_${prefix || "video"}_${slug(String(job.id), 8)}${urls.length > 1 ? `_${i}` : ""}.mp4`);
    await fs.writeFile(file, buf);
    files.push(file);
  }
  return files;
}

const VIDEO_RUNNING = ["pending", "processing", "queued", "in_progress", "running"];
const VIDEO_DONE = ["completed", "succeeded", "success"];
const VIDEO_FAILED = ["failed", "cancelled", "canceled", "expired", "error"];

async function pollVideo(id, waitSeconds) {
  const deadline = Date.now() + waitSeconds * 1000;
  const url = `/videos/${encodeURIComponent(id)}`;
  let job = await api("GET", url);
  while (VIDEO_RUNNING.includes(job.status) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(0, deadline - Date.now()))));
    job = await api("GET", url);
  }
  if (!job.id) job.id = id;
  return job;
}

async function videoResult(job, outDir, prefix) {
  if (VIDEO_DONE.includes(job.status)) {
    const files = await downloadVideo(job, outDir, prefix);
    return { content: [text(`Видео готово (id ${job.id}). Сохранено:\n${files.join("\n")}`)] };
  }
  if (VIDEO_FAILED.includes(job.status)) {
    return { isError: true, content: [text(`Задача ${job.id} завершилась со статусом ${job.status}: ${JSON.stringify(job.error ?? "")}. По правилам Infergate за задачу без результата деньги не списываются.`)] };
  }
  if (!VIDEO_RUNNING.includes(job.status)) {
    return { isError: true, content: [text(`Задача ${job.id} вернула неизвестный статус «${job.status}». Ответ API: ${JSON.stringify(job).slice(0, 1500)}`)] };
  }
  return {
    content: [text(`Видео ещё генерируется (id ${job.id}, статус ${job.status}). Проверьте позже через check_video с этим id — файл скачается автоматически.`)],
  };
}

server.registerTool(
  "generate_video",
  {
    title: "Сгенерировать видео",
    description:
      "Запускает асинхронную генерацию видео через Infergate (POST /videos), ждёт до wait_seconds и, если готово, скачивает MP4 на диск. " +
      "Если не успело — возвращает id задачи для check_video. Платный вызов: на балансе резервируется сумма, списывается фактическая стоимость. " +
      "Если не знаете id модели — сначала list_video_models.",
    inputSchema: {
      model: z.string().describe("id модели, например google/veo-3"),
      prompt: z.string(),
      duration: z.number().optional().describe("Длительность в секундах"),
      resolution: z.string().optional().describe("Например 720p, 1080p"),
      aspect_ratio: z.string().optional().describe("16:9, 9:16, 1:1"),
      size: z.string().optional(),
      generate_audio: z.boolean().optional(),
      seed: z.number().int().optional(),
      first_frame: z.string().optional().describe("Первый кадр: локальный путь, URL или data: URI"),
      last_frame: z.string().optional().describe("Последний кадр: локальный путь, URL или data: URI"),
      input_images: z.array(z.string()).optional().describe("Референсы (input_references): пути, URL или data: URI"),
      extra: z.record(z.string(), z.any()).optional().describe("Дополнительные поля запроса, передаются как есть (перекрывают остальные)"),
      wait_seconds: z.number().min(0).max(240).optional().describe("Сколько ждать результата в этом вызове (по умолчанию 50)"),
      output_dir: z.string().optional(),
      filename_prefix: z.string().optional(),
    },
  },
  async (a) => {
    try {
      const body = { model: a.model, prompt: a.prompt };
      for (const k of ["duration", "resolution", "aspect_ratio", "size", "generate_audio", "seed"]) if (a[k] !== undefined) body[k] = a[k];
      const frames = [];
      if (a.first_frame) frames.push({ type: "image_url", image_url: { url: await toImageRef(a.first_frame) }, frame_type: "first_frame" });
      if (a.last_frame) frames.push({ type: "image_url", image_url: { url: await toImageRef(a.last_frame) }, frame_type: "last_frame" });
      if (frames.length) body.frame_images = frames;
      if (a.input_images?.length) body.input_references = await Promise.all(a.input_images.map(toImageRef));
      Object.assign(body, a.extra || {});

      const created = await api("POST", "/videos", { body });
      const prefix = a.filename_prefix ? slug(a.filename_prefix) : slug(a.prompt);
      if (!created?.id) throw new ApiError(`API не вернул номер задачи: ${JSON.stringify(created).slice(0, 500)}`);
      const job = await pollVideo(created.id, a.wait_seconds ?? 50);
      const r = await videoResult(job, a.output_dir, prefix);
      r.content.push(text(`job_id: ${created.id}`));
      return r;
    } catch (e) {
      return errorResult(e);
    }
  }
);

server.registerTool(
  "check_video",
  {
    title: "Проверить/скачать видео",
    description: "Проверяет статус задачи генерации видео по id (GET /videos/{id}); при статусе completed скачивает MP4 на диск. Повторные проверки безопасны и не списывают деньги повторно.",
    inputSchema: {
      id: z.string().describe("id задачи из generate_video"),
      wait_seconds: z.number().min(0).max(240).optional().describe("Сколько ждать готовности в этом вызове (по умолчанию 0)"),
      download: z.boolean().optional().describe("Скачивать ли файл при completed (по умолчанию true)"),
      output_dir: z.string().optional(),
      filename_prefix: z.string().optional(),
    },
  },
  async (a) => {
    try {
      const job = await pollVideo(a.id, a.wait_seconds ?? 0);
      if (VIDEO_DONE.includes(job.status) && a.download === false) {
        return { content: [text(`Готово. Ссылки: ${(job.unsigned_urls || []).join(", ")}`)] };
      }
      return await videoResult(job, a.output_dir, a.filename_prefix ? slug(a.filename_prefix) : "video");
    } catch (e) {
      return errorResult(e);
    }
  }
);

await server.connect(new StdioServerTransport());
