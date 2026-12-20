"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Camera, ImageSquare, UploadSimple } from "@phosphor-icons/react";

interface Props {
  value: string;
  busy: boolean;
  onBusyChange: (value: boolean) => void;
  onPhoto: (url: string) => void;
}

const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const GALLERY_ACCEPT = PHOTO_MIME_TYPES.join(",");
const PHOTO_URL = /^\/api\/pet-photo\/[a-f0-9-]{36}$/;
const MAX_INPUT_BYTES = 12 * 1024 ** 2;
const MAX_UPLOAD_BYTES = 1_500_000;
const UPLOAD_TIMEOUT_MS = 15_000;

// Re-encode on the device. The original file, name and EXIF never leave it.
async function preparePhoto(file: File) {
  const supported = PHOTO_MIME_TYPES.includes(file.type.toLowerCase()) ||
    (!file.type && /\.(?:jpe?g|png|webp|heic|heif)$/i.test(file.name));
  if (!supported || !file.size || file.size > MAX_INPUT_BYTES) {
    throw new Error("Выберите непустое фото в формате JPG, PNG, WebP или HEIC до 12 МБ.");
  }

  const source = new Image();
  const src = URL.createObjectURL(file);
  try {
    source.src = src;
    await source.decode();
    const scale = Math.min(1, 1200 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error();
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!jpeg || jpeg.type !== "image/jpeg" || !jpeg.size || jpeg.size > MAX_UPLOAD_BYTES) throw new Error();
    return jpeg;
  } catch {
    throw new Error("Не удалось обработать фото. Попробуйте другое изображение в JPG, PNG или WebP.");
  } finally {
    URL.revokeObjectURL(src);
  }
}

function containsFiles(event: DragEvent) {
  return event.dataTransfer.types.includes("Files");
}

export function PetPhotoPicker({ value, busy, onBusyChange, onPhoto }: Props) {
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const hintId = useId();
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const uploaded = PHOTO_URL.test(value);

  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, []);

  async function upload(file: File) {
    if (busy || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setError("");
    onBusyChange(true);

    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const jpeg = await preparePhoto(file);
      if (controller.signal.aborted) return;
      timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, UPLOAD_TIMEOUT_MS);

      const res = await fetch("/api/pet-photo", {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: jpeg,
        signal: controller.signal,
      });
      const result = await res.json().catch(() => null);
      if (timedOut) throw new Error();
      if (!res.ok || typeof result?.url !== "string" || !PHOTO_URL.test(result.url)) {
        throw new Error(typeof result?.error === "string" ? result.error : "Не удалось загрузить фото.");
      }
      onPhoto(result.url);
    } catch (failure) {
      if (running.current !== controller) return;
      const message = timedOut
        ? "Загрузка фото заняла слишком много времени. Попробуйте ещё раз."
        : failure instanceof Error && !(failure instanceof TypeError)
          ? failure.message
          : "Не удалось загрузить фото. Попробуйте ещё раз.";
      setError(message);
    } finally {
      clearTimeout(timeout);
      if (running.current === controller) {
        running.current = null;
        onBusyChange(false);
      }
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void upload(file);
  }

  function dragEnter(event: DragEvent<HTMLDivElement>) {
    if (!containsFiles(event)) return;
    event.preventDefault();
    if (busy || running.current) return;
    dragDepth.current += 1;
    setDragging(true);
  }

  function dragOver(event: DragEvent<HTMLDivElement>) {
    if (!containsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy || running.current ? "none" : "copy";
  }

  function dragLeave() {
    // Desktop drag events also fire when crossing between children of the zone.
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    if (!containsFiles(event) && !event.dataTransfer.files.length) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (busy || running.current) return;
    const { files } = event.dataTransfer;
    if (files.length !== 1) {
      if (files.length > 1) setError("Перетащите только одно фото.");
      return;
    }
    void upload(files[0]);
  }

  return (
    <div
      role="group"
      aria-label="Загрузка фото питомца"
      aria-describedby={hintId}
      onDragEnter={dragEnter}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={drop}
      className={`space-y-3 rounded-xl border border-dashed p-3 transition-colors sm:p-4 ${
        dragging && !busy ? "border-brand bg-brand/20" : "border-gray-300 bg-canvas"
      }`}
    >
      {uploaded && <img src={value} alt="Ваше фото питомца" className="max-h-56 w-full rounded-xl border border-gray-200 bg-white object-contain" />}
      <div className="flex items-center gap-2 text-sm font-semibold text-ink">
        <UploadSimple aria-hidden size={18} className="shrink-0" />
        <span>{dragging && !busy ? "Отпустите фото, чтобы загрузить" : "Добавить своё фото"}</span>
      </div>
      <input ref={galleryRef} type="file" className="hidden" accept={GALLERY_ACCEPT} onChange={choose} disabled={busy} />
      <input ref={cameraRef} type="file" className="hidden" accept="image/*" capture="environment" onChange={choose} disabled={busy} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => galleryRef.current?.click()}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-ink hover:border-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60 sm:flex-none">
          <ImageSquare aria-hidden size={18} className="shrink-0" />
          {uploaded ? "Заменить фото" : "Выбрать фото"}
        </button>
        <button type="button" disabled={busy} onClick={() => cameraRef.current?.click()}
          className="hidden min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-ink hover:border-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60 max-sm:inline-flex sm:flex-none [@media(any-pointer:coarse)]:inline-flex">
          <Camera aria-hidden size={18} className="shrink-0" />
          Снять фото
        </button>
      </div>
      <p id={hintId} className="text-xs text-muted">
        Перетащите фото сюда или выберите файл. JPG, PNG или WebP до 12 МБ. Фото видно в опубликованной карточке.
      </p>
      {busy && <p role="status" className="text-sm text-muted">Загружаем фото…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
