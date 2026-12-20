"use client";

import { useState, useEffect, useMemo, useCallback, type FormEvent, type ChangeEvent } from "react";
import Link from "next/link";
import { PetPhotoPicker } from "./PetPhotoPicker";
import {
  PawPrint,
  FileText,
  ShieldWarning,
  ShieldCheck,
  WarningOctagon,
  Plus,
  Trash,
  UploadSimple,
  CheckCircle,
  ArrowRight,
  Cat,
  Dog,
  Hospital,
  SpinnerGap,
  LinkSimple,
} from "@phosphor-icons/react";
import {
  formatBYN,
  type AnalysisResult,
  type Clinic,
  type CaseItem,
  type LotCategory,
  type Species,
} from "@/lib/types";

type UploadTab = "quick" | "invoice";

interface DraftLot {
  uid: string;
  title: string;
  category: LotCategory | string;
  amountByn: string;
}

const LOT_CATEGORIES: LotCategory[] = [
  "Диагностика",
  "Операция",
  "Стационар",
  "Препараты",
  "Корм и уход",
];

const PHOTO_PRESETS: Array<{ url: string; label: string; species: Species }> = [
  { url: "/fixtures/pet-cat-1.svg", label: "Кот 1", species: "cat" },
  { url: "/fixtures/pet-dog-1.svg", label: "Собака 1", species: "dog" },
  { url: "/fixtures/pet-cat-2.svg", label: "Кот 2", species: "cat" },
  { url: "/fixtures/pet-dog-2.svg", label: "Собака 2", species: "dog" },
];

const FALLBACK_CLINICS: Clinic[] = [
  {
    id: 1,
    name: "Доктор Вет",
    unp: "190736818",
    erip_path: "Платежи → Ветклиники → Доктор Вет",
    epos_prefix: "DV",
    verified: true,
  },
  {
    id: 2,
    name: "Альфа-Вет",
    unp: "191470281",
    erip_path: "Платежи → Ветклиники → Альфа-Вет",
    epos_prefix: "AV",
    verified: true,
  },
  {
    id: 3,
    name: "Сас Энимал Сервис",
    unp: "192154903",
    erip_path: "Платежи → Ветклиники → Сас Энимал Сервис",
    epos_prefix: "SAS",
    verified: true,
  },
];

function parseBynToKopecks(raw: string): number {
  const normalized = raw.replace(",", ".").replace(/[^\d.]/g, "");
  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function kopecksToBynInput(kop: number): string {
  const safe = Number.isFinite(kop) ? Math.round(kop) : 0;
  return (safe / 100).toFixed(2).replace(/\.00$/, "");
}

function makeUid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeCardNo(): string {
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `DV-2026-${suffix}`;
}

export function UploadFlow() {
  const [activeTab, setActiveTab] = useState<UploadTab>("quick");

  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [clinicsLoading, setClinicsLoading] = useState(true);

  // Form state
  const [petName, setPetName] = useState("");
  const [petAge, setPetAge] = useState("2 года");
  const [species, setSpecies] = useState<Species>("cat");
  const [clinicId, setClinicId] = useState<number>(1);
  const [patientCardNo, setPatientCardNo] = useState<string>(() => makeCardNo());
  const [story, setStory] = useState("");
  const [petPhotoUrl, setPetPhotoUrl] = useState("/fixtures/pet-cat-1.svg");
  const [customPhotoUrl, setCustomPhotoUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [publishImmediately, setPublishImmediately] = useState(true);
  const [lots, setLots] = useState<DraftLot[]>([
    { uid: "lot-1", title: "Первичный осмотр и рентген", category: "Диагностика", amountByn: "35" },
    { uid: "lot-2", title: "Капельница и препараты", category: "Препараты", amountByn: "20" },
  ]);

  // Invoice AI & Antifraud state
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [uploadedFilename, setUploadedFilename] = useState<string | null>(null);

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdCase, setCreatedCase] = useState<CaseItem | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadClinics() {
      setClinicsLoading(true);
      try {
        const res = await fetch("/api/clinics", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const list: Clinic[] = Array.isArray(data?.clinics)
          ? data.clinics
          : Array.isArray(data)
            ? data
            : [];
        if (!cancelled) {
          const effective = list.length > 0 ? list : FALLBACK_CLINICS;
          setClinics(effective);
          setClinicId((prev) =>
            effective.some((c) => c.id === prev) ? prev : effective[0].id
          );
        }
      } catch {
        if (!cancelled) {
          setClinics(FALLBACK_CLINICS);
          setClinicId(FALLBACK_CLINICS[0].id);
        }
      } finally {
        if (!cancelled) setClinicsLoading(false);
      }
    }
    loadClinics();
    return () => {
      cancelled = true;
    };
  }, []);

  const totalKop = useMemo(
    () => lots.reduce((sum, lot) => sum + parseBynToKopecks(lot.amountByn), 0),
    [lots]
  );

  const invoiceMismatch = useMemo(() => {
    if (!analysis || analysis.blocked) return false;
    return totalKop !== analysis.total_kop;
  }, [analysis, totalKop]);

  const effectivePhotoUrl = customPhotoUrl.trim() || petPhotoUrl;

  const handleSpeciesChange = (next: Species) => {
    setSpecies(next);
    if (!photoUploading && !customPhotoUrl.trim() && !petPhotoUrl.startsWith("/api/pet-photo/")) {
      setPetPhotoUrl(next === "cat" ? "/fixtures/pet-cat-1.svg" : "/fixtures/pet-dog-1.svg");
    }
  };

  const addLot = () => {
    if (lots.length >= 20) return;
    setLots((prev) => [
      ...prev,
      { uid: makeUid(), title: "", category: "Препараты", amountByn: "15" },
    ]);
  };

  const removeLot = (uid: string) => {
    if (lots.length <= 1) return;
    setLots((prev) => prev.filter((item) => item.uid !== uid));
  };

  const updateLot = (uid: string, patch: Partial<DraftLot>) => {
    setLots((prev) =>
      prev.map((item) => (item.uid === uid ? { ...item, ...patch } : item))
    );
  };

  const runInvoiceAnalysis = useCallback(
    async (payload: {
      fixture?: "valid" | "fake_unp" | "duplicate" | "sum_mismatch";
      file_base64?: string;
      filename?: string;
    }) => {
      setAnalyzing(true);
      setAnalyzeError(null);
      setSubmitError(null);
      setCreatedCase(null);
      try {
        const res = await fetch("/api/invoices/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            typeof data?.error === "string"
              ? data.error
              : `Ошибка анализа счёта (HTTP ${res.status})`
          );
        }

        const result: AnalysisResult = data?.analysis ?? data;
        setAnalysis(result);

        if (!result.blocked) {
          // Prefill clinic, card number, and micro-lots from verified invoice
          if (result.clinic_unp) {
            const matchedClinic = clinics.find((c) => c.unp === result.clinic_unp);
            if (matchedClinic) {
              setClinicId(matchedClinic.id);
            }
          }
          if (result.patient_card_no) {
            setPatientCardNo(result.patient_card_no);
          }
          if (Array.isArray(result.lots) && result.lots.length > 0) {
            setLots(
              result.lots.map((l) => ({
                uid: makeUid(),
                title: l.title,
                category: l.category || "Диагностика",
                amountByn: kopecksToBynInput(l.amount_kop),
              }))
            );
          }
          if (!petName.trim()) {
            setPetName("Персик");
          }
          if (!story.trim()) {
            setStory(
              "Счёт проверен системой AI-антифрода. Питомцу требуется адресная оплата ветеринарных процедур напрямую на расчётный счёт клиники."
            );
          }
        }
      } catch (err) {
        setAnalyzeError(
          err instanceof Error
            ? err.message
            : "Не удалось проанализировать счёт. Попробуйте фикстуру."
        );
      } finally {
        setAnalyzing(false);
      }
    },
    [clinics, petName, story]
  );

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadedFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const base64 = raw.includes(",") ? raw.split(",")[1] : raw;
      runInvoiceAnalysis({ file_base64: base64, filename: file.name });
    };
    reader.readAsDataURL(file);
  };

  const resetFormForNewPet = () => {
    if (photoUploading) return;
    if (petPhotoUrl.startsWith("/api/pet-photo/")) {
      setPetPhotoUrl(species === "cat" ? "/fixtures/pet-cat-1.svg" : "/fixtures/pet-dog-1.svg");
    }
    setCreatedCase(null);
    setSubmitError(null);
    setAnalysis(null);
    setUploadedFilename(null);
    setPetName("");
    setPetAge("2 года");
    setStory("");
    setPatientCardNo(makeCardNo());
    setLots([
      { uid: makeUid(), title: "Первичный осмотр и рентген", category: "Диагностика", amountByn: "35" },
      { uid: makeUid(), title: "Капельница и препараты", category: "Препараты", amountByn: "20" },
    ]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (photoUploading) return;
    setSubmitError(null);

    if (activeTab === "invoice") {
      if (analyzing) {
        setSubmitError("Дождитесь завершения проверки счёта AI-антифродом.");
        return;
      }
      if (!analysis) {
        setSubmitError("Сначала загрузите счёт или выберите демо-фикстуру для проверки антифродом.");
        return;
      }
      if (analysis.blocked) {
        setSubmitError("Счёт заблокирован антифродом. Публикация невозможна.");
        return;
      }
    }

    if (petName.trim().length < 2) {
      setSubmitError("Укажите кличку питомца (минимум 2 символа).");
      return;
    }
    if (petAge.trim().length < 1) {
      setSubmitError("Укажите возраст питомца (например, «2 года»).");
      return;
    }
    if (story.trim().length < 10) {
      setSubmitError("Опишите историю и диагноз питомца (минимум 10 символов).");
      return;
    }
    if (patientCardNo.trim().length < 2) {
      setSubmitError("Укажите номер карты пациента в клинике.");
      return;
    }

    const preparedLots = lots.map((lot) => ({
      title: lot.title.trim(),
      category: lot.category.trim() || "Диагностика",
      amount_kop: parseBynToKopecks(lot.amountByn),
    }));

    if (preparedLots.length === 0) {
      setSubmitError("Добавьте хотя бы один микро-лот.");
      return;
    }
    for (const l of preparedLots) {
      if (l.title.length < 2) {
        setSubmitError("Название каждого микро-лота должно быть не короче 2 символов.");
        return;
      }
      if (l.amount_kop <= 0) {
        setSubmitError("Сумма каждого микро-лота должна быть больше 0 BYN.");
        return;
      }
    }

    if (activeTab === "invoice" && analysis && !analysis.blocked) {
      const sumKop = preparedLots.reduce((acc, l) => acc + l.amount_kop, 0);
      if (sumKop !== analysis.total_kop) {
        setSubmitError(
          `Сумма микро-лотов (${formatBYN(sumKop)}) должна совпадать с итогом проверенного счёта (${formatBYN(analysis.total_kop)}).`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const bodyPayload = {
        analysis_id:
          activeTab === "invoice" && analysis && !analysis.blocked
            ? analysis.analysis_id
            : undefined,
        pet_name: petName.trim(),
        pet_age: petAge.trim(),
        species,
        pet_photo_url: effectivePhotoUrl,
        story: story.trim(),
        clinic_id: Number(clinicId),
        patient_card_no: patientCardNo.trim(),
        publish_immediately: publishImmediately,
        lots: preparedLots,
      };

      const res = await fetch("/api/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : `Не удалось сохранить кейс (HTTP ${res.status})`
        );
      }

      const saved: CaseItem = data?.case ?? data;
      setCreatedCase(saved);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Ошибка при создании кейса."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isSubmitDisabled =
    photoUploading ||
    submitting ||
    (activeTab === "invoice" && (analyzing || !analysis || Boolean(analysis.blocked))) ||
    (activeTab === "invoice" && invoiceMismatch);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Header */}
      <h1 className="page-title">
        Добавить питомца
      </h1>

      {/* Success Banner */}
      {createdCase && (
        <section className="rounded-2xl border border-paid/40 bg-paid-tint p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle weight="fill" className="mt-0.5 h-6 w-6 shrink-0 text-paid" />
              <div className="space-y-1">
                <h2 className="text-xl font-semibold text-ink">
                  Питомец «{createdCase.pet_name}» добавлен
                </h2>
                <p className="text-sm text-ink/80">
                  {createdCase.status === "active"
                    ? "Кейс сразу опубликован в каталоге — можно перейти на карточку и оплатить любой микро-лот."
                    : "Кейс отправлен в кабинет ветклиники на подтверждение долга (статус «На проверке»)."}
                </p>
                <div className="font-mono text-xs text-muted tabular-nums">
                  ID #{createdCase.id} · Сумма сбора: {formatBYN(createdCase.total_kop)}
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:shrink-0 sm:flex-row">
              <Link
                href={`/case/${createdCase.id}`}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover"
              >
                <span>Открыть карточку</span>
                <ArrowRight weight="bold" className="h-4 w-4" />
              </Link>
              {createdCase.status === "pending_clinic" ? (
                <Link
                  href="/clinic"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-gray-50"
                >
                  В кабинет клиники
                </Link>
              ) : (
                <Link
                  href="/"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-gray-50"
                >
                  В каталог
                </Link>
              )}
            </div>
          </div>
          <div className="mt-4 border-t border-paid/20 pt-3">
            <button
              type="button"
              onClick={resetFormForNewPet}
              className="text-xs font-semibold text-ink underline underline-offset-4 hover:text-muted"
            >
              Добавить ещё одного питомца
            </button>
          </div>
        </section>
      )}

      {/* Mode Switcher Tabs */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/5 p-1">
        <button
          type="button"
          onClick={() => {
            setActiveTab("quick");
            setSubmitError(null);
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-1 py-2.5 text-sm font-semibold transition-colors ${
            activeTab === "quick"
              ? "bg-white text-ink shadow-sm"
              : "text-muted hover:bg-gray-100 hover:text-ink"
          }`}
        >
          <PawPrint weight={activeTab === "quick" ? "fill" : "regular"} className="h-4 w-4 shrink-0" />
          <span>Вручную</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab("invoice");
            setSubmitError(null);
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-1 py-2.5 text-sm font-semibold transition-colors ${
            activeTab === "invoice"
              ? "bg-white text-ink shadow-sm"
              : "text-muted hover:bg-gray-100 hover:text-ink"
          }`}
        >
          <ShieldCheck weight={activeTab === "invoice" ? "fill" : "regular"} className="h-4 w-4 shrink-0" />
          <span>Загрузить счёт</span>
        </button>
      </div>

      {/* Tab 2: Invoice Upload & AI Antifraud Panel */}
      {activeTab === "invoice" && (
        <section className="space-y-4 surface p-5">
          <h2 className="text-xl font-semibold text-ink">
            Проверка счёта клиники
          </h2>

          {/* File upload */}
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-canvas px-4 py-5 text-center transition-colors hover:border-ink">
            <UploadSimple className="h-6 w-6 text-muted" />
            <div className="text-sm font-semibold text-ink">
              {uploadedFilename ? `Файл: ${uploadedFilename}` : "Загрузить фото или скан счёта"}
            </div>
            <input
              type="file"
              accept="image/*,.pdf"
              onChange={handleFileChange}
              className="hidden"
              disabled={analyzing}
            />
          </label>

          {/* 3 Instant Demo Fixture Buttons */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted">
              Демо-счета для мгновенной проверки
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  setUploadedFilename("invoice-doctor-vet-valid.pdf");
                  runInvoiceAnalysis({ fixture: "valid" });
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-left text-xs font-semibold text-ink transition-colors hover:border-ink hover:bg-gray-50 disabled:opacity-50"
              >
                <FileText weight="duotone" className="h-4 w-4 shrink-0 text-paid" />
                <span>Валидный счёт «Доктор Вет»</span>
              </button>

              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  setUploadedFilename("invoice-fake-unp.jpg");
                  runInvoiceAnalysis({ fixture: "fake_unp" });
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-danger/30 bg-danger-tint px-3 py-2.5 text-left text-xs font-semibold text-danger transition-colors hover:bg-red-100 disabled:opacity-50"
              >
                <ShieldWarning weight="fill" className="h-4 w-4 shrink-0" />
                <span>Поддельный УНП</span>
              </button>

              <button
                type="button"
                disabled={analyzing}
                onClick={() => {
                  setUploadedFilename("invoice-duplicate-mismatch.jpg");
                  runInvoiceAnalysis({ fixture: "duplicate" });
                }}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-danger/30 bg-danger-tint px-3 py-2.5 text-left text-xs font-semibold text-danger transition-colors hover:bg-red-100 disabled:opacity-50"
              >
                <WarningOctagon weight="fill" className="h-4 w-4 shrink-0" />
                <span>Дубликат / несовпадение суммы</span>
              </button>
            </div>
          </div>

          {analyzing && (
            <div className="flex items-center gap-2.5 rounded-xl border border-gray-200 bg-canvas px-4 py-3 text-sm font-medium text-ink">
              <SpinnerGap className="h-4 w-4 animate-spin text-ink" />
              <span>Проверяем УНП, дубликаты и разбиваем счёт на микро-лоты…</span>
            </div>
          )}

          {analyzeError && (
            <div className="rounded-xl border border-danger/40 bg-danger-tint px-4 py-3 text-sm font-medium text-danger">
              {analyzeError}
            </div>
          )}

          {/* Antifraud BLOCKED Alert Box */}
          {analysis && analysis.blocked && (
            <div
              role="alert"
              className="space-y-3 rounded-xl border-2 border-danger bg-danger-tint p-4"
            >
              <div className="flex items-start gap-3">
                <WarningOctagon weight="fill" className="mt-0.5 h-6 w-6 shrink-0 text-danger" />
                <div className="space-y-1">
                  <div className="text-base font-semibold text-danger">
                    АНТИФРОД: СЧЁТ ЗАБЛОКИРОВАН
                  </div>
                  <p className="text-xs font-medium text-ink/80">
                    Публикация кейса по этому документу запрещена. Выявлены критические нарушения:
                  </p>
                </div>
              </div>

              <ul className="space-y-1.5 pl-9">
                {(analysis.fraud_flags.length > 0
                  ? analysis.fraud_flags
                  : ["Документ не прошёл серверную проверку антифрода."]
                ).map((flag, idx) => (
                  <li
                    key={idx}
                    className="list-disc text-sm font-semibold text-danger"
                  >
                    {flag}
                  </li>
                ))}
              </ul>

              <div className="grid grid-cols-1 gap-2 border-t border-danger/20 pt-3 font-mono text-xs text-ink/80 tabular-nums sm:grid-cols-3">
                <div>
                  <span className="text-muted">УНП: </span>
                  {analysis.clinic_unp || "—"}
                </div>
                <div>
                  <span className="text-muted">Карта: </span>
                  {analysis.patient_card_no || "—"}
                </div>
                <div>
                  <span className="text-muted">Итого: </span>
                  {formatBYN(analysis.total_kop)}
                </div>
              </div>
            </div>
          )}

          {/* Antifraud VALID Result */}
          {analysis && !analysis.blocked && (
            <div className="space-y-3 rounded-xl border border-paid/40 bg-paid-tint p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck weight="fill" className="h-5 w-5 text-paid" />
                  <span className="text-sm font-semibold text-ink">
                    Счёт прошёл антифрод-проверку
                  </span>
                </div>
                <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-medium text-muted">
                  {analysis.source === "vision_ai" ? "Vision AI" : "Офлайн-проверка"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 font-mono text-xs text-ink tabular-nums sm:grid-cols-3">
                <div>
                  <span className="text-muted">Клиника: </span>
                  {analysis.clinic_name || "Верифицирована"} ({analysis.clinic_unp})
                </div>
                <div>
                  <span className="text-muted">Карта: </span>
                  {analysis.patient_card_no}
                </div>
                <div>
                  <span className="text-muted">Итого: </span>
                  <strong>{formatBYN(analysis.total_kop)}</strong>
                </div>
              </div>

              <p className="text-xs text-ink/80">
                Поля клиники, карты пациента и микро-лоты заполнены ниже. Проверьте данные питомца и нажмите «Опубликовать».
              </p>
            </div>
          )}
        </section>
      )}

      {/* Main Pet & Micro-Lots Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-5 surface p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <h2 className="text-xl font-semibold text-ink">Карточка питомца и реквизиты</h2>
          {activeTab === "invoice" && analysis && !analysis.blocked && (
            <span className="inline-flex items-center gap-1 rounded-full bg-paid-tint px-2.5 py-1 font-mono text-[11px] font-semibold text-paid">
              <LinkSimple className="h-3.5 w-3.5" />
              Привязан счёт {analysis.analysis_id.slice(0, 8)}
            </span>
          )}
        </div>

        {/* Name, Age, Species */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="pet_name" className="block text-xs font-semibold text-ink">
              Кличка питомца *
            </label>
            <input
              id="pet_name"
              type="text"
              required
              placeholder="Например, Марсель"
              value={petName}
              onChange={(e) => setPetName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pet_age" className="block text-xs font-semibold text-ink">
              Возраст питомца *
            </label>
            <input
              id="pet_age"
              type="text"
              required
              placeholder="Например, 2 года"
              value={petAge}
              onChange={(e) => setPetAge(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
            />
          </div>
        </div>

        {/* Species toggle */}
        <div className="space-y-1.5">
          <span className="block text-xs font-semibold text-ink">Вид животного *</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSpeciesChange("cat")}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                species === "cat"
                  ? "border-ink bg-ink text-white"
                  : "border-gray-200 bg-white text-ink hover:bg-gray-50"
              }`}
            >
              <Cat weight={species === "cat" ? "fill" : "regular"} className="h-4 w-4" />
              <span>Кот</span>
            </button>
            <button
              type="button"
              onClick={() => handleSpeciesChange("dog")}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors ${
                species === "dog"
                  ? "border-ink bg-ink text-white"
                  : "border-gray-200 bg-white text-ink hover:bg-gray-50"
              }`}
            >
              <Dog weight={species === "dog" ? "fill" : "regular"} className="h-4 w-4" />
              <span>Собака</span>
            </button>
          </div>
        </div>

        {/* Clinic & Patient Card */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="clinic_id" className="block text-xs font-semibold text-ink">
              Ветклиника (получатель ЕРИП) *
            </label>
            <div className="relative">
              <select
                id="clinic_id"
                value={clinicId}
                onChange={(e) => setClinicId(Number(e.target.value))}
                disabled={clinicsLoading}
                className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-ink focus:border-ink focus:outline-none disabled:opacity-60"
              >
                {clinics.map((clinic) => (
                  <option key={clinic.id} value={clinic.id}>
                    {clinic.name} (УНП {clinic.unp})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="patient_card_no" className="block text-xs font-semibold text-ink">
              Номер карты пациента *
            </label>
            <input
              id="patient_card_no"
              type="text"
              required
              placeholder="DV-2026-4102"
              value={patientCardNo}
              onChange={(e) => setPatientCardNo(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 font-mono text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
            />
          </div>
        </div>

        {/* Story */}
        <div className="space-y-1.5">
          <label htmlFor="story" className="block text-xs font-semibold text-ink">
            История и диагноз *
          </label>
          <textarea
            id="story"
            required
            rows={3}
            placeholder="Кратко опишите, что случилось с питомцем и какое лечение назначила клиника (от 10 символов)..."
            value={story}
            onChange={(e) => setStory(e.target.value)}
            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
          />
        </div>

        {/* Pet Photo Preset Selector */}
        <div className="space-y-2">
          <span className="block text-xs font-semibold text-ink">Фото питомца</span>
          <div className="grid grid-cols-4 gap-2">
            {PHOTO_PRESETS.map((preset) => {
              const selected = !customPhotoUrl.trim() && petPhotoUrl === preset.url;
              return (
                <button
                  key={preset.url}
                  type="button"
                  disabled={photoUploading}
                  onClick={() => {
                    setCustomPhotoUrl("");
                    setPetPhotoUrl(preset.url);
                  }}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-colors ${
                    selected
                      ? "border-ink bg-brand/20"
                      : "border-gray-200 bg-canvas hover:border-gray-300"
                  }`}
                >
                  <img
                    src={preset.url}
                    alt={preset.label}
                    className="h-12 w-12 rounded-lg object-cover"
                  />
                  <span className="text-[11px] font-semibold text-ink">
                    {preset.label}
                  </span>
                </button>
              );
            })}
          </div>
          <PetPhotoPicker
            value={effectivePhotoUrl}
            busy={photoUploading}
            onBusyChange={setPhotoUploading}
            onPhoto={(url) => {
              setCustomPhotoUrl("");
              setPetPhotoUrl(url);
            }}
          />
          <input
            type="url"
            disabled={photoUploading}
            placeholder="Или вставьте свой URL фото (необязательно)"
            value={customPhotoUrl}
            onChange={(e) => setCustomPhotoUrl(e.target.value)}
            className="w-full min-h-[44px] rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
          />
        </div>

        {/* Micro-Lots List */}
        <div className="space-y-3 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">Процедуры и стоимость</h3>
            <div className="rounded-xl bg-canvas px-3 py-1.5 font-mono text-sm font-semibold text-ink tabular-nums">
              Итого: {formatBYN(totalKop)}
            </div>
          </div>

          <div className="space-y-2.5">
            {lots.map((lot, index) => (
              <div
                key={lot.uid}
                className="grid grid-cols-1 gap-2 border-b border-black/10 pb-3 last:border-0 sm:grid-cols-12 sm:items-center"
              >
                <div className="sm:col-span-5">
                  <label className="sr-only">Название процедуры #{index + 1}</label>
                  <input
                    type="text"
                    required
                    placeholder="Например, Рентген лапы"
                    value={lot.title}
                    onChange={(e) => updateLot(lot.uid, { title: e.target.value })}
                    className="w-full min-h-[44px] rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="sr-only">Категория</label>
                  <select
                    value={lot.category}
                    onChange={(e) => updateLot(lot.uid, { category: e.target.value })}
                    className="w-full min-h-[44px] rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-ink focus:border-ink focus:outline-none"
                  >
                    {LOT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 sm:col-span-3">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      placeholder="35"
                      value={lot.amountByn}
                      onChange={(e) => updateLot(lot.uid, { amountByn: e.target.value })}
                      className="w-full min-h-[44px] rounded-lg border border-gray-200 bg-white py-2 pl-3 pr-11 font-mono text-sm font-semibold text-ink tabular-nums focus:border-ink focus:outline-none"
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-muted">
                      BYN
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeLot(lot.uid)}
                    disabled={lots.length <= 1}
                    aria-label="Удалить лот"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-muted transition-colors hover:border-danger/40 hover:text-danger disabled:opacity-30"
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addLot}
            disabled={lots.length >= 20}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-gray-50 disabled:opacity-40"
          >
            <Plus weight="bold" className="h-3.5 w-3.5" />
            <span>Добавить микро-лот</span>
          </button>

          {activeTab === "invoice" && invoiceMismatch && analysis && (
            <div className="rounded-xl border border-danger/40 bg-danger-tint px-3.5 py-2.5 text-xs font-semibold text-danger">
              Сумма микро-лотов ({formatBYN(totalKop)}) не совпадает с итогом проверенного счёта ({formatBYN(analysis.total_kop)}). Скорректируйте суммы, чтобы опубликовать.
            </div>
          )}
        </div>

        {/* Publish Immediately Checkbox */}
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 bg-canvas p-3.5">
          <input
            type="checkbox"
            checked={publishImmediately}
            onChange={(e) => setPublishImmediately(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
          />
          <div className="space-y-0.5">
            <div className="text-sm font-semibold text-ink">
              Опубликовать сразу в каталог
            </div>
            <div className="text-xs text-muted">
              {publishImmediately
                ? "Питомец сразу появится на главной витрине со статусом «Активен» — можно тестировать оплату."
                : "Заявка уйдёт в кабинет ветклиники (/clinic) со статусом «На проверке» до подтверждения врачом."}
            </div>
          </div>
        </label>

        {submitError && (
          <div className="rounded-xl border border-danger/40 bg-danger-tint px-4 py-3 text-sm font-medium text-danger">
            {submitError}
          </div>
        )}

        {/* Submit CTA */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs text-muted">
            <Hospital className="h-4 w-4 shrink-0" />
            <span>Деньги идут напрямую на р/с клиники через ЕРИП</span>
          </div>
          <button
            type="submit"
            disabled={isSubmitDisabled}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-6 py-3 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {submitting ? (
              <>
                <SpinnerGap className="h-4 w-4 animate-spin" />
                <span>Сохраняем…</span>
              </>
            ) : (
              <>
                <span>
                  {publishImmediately
                    ? "Опубликовать в каталог"
                    : "Отправить в клинику на проверку"}
                </span>
                <ArrowRight weight="bold" className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
