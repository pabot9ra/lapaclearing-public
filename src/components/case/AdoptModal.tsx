"use client";

import { Modal } from "./Modal";

import { useState, useEffect } from "react";
import { CheckCircle, Heart, X } from "@phosphor-icons/react";
import type { CaseItem } from "@/lib/types";

interface AdoptModalProps {
  caseItem: CaseItem;
  onClose: () => void;
  onStale: () => void;
  onSuccess: (newAdoptionCount: number) => void;
}

export function AdoptModal({ caseItem, onClose, onStale, onSuccess }: AdoptModalProps) {
  const [applicantName, setApplicantName] = useState("");
  const [contact, setContact] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  async function submitAdoption(quick: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        demo_epoch: caseItem.demo_epoch,
        applicant_name: quick
          ? applicantName.trim() || "Гость"
          : applicantName.trim() || "Гость",
        contact: quick ? contact.trim() : contact.trim(),
        message: !quick && message.trim() ? message.trim() : "Интересно забрать в семью",
      };

      const res = await fetch(`/api/cases/${caseItem.id}/adopt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 || res.status === 404) {
        onStale();
        return;
      }
      if (!res.ok) {
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Не удалось отправить отклик. Попробуйте ещё раз."
        );
        return;
      }

      const nextCount =
        typeof data?.adoption_count === "number"
          ? data.adoption_count
          : caseItem.adoption_count + 1;
      onSuccess(nextCount);
      setDone(true);
    } catch {
      setError("Ошибка сети. Проверьте подключение и попробуйте снова.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal titleId="adopt-modal-title" onDismiss={onClose}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="adopt-modal-title"
            className="text-2xl font-semibold tracking-tight text-ink"
          >
            Забрать в семью: {caseItem.pet_name}
          </h2>
          <p className="mt-1 text-xs text-muted">
            {caseItem.pet_age} · {caseItem.clinic_name}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-gray-100 hover:text-ink"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {done ? (
        <div className="mt-5 space-y-4">
          <div className="rounded-xl border border-emerald-200 bg-paid-tint p-4">
            <div className="flex items-center gap-2 font-semibold text-emerald-900">
              <CheckCircle weight="fill" className="h-5 w-5 text-paid" />
              <span>Отклик сохранён!</span>
            </div>
            <p className="mt-1.5 text-sm text-emerald-800">
              Спасибо за интерес к «{caseItem.pet_name}». Волонтёр и клиника видят ваш отклик в
              системе.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-ink hover:bg-brand-hover"
          >
            Готово
          </button>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          {/* 1-click quick action */}
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitAdoption(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-brand-hover disabled:opacity-50"
          >
            <Heart weight="fill" className="h-4 w-4 text-ink" />
            <span>
              {submitting ? "Сохраняем отклик..." : "Мне интересно забрать (в 1 клик)"}
            </span>
          </button>

          <div className="flex items-center gap-3 text-xs text-muted">
            <div className="h-px flex-1 bg-gray-200" />
            <span>или оставьте контакт</span>
            <div className="h-px flex-1 bg-gray-200" />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitAdoption(false);
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="adopt-name" className="block text-xs font-semibold text-ink">
                Ваше имя (опционально)
              </label>
              <input
                id="adopt-name"
                type="text"
                maxLength={60}
                value={applicantName}
                onChange={(e) => setApplicantName(e.target.value)}
                placeholder="Гость"
                className="mt-1 w-full rounded-xl border border-gray-200 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="adopt-contact" className="block text-xs font-semibold text-ink">
                Телефон или Telegram (опционально)
              </label>
              <input
                id="adopt-contact"
                type="text"
                maxLength={100}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="+375 29 ... или @username"
                className="mt-1 w-full rounded-xl border border-gray-200 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="adopt-message" className="block text-xs font-semibold text-ink">
                Комментарий (опционально)
              </label>
              <textarea
                id="adopt-message"
                rows={2}
                maxLength={500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Интересно забрать в семью"
                className="mt-1 w-full resize-none rounded-xl border border-gray-200 bg-canvas px-3.5 py-2 text-sm text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-danger-tint px-3.5 py-2.5 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-gray-50 disabled:opacity-50"
            >
              Отправить с контактом
            </button>
          </form>
        </div>
      )}
    </Modal>
  );
}
