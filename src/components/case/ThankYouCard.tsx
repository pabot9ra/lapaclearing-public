"use client";

import { useEffect, useMemo, useState } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import {
  formatBYN,
  type CaseItem,
  type Species,
} from "@/lib/types";
import {
  formatPublicEripTx,
  StoriesExport,
  type StoriesExportCaseRef,
} from "@/components/stories/StoriesExport";

interface ThankYouCardProps {
  donorName: string;
  petName: string;
  species: Species;
  lotTitle: string;
  amountKop: number;
  clinicName: string;
  eripTxId: string | null;
  onDone: () => void;
  caseItem?: Pick<
    CaseItem,
    "id" | "pet_name" | "pet_age" | "species" | "pet_photo_url" | "clinic_name"
  >;
  caseId?: number | string;
  petAge?: string;
  petPhotoUrl?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function buildThankYouSvg(
  props: Pick<
    ThankYouCardProps,
    | "donorName"
    | "petName"
    | "species"
    | "lotTitle"
    | "amountKop"
    | "clinicName"
    | "eripTxId"
  >
): string {
  const donor = escapeXml(truncateText(props.donorName || "Добрый донор", 28));
  const pet = escapeXml(truncateText(props.petName, 24));
  const lot = escapeXml(truncateText(props.lotTitle, 38));
  const amount = escapeXml(formatBYN(props.amountKop));
  const clinic = escapeXml(truncateText(props.clinicName, 34));
  const tx = escapeXml(formatPublicEripTx(props.eripTxId));
  const quoteLine1 = `«${donor} оплатил мне процедуру —`;
  const quoteLine2 =
    props.species === "dog"
      ? "теперь я должен ему самый тёплый хвост!»"
      : "теперь я должен ему двойное мурчание!»";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 800" width="640" height="800">
  <rect width="640" height="800" rx="32" fill="#111315" />
  <rect x="28" y="28" width="584" height="744" rx="24" fill="#FFFFFF" />
  <!-- Top brand strip -->
  <rect x="28" y="28" width="584" height="104" rx="24" fill="#FFDD2D" />
  <rect x="28" y="108" width="584" height="24" fill="#FFDD2D" />
  <text x="64" y="76" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="22" font-weight="700" fill="#111315">ЛАПАКЛИРИНГ · РБ</text>
  <text x="64" y="106" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="14" font-weight="500" fill="#111315">Прямая оплата ветсчёта через ЕРИП / E-POS</text>
  <!-- Verified badge -->
  <rect x="64" y="160" width="214" height="36" rx="18" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5" />
  <text x="84" y="183" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="14" font-weight="600" fill="#065F46">ОПЛАЧЕНО НАПРЯМУЮ ✓</text>
  <!-- Pet headline -->
  <text x="64" y="252" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="42" font-weight="700" fill="#111315">Спасибо от ${pet}!</text>
  <!-- Quote card -->
  <rect x="64" y="284" width="512" height="122" rx="18" fill="#F7F7F8" stroke="#E5E7EB" stroke-width="1.5" />
  <text x="88" y="332" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="20" font-weight="600" fill="#111315">${quoteLine1}</text>
  <text x="88" y="366" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="20" font-weight="600" fill="#111315">${quoteLine2}</text>
  <!-- Receipt details -->
  <text x="64" y="456" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="13" font-weight="600" fill="#5C6370">ОПЛАЧЕННЫЙ МИКРО-ЛОТ</text>
  <text x="64" y="486" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="22" font-weight="700" fill="#111315">${lot}</text>
  <line x1="64" y1="514" x2="576" y2="514" stroke="#E5E7EB" stroke-width="1.5" />
  <text x="64" y="552" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="13" font-weight="600" fill="#5C6370">СУММА</text>
  <text x="64" y="592" font-family="IBM Plex Mono, monospace" font-size="36" font-weight="700" fill="#10B981">${amount}</text>
  <text x="340" y="552" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="13" font-weight="600" fill="#5C6370">ДОНОР</text>
  <text x="340" y="586" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="22" font-weight="700" fill="#111315">${donor}</text>
  <line x1="64" y1="624" x2="576" y2="624" stroke="#E5E7EB" stroke-width="1.5" />
  <text x="64" y="660" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="14" font-weight="600" fill="#111315">Клиника: ${clinic}</text>
  <text x="64" y="688" font-family="IBM Plex Mono, monospace" font-size="13" font-weight="500" fill="#5C6370">Транзакция ЕРИП: ${tx}</text>
  <text x="64" y="738" font-family="IBM Plex Sans, system-ui, sans-serif" font-size="13" font-weight="500" fill="#5C6370">lapaclearing · 100% адресная помощь без личных карт</text>
</svg>`;
}

function getCaseIdFromPathname(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/case\/(\d+)/);
  return match ? match[1] : null;
}

export function ThankYouCard(props: ThankYouCardProps) {
  const [fetchedCase, setFetchedCase] = useState<StoriesExportCaseRef | null>(
    null
  );
  const [enrichmentDone, setEnrichmentDone] = useState(false);

  const explicitCaseId =
    props.caseItem?.id !== undefined
      ? String(props.caseItem.id)
      : props.caseId !== undefined
        ? String(props.caseId)
        : null;

  const needsCaseEnrichment =
    !props.caseItem && (!props.petPhotoUrl || !props.petAge || !explicitCaseId);

  useEffect(() => {
    if (!needsCaseEnrichment) {
      setEnrichmentDone(true);
      return;
    }
    const idToFetch = explicitCaseId ?? getCaseIdFromPathname();
    if (!idToFetch) {
      setEnrichmentDone(true);
      return;
    }

    setEnrichmentDone(false);
    const controller = new AbortController();
    fetch(`/api/cases/${encodeURIComponent(idToFetch)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const item = data?.case as CaseItem | undefined;
        if (!item) return;
        setFetchedCase({
          id: item.id,
          pet_name: item.pet_name,
          pet_age: item.pet_age,
          species: item.species,
          pet_photo_url: item.pet_photo_url,
          clinic_name: item.clinic_name,
        });
      })
      .catch(() => {
        // Non-blocking: StoriesExport renders gracefully with prop data + fallback hero
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setEnrichmentDone(true);
        }
      });

    return () => controller.abort();
  }, [explicitCaseId, needsCaseEnrichment]);

  function handleDownloadSvg() {
    const svgMarkup = buildThankYouSvg(props);
    const blob = new Blob([svgMarkup], {
      type: "image/svg+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safePet = props.petName.replace(/[^a-zA-Zа-яА-Я0-9_-]+/g, "_");
    a.href = url;
    a.download = `lapaclearing-${safePet || "pet"}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const resolvedCaseId =
    props.caseItem?.id ??
    props.caseId ??
    fetchedCase?.id ??
    getCaseIdFromPathname();

  const storyCaseItem = useMemo<StoriesExportCaseRef | undefined>(() => {
    if (props.caseItem) return props.caseItem;
    if (!fetchedCase) return undefined;
    return {
      ...fetchedCase,
      pet_name: props.petName || fetchedCase.pet_name,
      species: props.species || fetchedCase.species,
      clinic_name: props.clinicName || fetchedCase.clinic_name,
      pet_age: props.petAge ?? fetchedCase.pet_age,
      pet_photo_url: props.petPhotoUrl ?? fetchedCase.pet_photo_url,
    };
  }, [
    props.caseItem,
    fetchedCase,
    props.petName,
    props.species,
    props.clinicName,
    props.petAge,
    props.petPhotoUrl,
  ]);

  const isLoadingCase = needsCaseEnrichment && !enrichmentDone;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2.5 rounded-xl border border-paid/30 bg-paid-tint px-4 py-3 text-sm font-semibold text-ink">
        <span>
          Оплата {formatBYN(props.amountKop)} зачтена! Сумма сбора обновлена.
        </span>
      </div>

      {/* Primary 9:16 Stories PNG preview + export */}
      <StoriesExport
        caseItem={storyCaseItem}
        caseId={resolvedCaseId}
        petName={props.petName}
        petAge={props.petAge}
        species={props.species}
        petPhotoUrl={props.petPhotoUrl}
        clinicName={props.clinicName}
        lotTitle={props.lotTitle}
        amountKop={props.amountKop}
        donorName={props.donorName}
        eripTxId={props.eripTxId}
        isLoadingCase={isLoadingCase}
        onFallbackSvg={handleDownloadSvg}
      />

      {/* Secondary fallback SVG link + Done button */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={handleDownloadSvg}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-muted underline-offset-4 transition-colors hover:bg-gray-50 hover:text-ink hover:underline"
        >
          <DownloadSimple weight="bold" className="h-3.5 w-3.5" />
          <span>Скачать облегчённую открытку (SVG)</span>
        </button>

        <button
          type="button"
          onClick={props.onDone}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-200 bg-white px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-gray-50"
        >
          Готово
        </button>
      </div>
    </div>
  );
}
