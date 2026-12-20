"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { DownloadSimple, ImageSquare } from "@phosphor-icons/react";
import {
  formatBYN,
  type CaseItem,
  type Species,
} from "@/lib/types";

const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1920;

export function formatPublicEripTx(txId: string | null | undefined): string {
  const clean = (txId ?? "").trim();
  if (!clean) return "ERIP•••DEMO";
  if (clean.length <= 4) {
    return `ERIP•••${"*".repeat(Math.max(1, clean.length - 1))}${clean.slice(-1)}`;
  }
  if (clean.length < 8) {
    return `ERIP•••${clean.slice(-2)}`;
  }
  return `ERIP•••${clean.slice(-4)}`;
}

export interface StoriesExportCaseRef {
  id: number | string;
  pet_name: string;
  pet_age?: string | null;
  species: Species;
  pet_photo_url?: string | null;
  clinic_name: string;
}

export interface StoriesExportProps {
  caseItem?: Pick<
    CaseItem,
    "id" | "pet_name" | "pet_age" | "species" | "pet_photo_url" | "clinic_name"
  > | StoriesExportCaseRef;
  caseId?: number | string | null;
  petName?: string;
  petAge?: string | null;
  species?: Species;
  petPhotoUrl?: string | null;
  clinicName?: string;
  lotTitle: string;
  amountKop: number;
  donorName: string;
  eripTxId?: string | null;
  publicBaseUrl?: string | null;
  isLoadingCase?: boolean;
  onFallbackSvg?: () => void;
  className?: string;
}

interface ResolvedStoryData {
  caseId: string | null;
  petName: string;
  petAge: string;
  species: Species;
  petPhotoUrl: string;
  clinicName: string;
  lotTitle: string;
  amountKop: number;
  donorName: string;
  eripTxId: string | null;
  shareUrl: string;
}

function getCanvasFonts(): { sans: string; mono: string } {
  const fallbackSans = '"IBM Plex Sans", system-ui, -apple-system, sans-serif';
  const fallbackMono = '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace';
  if (typeof window === "undefined") {
    return { sans: fallbackSans, mono: fallbackMono };
  }
  const bodyFont = window.getComputedStyle(document.body).fontFamily?.trim();
  const monoVar = window
    .getComputedStyle(document.documentElement)
    .getPropertyValue("--font-ibm-plex-mono")
    .trim();

  return {
    sans: bodyFont || fallbackSans,
    mono: monoVar ? `${monoVar}, ${fallbackMono}` : fallbackMono,
  };
}

function truncateText(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Single long word: slice to fit
      let sliced = word;
      while (sliced.length > 1 && ctx.measureText(`${sliced}…`).width > maxWidth) {
        sliced = sliced.slice(0, -1);
      }
      lines.push(`${sliced}…`);
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        // Append ellipsis to last line if words remain
        let last = lines[lines.length - 1];
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1).trimEnd();
        }
        lines[lines.length - 1] = `${last}…`;
        return lines;
      }
      current = word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function isSvgUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith("data:image/svg+xml") ||
    /\.svg(\?|#|$)/i.test(lower)
  );
}

function loadImageWithTimeout(
  url: string,
  timeoutMs = 4500
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const trimmed = url.trim();
    if (!trimmed) {
      resolve(null);
      return;
    }

    const img = new Image();
    let settled = false;

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    // Use anonymous CORS for remote URLs so canvas doesn't get silently tainted.
    if (/^https?:\/\//i.test(trimmed)) {
      img.crossOrigin = "anonymous";
    }

    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img);
      } else {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = trimmed;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawPawMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  color: string
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;

  // Main pad
  ctx.beginPath();
  ctx.ellipse(0, 14, 24, 18, 0, 0, Math.PI * 2);
  ctx.fill();

  // Four toes
  const toes: Array<[number, number, number, number, number]> = [
    [-26, -12, 9, 12, -0.35],
    [-9, -24, 9, 13, -0.12],
    [9, -24, 9, 13, 0.12],
    [26, -12, 9, 12, 0.35],
  ];
  for (const [tx, ty, rx, ry, rot] of toes) {
    ctx.beginPath();
    ctx.ellipse(tx, ty, rx, ry, rot, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFallbackPhotoHero(
  ctx: CanvasRenderingContext2D,
  height: number,
  petName: string,
  species: Species,
  fonts: { sans: string; mono: string }
) {
  ctx.fillStyle = "#111315";
  ctx.fillRect(0, 0, CANVAS_WIDTH, height);

  // Subtle architectural rings
  ctx.strokeStyle = "rgba(255, 221, 45, 0.14)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(CANVAS_WIDTH / 2, height * 0.44, 260, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(CANVAS_WIDTH / 2, height * 0.44, 360, 0, Math.PI * 2);
  ctx.stroke();

  // Center yellow emblem circle
  ctx.fillStyle = "#FFDD2D";
  ctx.beginPath();
  ctx.arc(CANVAS_WIDTH / 2, height * 0.44, 150, 0, Math.PI * 2);
  ctx.fill();

  drawPawMark(ctx, CANVAS_WIDTH / 2, height * 0.44, 2.35, "#111315");

  // Species tag
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.font = `600 28px ${fonts.mono}`;
  ctx.textAlign = "center";
  ctx.fillText(
    species === "dog" ? "СОБАКА · ПОМОЩЬ КЛИНИКЕ" : "КОТ · ПОМОЩЬ КЛИНИКЕ",
    CANVAS_WIDTH / 2,
    height * 0.44 + 215
  );
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `700 44px ${fonts.sans}`;
  ctx.fillText(truncateText(petName, 22), CANVAS_WIDTH / 2, height * 0.44 + 275);
  ctx.textAlign = "start";
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
) {
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const targetRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

async function renderStoryCanvas(
  data: ResolvedStoryData,
  options: { allowExternalPhoto: boolean }
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable");
  }

  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const fonts = getCanvasFonts();
  const photoHeight = 840;

  // Base T-Bank yellow canvas
  ctx.fillStyle = "#FFDD2D";
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // 1. Top Hero Photo (allow local SVG fixtures; skip untrusted external SVG)
  let loadedPhoto: HTMLImageElement | null = null;
  const isLocalPath = data.petPhotoUrl.startsWith("/");
  if (
    options.allowExternalPhoto &&
    data.petPhotoUrl &&
    (isLocalPath || !isSvgUrl(data.petPhotoUrl))
  ) {
    loadedPhoto = await loadImageWithTimeout(data.petPhotoUrl);
  }

  if (loadedPhoto) {
    drawCoverImage(ctx, loadedPhoto, CANVAS_WIDTH, photoHeight);
    // Subtle dark scrim at bottom edge of photo for badge contrast
    const scrim = ctx.createLinearGradient(0, photoHeight - 200, 0, photoHeight);
    scrim.addColorStop(0, "rgba(17, 19, 21, 0)");
    scrim.addColorStop(1, "rgba(17, 19, 21, 0.42)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, photoHeight - 200, CANVAS_WIDTH, 200);
  } else {
    drawFallbackPhotoHero(ctx, photoHeight, data.petName, data.species, fonts);
  }

  // Top-right verified badge over hero
  const badgeText = "ОПЛАЧЕНО НАПРЯМУЮ";
  ctx.font = `700 24px ${fonts.sans}`;
  const badgeTextWidth = ctx.measureText(badgeText).width;
  const badgeW = badgeTextWidth + 78;
  const badgeX = CANVAS_WIDTH - 56 - badgeW;
  const badgeY = 52;
  ctx.fillStyle = "rgba(17, 19, 21, 0.84)";
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, 56, 28);
  ctx.fill();

  ctx.fillStyle = "#10B981";
  ctx.beginPath();
  ctx.arc(badgeX + 30, badgeY + 28, 8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.textBaseline = "middle";
  ctx.fillText(badgeText, badgeX + 52, badgeY + 29);

  // 2. Signature T-Bank Dark Pill Badge on the seam
  const pillX = 64;
  const pillY = photoHeight - 54;
  const pillH = 108;
  ctx.font = `700 44px ${fonts.sans}`;
  const brandLabel = "ЛапаКлиринг";
  const brandW = ctx.measureText(brandLabel).width;
  const pillW = Math.min(CANVAS_WIDTH - 128, brandW + 178);

  ctx.fillStyle = "#111315";
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 54);
  ctx.fill();

  // Yellow paw circle inside pill
  ctx.fillStyle = "#FFDD2D";
  ctx.beginPath();
  ctx.arc(pillX + 56, pillY + pillH / 2, 28, 0, Math.PI * 2);
  ctx.fill();
  drawPawMark(ctx, pillX + 56, pillY + pillH / 2, 0.42, "#111315");

  ctx.fillStyle = "#FFFFFF";
  ctx.textBaseline = "middle";
  ctx.fillText(brandLabel, pillX + 104, pillY + pillH / 2 + 2);

  // 3. Pet Name + Age & Donor Headline
  ctx.textBaseline = "alphabetic";
  const petTitle = truncateText(data.petName, 20);
  const ageText = data.petAge.trim();

  ctx.fillStyle = "#111315";
  ctx.font = `700 76px ${fonts.sans}`;
  ctx.fillText(petTitle, 64, 992, 660);

  if (ageText) {
    const titleMeasured = Math.min(ctx.measureText(petTitle).width, 660);
    const agePillText = truncateText(ageText, 16);
    ctx.font = `600 28px ${fonts.sans}`;
    const ageW = ctx.measureText(agePillText).width + 44;
    const ageX = Math.min(64 + titleMeasured + 24, CANVAS_WIDTH - 64 - ageW);
    const ageY = 934;

    ctx.fillStyle = "rgba(17, 19, 21, 0.1)";
    drawRoundedRect(ctx, ageX, ageY, ageW, 56, 28);
    ctx.fill();

    ctx.fillStyle = "#111315";
    ctx.textBaseline = "middle";
    ctx.fillText(agePillText, ageX + 22, ageY + 29);
    ctx.textBaseline = "alphabetic";
  }

  const cleanDonor = data.donorName.trim() || "Добрый донор";
  const isAnon =
    cleanDonor.toLowerCase() === "аноним" ||
    cleanDonor.toLowerCase() === "добрый донор";
  const donorHeadline = isAnon
    ? "Спасибо за прямую помощь!"
    : `${truncateText(cleanDonor, 22)}, спасибо за помощь!`;

  ctx.fillStyle = "#111315";
  ctx.font = `600 40px ${fonts.sans}`;
  ctx.fillText(donorHeadline, 64, 1064, CANVAS_WIDTH - 128);

  // 4. White Receipt Card (Lot + Amount + Clinic + ERIP)
  const cardX = 64;
  const cardY = 1104;
  const cardW = CANVAS_WIDTH - 128;
  const cardH = 344;

  ctx.fillStyle = "#FFFFFF";
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
  ctx.fill();

  const innerX = cardX + 44;
  const innerW = cardW - 88;

  ctx.fillStyle = "#5C6370";
  ctx.font = `600 22px ${fonts.sans}`;
  ctx.fillText("ОПЛАЧЕННЫЙ МИКРО-ЛОТ", innerX, cardY + 56);

  ctx.fillStyle = "#111315";
  ctx.font = `700 38px ${fonts.sans}`;
  const lotLines = wrapLines(ctx, data.lotTitle, innerW, 2);
  lotLines.forEach((line, idx) => {
    ctx.fillText(line, innerX, cardY + 106 + idx * 46);
  });

  // Divider
  ctx.strokeStyle = "#E5E7EB";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, cardY + 186);
  ctx.lineTo(cardX + cardW - 44, cardY + 186);
  ctx.stroke();

  // Amount (left) & Clinic + ERIP (right)
  const amountStr = formatBYN(data.amountKop);
  ctx.fillStyle = "#5C6370";
  ctx.font = `600 22px ${fonts.sans}`;
  ctx.fillText("СУММА В КЛИНИКУ", innerX, cardY + 234);

  ctx.fillStyle = "#10B981";
  ctx.font = `700 54px ${fonts.mono}`;
  ctx.fillText(amountStr, innerX, cardY + 298, 360);

  const rightColX = innerX + 390;
  const rightColW = cardX + cardW - 44 - rightColX;
  ctx.fillStyle = "#5C6370";
  ctx.font = `600 22px ${fonts.sans}`;
  ctx.fillText("ВЕТКЛИНИКА", rightColX, cardY + 234);

  ctx.fillStyle = "#111315";
  ctx.font = `700 30px ${fonts.sans}`;
  ctx.fillText(
    truncateText(data.clinicName, 26),
    rightColX,
    cardY + 276,
    rightColW
  );

  ctx.fillStyle = "#5C6370";
  ctx.font = `500 24px ${fonts.mono}`;
  ctx.fillText(
    `ЕРИП: ${formatPublicEripTx(data.eripTxId)}`,
    rightColX,
    cardY + 314,
    rightColW
  );

  // 5. Quote / Impact Sentence
  const quoteText = `«Я закрыл(а) «${truncateText(data.lotTitle, 38)}» для ${truncateText(data.petName, 18)} на ${amountStr} напрямую в клинике ${truncateText(data.clinicName, 26)}»`;
  ctx.fillStyle = "#111315";
  ctx.font = `500 30px ${fonts.sans}`;
  const quoteLines = wrapLines(ctx, quoteText, CANVAS_WIDTH - 128, 3);
  quoteLines.forEach((line, idx) => {
    ctx.fillText(line, 64, 1502 + idx * 40);
  });

  // 6. Footer + Scannable QR Code
  const qrBoxSize = 252;
  const qrBoxX = CANVAS_WIDTH - 64 - qrBoxSize;
  const qrBoxY = 1612;

  ctx.fillStyle = "#FFFFFF";
  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 28);
  ctx.fill();

  const qrCanvas = document.createElement("canvas");
  await QRCode.toCanvas(qrCanvas, data.shareUrl, {
    width: 220,
    margin: 1,
    color: { dark: "#111315", light: "#FFFFFF" },
  });
  ctx.drawImage(qrCanvas, qrBoxX + 16, qrBoxY + 16, 220, 220);

  // Left footer metadata
  const footerMaxW = qrBoxX - 64 - 36;
  ctx.fillStyle = "rgba(17, 19, 21, 0.65)";
  ctx.font = `600 22px ${fonts.sans}`;
  ctx.fillText("ДОНОР", 64, 1656);

  ctx.fillStyle = "#111315";
  ctx.font = `700 38px ${fonts.sans}`;
  ctx.fillText(truncateText(cleanDonor, 24), 64, 1706, footerMaxW);

  ctx.fillStyle = "#111315";
  ctx.font = `600 26px ${fonts.mono}`;
  ctx.fillText(`Чек ${formatPublicEripTx(data.eripTxId)}`, 64, 1754, footerMaxW);

  ctx.fillStyle = "rgba(17, 19, 21, 0.8)";
  ctx.font = `600 26px ${fonts.sans}`;
  ctx.fillText("Сканируй QR, чтобы помочь питомцу", 64, 1814, footerMaxW);

  ctx.fillStyle = "rgba(17, 19, 21, 0.6)";
  ctx.font = `500 22px ${fonts.sans}`;
  ctx.fillText(
    "100% адресный платёж · без личных карт",
    64,
    1852,
    footerMaxW
  );

  return canvas;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Не удалось сформировать PNG"));
        }
      }, "image/png");
    } catch (err) {
      reject(err);
    }
  });
}

interface StoryGenerationResult {
  blob: Blob;
  corsFallbackUsed: boolean;
}

async function generateStoryPngBlob(
  data: ResolvedStoryData
): Promise<StoryGenerationResult> {
  try {
    const canvas = await renderStoryCanvas(data, { allowExternalPhoto: true });
    const blob = await canvasToPngBlob(canvas);
    return { blob, corsFallbackUsed: false };
  } catch (err) {
    // Only retry without external photo on canvas taint / image security error
    const isSecurityOrTaint =
      err instanceof DOMException && err.name === "SecurityError";
    if (!isSecurityOrTaint && !data.petPhotoUrl) {
      throw err;
    }
    const fallbackCanvas = await renderStoryCanvas(data, {
      allowExternalPhoto: false,
    });
    const blob = await canvasToPngBlob(fallbackCanvas);
    return { blob, corsFallbackUsed: Boolean(data.petPhotoUrl) };
  }
}

export function StoriesExport({
  caseItem,
  caseId,
  petName,
  petAge,
  species,
  petPhotoUrl,
  clinicName,
  lotTitle,
  amountKop,
  donorName,
  eripTxId,
  publicBaseUrl,
  isLoadingCase = false,
  onFallbackSvg,
  className,
}: StoriesExportProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [corsNotice, setCorsNotice] = useState<string | null>(null);
  const cachedBlobRef = useRef<Blob | null>(null);

  const itemId = caseItem?.id ?? caseId ?? null;
  const itemPetName = caseItem?.pet_name ?? petName ?? "Питомец";
  const itemPetAge = (caseItem?.pet_age ?? petAge ?? "").trim();
  const itemSpecies: Species = caseItem?.species ?? species ?? "cat";
  const itemPhotoUrl = (caseItem?.pet_photo_url ?? petPhotoUrl ?? "").trim();
  const itemClinicName =
    caseItem?.clinic_name ?? clinicName ?? "Ветклиника-партнёр";

  const resolvedData = useMemo<ResolvedStoryData>(() => {
    const normalizedId =
      itemId !== null && itemId !== undefined && String(itemId).trim() !== ""
        ? String(itemId).trim()
        : null;
    const configuredBase = (
      publicBaseUrl ??
      process.env.NEXT_PUBLIC_BASE_URL ??
      ""
    )
      .trim()
      .replace(/\/+$/, "");
    const windowOrigin =
      typeof window !== "undefined" ? window.location.origin : "";
    const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
      windowOrigin
    );
    const origin =
      configuredBase && (!windowOrigin || isLocalOrigin)
        ? configuredBase
        : windowOrigin || configuredBase || "https://lapaclearing.by";
    const shareUrl = normalizedId ? `${origin}/case/${normalizedId}` : origin;

    return {
      caseId: normalizedId,
      petName: itemPetName,
      petAge: itemPetAge,
      species: itemSpecies,
      petPhotoUrl: itemPhotoUrl,
      clinicName: itemClinicName,
      lotTitle,
      amountKop,
      donorName: donorName.trim() || "Добрый донор",
      eripTxId: eripTxId ?? null,
      shareUrl,
    };
  }, [
    itemId,
    itemPetName,
    itemPetAge,
    itemSpecies,
    itemPhotoUrl,
    itemClinicName,
    lotTitle,
    amountKop,
    donorName,
    eripTxId,
    publicBaseUrl,
  ]);

  useEffect(() => {
    if (isLoadingCase) {
      setRendering(true);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;

    setRendering(true);
    setError(null);
    setCorsNotice(null);
    cachedBlobRef.current = null;

    generateStoryPngBlob(resolvedData)
      .then(({ blob, corsFallbackUsed }) => {
        if (!active) return;
        cachedBlobRef.current = blob;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
        if (corsFallbackUsed) {
          setCorsNotice(
            "Внешнее фото недоступно для Canvas (CORS) — PNG собран с фирменной эмблемой. Вы также можете скачать SVG-версию."
          );
        }
        setRendering(false);
      })
      .catch(() => {
        if (!active) return;
        cachedBlobRef.current = null;
        setPreviewUrl(null);
        setRendering(false);
        setError(
          "Не удалось подготовить PNG-открытку с QR-кодом. Попробуйте SVG-версию ниже."
        );
      });

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [resolvedData, isLoadingCase]);

  async function handleDownloadPng() {
    if (isLoadingCase || rendering || !cachedBlobRef.current) return;
    setDownloading(true);
    setError(null);
    try {
      const blob = cachedBlobRef.current;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safePet = resolvedData.petName.replace(/[^a-zA-Zа-яА-Я0-9_-]+/g, "_");
      a.href = url;
      a.download = `lapaclearing-story-${safePet || "pet"}-9x16.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    } catch {
      setError("Не удалось сохранить PNG. Попробуйте SVG-версию ниже.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className={className ?? "space-y-3"}>
      {/* 9:16 Preview Thumbnail */}
      <div className="flex flex-col items-center rounded-2xl border border-gray-200 bg-canvas p-3">
        <div className="mb-2 flex w-full items-center justify-between text-xs text-muted">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <ImageSquare weight="duotone" className="h-4 w-4 text-ink" />
            Открытка для Stories · 9:16
          </span>
          <span className="font-mono text-[11px] tabular-nums">1080×1920 PNG</span>
        </div>

        <div className="relative flex aspect-[9/16] h-[320px] items-center justify-center overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm sm:h-[360px]">
          {rendering ? (
            <div className="flex flex-col items-center gap-2 px-4 text-center text-xs text-muted">
              <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-ink" />
              <span>Собираем PNG-открытку…</span>
            </div>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt={`Stories-открытка 9:16 для ${resolvedData.petName}`}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-4 text-center text-xs text-muted">
              <ImageSquare className="h-6 w-6 text-muted" />
              <span>Превью недоступно</span>
            </div>
          )}
        </div>
      </div>

      {/* Primary PNG download button */}
      <button
        type="button"
        onClick={() => void handleDownloadPng()}
        disabled={downloading || rendering || isLoadingCase || !previewUrl}
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-60"
      >
        <DownloadSimple weight="bold" className="h-4 w-4" />
        <span>
          {downloading || rendering || isLoadingCase
            ? "Готовим PNG…"
            : "Скачать открытку 9:16 (PNG)"}
        </span>
      </button>

      {corsNotice && !error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>{corsNotice}</span>
          {onFallbackSvg && (
            <button
              type="button"
              onClick={onFallbackSvg}
              className="font-semibold underline hover:text-amber-950"
            >
              Скачать SVG
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-danger-tint px-3 py-2 text-xs text-red-800"
        >
          <span>{error}</span>
          {onFallbackSvg && (
            <button
              type="button"
              onClick={onFallbackSvg}
              className="font-semibold underline hover:text-red-950"
            >
              Скачать SVG
            </button>
          )}
        </div>
      )}
    </div>
  );
}
