"use client";

import { Modal } from "./Modal";

import { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import {
  X,
  Copy,
  Check,
  Lightning,
  FileArrowUp,
  Clock,
  WarningCircle,
} from "@phosphor-icons/react";
import { formatBYN, type CaseItem, type LotItem } from "@/lib/types";
import { formatTimeLeft, generateIdempotencyKey, resolvePetPhotoUrl } from "./helpers";
import { ThankYouCard } from "./ThankYouCard";

interface PayLotModalProps {
  caseItem: CaseItem;
  lot: LotItem;
  holdToken: string;
  heldUntil: string;
  initialIdempotencyKey: string;
  onIdempotencyKeyChange: (key: string) => void;
  onClose: () => void;
  onPaid: () => Promise<void> | void;
}

type PayTab = "sandbox" | "receipt";

interface PaidSuccessState {
  donorName: string;
  eripTxId: string | null;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

export function PayLotModal({
  caseItem,
  lot,
  holdToken,
  heldUntil,
  initialIdempotencyKey,
  onIdempotencyKeyChange,
  onClose,
  onPaid,
}: PayLotModalProps) {
  const [tab, setTab] = useState<PayTab>("sandbox");
  const [donorName, setDonorName] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [paidSuccess, setPaidSuccess] = useState<PaidSuccessState | null>(null);

  const idempotencyKeyRef = useRef(initialIdempotencyKey);

  const eposPrefix = (caseItem.clinic_epos_prefix || "EPOS").replace(/-+$/, "");
  const eposCode = `${eposPrefix}-${caseItem.patient_card_no}-${lot.id}`;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, submitting]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const qrPayload = `ERIP|UNP:${caseItem.clinic_unp}|EPOS:${eposCode}|SUM:${(
      lot.amount_kop / 100
    ).toFixed(2)}|BYN`;
    QRCode.toDataURL(qrPayload, {
      width: 176,
      margin: 1,
      color: { dark: "#111315", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [caseItem.clinic_unp, eposCode, lot.amount_kop]);

  async function handleCopyEpos() {
    try {
      await navigator.clipboard.writeText(eposCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable on non-HTTPS origins
    }
  }

  function renewIdempotencyKey() {
    const key = generateIdempotencyKey();
    idempotencyKeyRef.current = key;
    onIdempotencyKeyChange(key);
  }

  async function handleSandboxPay() {
    if (submitting || Date.parse(heldUntil) <= Date.now()) return;
    setSubmitting(true);
    setError(null);
    const cleanName = donorName.trim() || "Добрый донор";
    try {
      const res = await fetch(`/api/lots/${lot.id}/pay-sandbox`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hold_token: holdToken,
          idempotency_key: idempotencyKeyRef.current,
          paid_by_name: cleanName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) {
          renewIdempotencyKey();
        }
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Не удалось провести оплату в песочнице."
        );
        return;
      }

      // A truncated/missing response is ambiguous. Keep the current key for retry.
      if (data?.ok !== true) throw new Error("Ответ не подтвердил оплату");
      const eripTx =
        typeof data?.erip_tx_id === "string"
          ? data.erip_tx_id
          : typeof data?.lot?.erip_tx_id === "string"
            ? data.lot.erip_tx_id
            : null;

      await onPaid();
      setPaidSuccess({ donorName: cleanName, eripTxId: eripTx });
    } catch {
      setError("Ошибка сети при оплате. Попробуйте ещё раз.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReceiptPay() {
    if (submitting || Date.parse(heldUntil) <= Date.now()) return;
    if (!selectedFile) {
      setError("Выберите изображение или PDF чека ЕРИП.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const cleanName = donorName.trim() || "Добрый донор";
    try {
      const fileBase64 = await readFileAsBase64(selectedFile);
      const res = await fetch(`/api/lots/${lot.id}/pay-receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hold_token: holdToken,
          idempotency_key: idempotencyKeyRef.current,
          paid_by_name: cleanName,
          file_base64: fileBase64,
          filename: selectedFile.name,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) {
          renewIdempotencyKey();
        }
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Чек не прошёл проверку. Проверьте УНП и сумму."
        );
        return;
      }

      // A truncated/missing response is ambiguous. Keep the current key for retry.
      if (data?.ok !== true) throw new Error("Ответ не подтвердил оплату");
      const eripTx =
        typeof data?.erip_tx_id === "string"
          ? data.erip_tx_id
          : typeof data?.lot?.erip_tx_id === "string"
            ? data.lot.erip_tx_id
            : null;

      await onPaid();
      setPaidSuccess({ donorName: cleanName, eripTxId: eripTx });
    } catch {
      setError("Не удалось отправить чек. Проверьте сеть и попробуйте снова.");
    } finally {
      setSubmitting(false);
    }
  }

  const timeLeft = formatTimeLeft(heldUntil, nowMs);
  const holdExpired = Date.parse(heldUntil) <= nowMs;

  return (
    <Modal titleId="pay-lot-modal-title" wide onDismiss={submitting ? undefined : onClose}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="pay-lot-modal-title"
              className="text-2xl font-semibold tracking-tight text-ink"
            >
              {paidSuccess ? "Спасибо за помощь!" : "Оплата микро-лота"}
            </h2>
            {!paidSuccess && timeLeft && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-held-tint px-2 py-0.5 font-mono text-xs font-semibold text-amber-800 tabular-nums">
                <Clock weight="bold" className="h-3.5 w-3.5" />
                <span>{timeLeft}</span>
              </span>
            )}
          </div>
          {!paidSuccess && (
            <p className="mt-1 text-sm text-muted">
              {lot.title} ·{" "}
              <span className="whitespace-nowrap font-mono font-semibold text-ink tabular-nums">
                {formatBYN(lot.amount_kop)}
              </span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Закрыть"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-gray-100 hover:text-ink disabled:opacity-40"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {paidSuccess ? (
        <div className="mt-4">
          <ThankYouCard
            caseItem={{
              ...caseItem,
              pet_photo_url: resolvePetPhotoUrl(
                caseItem.pet_photo_url,
                caseItem.species,
                caseItem.id
              ),
            }}
            donorName={paidSuccess.donorName}
            petName={caseItem.pet_name}
            species={caseItem.species}
            lotTitle={lot.title}
            amountKop={lot.amount_kop}
            clinicName={caseItem.clinic_name}
            eripTxId={paidSuccess.eripTxId}
            onDone={onClose}
          />
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* E-POS & QR block */}
          <div className="flex flex-col gap-4 border-y border-black/10 py-4 sm:flex-row sm:items-center">
            <div className="flex shrink-0 items-center justify-center">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR-код для оплаты через ЕРИП / E-POS"
                  width={132}
                  height={132}
                  className="h-[132px] w-[132px]"
                />
              ) : (
                <div className="h-[132px] w-[132px] animate-pulse rounded bg-gray-100" />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2 text-xs">
              <div>
                <div className="font-medium text-muted">Код E-POS</div>
                <div className="mt-0.5 flex items-center gap-2">
                  <code className="truncate rounded-md bg-white px-2 py-1 font-mono text-sm font-semibold text-ink tabular-nums">
                    {eposCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyEpos()}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-gray-50"
                  >
                    {copied ? (
                      <>
                        <Check weight="bold" className="h-3.5 w-3.5 text-paid" />
                        <span>Скопировано</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Копировать</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1 pt-1">
                <div>
                  <span className="text-muted">Клиника: </span>
                  <span className="font-semibold text-ink">{caseItem.clinic_name}</span>
                </div>
                <div>
                  <span className="text-muted">УНП: </span>
                  <span className="whitespace-nowrap font-mono font-semibold text-ink tabular-nums">
                    {caseItem.clinic_unp}
                  </span>
                </div>
                <div className="truncate">
                  <span className="text-muted">ЕРИП: </span>
                  <span className="text-ink">{caseItem.clinic_erip_path}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Donor Name Input */}
          <div>
            <label htmlFor="donor-name-input" className="block text-xs font-semibold text-ink">
              Ваше имя (для выписки и открытки)
            </label>
            <input
              id="donor-name-input"
              type="text"
              maxLength={60}
              value={donorName}
              onChange={(e) => setDonorName(e.target.value)}
              placeholder="Например, Алексей (или оставьте пустым)"
              className="mt-1 w-full rounded-xl border border-gray-200 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
            />
          </div>

          {/* Payment Method Tabs */}
          <div role="tablist" className="grid grid-cols-2 gap-1.5 rounded-xl bg-canvas p-1">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "sandbox"}
              onClick={() => {
                setTab("sandbox");
                setError(null);
              }}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                tab === "sandbox" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              <span>Песочница ЕРИП</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "receipt"}
              onClick={() => {
                setTab("receipt");
                setError(null);
              }}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                tab === "receipt" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              <FileArrowUp weight="bold" className="h-3.5 w-3.5" />
              <span>Загрузить чек ЕРИП (AI)</span>
            </button>
          </div>

          {holdExpired && (
            <p role="status" className="rounded-xl bg-held-tint p-3 text-sm text-amber-900">
              Время брони истекло. Закройте окно и заново забронируйте лот.
            </p>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-danger-tint px-3.5 py-2.5 text-xs font-medium text-red-700">
              <WarningCircle weight="fill" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {tab === "sandbox" ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted">
                Демо-режим имитирует мгновенный webhook от E-POS/ЕРИП на расчётный счёт
                клиники. Лот закроется сразу и попадёт в публичную выписку.
              </p>
              <button
                type="button"
                disabled={submitting || holdExpired}
                onClick={() => void handleSandboxPay()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
              >
                <Lightning weight="fill" className="h-4 w-4" />
                <span>
                  {submitting
                    ? "Проводим платёж..."
                    : `Оплатить ${formatBYN(lot.amount_kop)} в песочнице`}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted">
                Загрузите скриншот или PDF чека ЕРИП — Vision AI сверит УНП клиники (
                {caseItem.clinic_unp}), сумму и защитит от дубликата транзакции.
              </p>
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-canvas px-4 py-5 text-center transition-colors hover:border-ink">
                <FileArrowUp className="h-6 w-6 text-muted" />
                <span className="mt-2 text-xs font-semibold text-ink">
                  {selectedFile
                    ? selectedFile.name
                    : "Нажмите, чтобы выбрать файл чека (PNG, JPG, PDF)"}
                </span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => {
                    setSelectedFile(e.target.files?.[0] ?? null);
                    setError(null);
                  }}
                  className="sr-only"
                />
              </label>
              <button
                type="button"
                disabled={submitting || holdExpired || !selectedFile}
                onClick={() => void handleReceiptPay()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
              >
                <span>
                  {submitting ? "Проверяем чек через AI..." : "Отправить чек на проверку"}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
