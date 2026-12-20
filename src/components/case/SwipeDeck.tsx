"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle,
  Heart,
  X,
  ArrowRight,
  ArrowCounterClockwise,
  PawPrint,
} from "@phosphor-icons/react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import type { CaseItem } from "@/lib/types";
import { PetCard } from "./PetCard";
import { addFavoriteId } from "../FavoriteToggle";
import { spring } from "../Motion";

interface SwipeDeckProps {
  cases: CaseItem[];
  onSwitchToGrid: () => void;
}

interface ToastState {
  caseId: number;
  petName: string;
  message: string;
  isError?: boolean;
}

export function SwipeDeck({ cases, onSwitchToGrid }: SwipeDeckProps) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const draggedRef = useRef(false);
  const x = useMotionValue(0);
  const reduced = useReducedMotion();
  const rotate = useTransform(x, [-360, 360], [-12, 12]);
  const scale = useTransform(x, [-220, 0, 220], [1, 0.94, 1]);
  const y = useTransform(x, [-220, 0, 220], [0, 20, 0]);
  const likeOpacity = useTransform(x, [25, 100], [0, 1]);
  const skipOpacity = useTransform(x, [-100, -25], [1, 0]);
  const [leaving, setLeaving] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      x.stop();
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [x]
  );

  const current = cases[index];
  const nextCard = cases[index + 1];

  function showToast(nextToast: ToastState) {
    setToast(nextToast);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToast(null);
    }, 6500);
  }

  async function advance(direction: -1 | 1) {
    if (!current || leaving) return;
    if (direction === 1) {
      const saved = addFavoriteId(current.id);
      showToast({
        caseId: current.id,
        petName: current.pet_name,
        message: saved
          ? "Питомец в избранном"
          : "Не удалось сохранить: хранилище браузера недоступно.",
        isError: !saved,
      });
      if (!saved) {
        void animate(x, 0, reduced ? { duration: 0 } : spring);
        return;
      }
    }
    setLeaving(true);
    if (!reduced) await animate(x, direction * 550, { duration: 0.21, ease: "easeOut" });
    x.jump(0);
    setIndex((value) => value + 1);
    setLeaving(false);
  }

  return (
    <div className="mx-auto w-full max-w-md overflow-x-clip px-1 pb-5">
      {/* Toast banner */}
      {toast && (
        <div
          role="status"
          className={`mb-4 rounded-2xl border p-3.5 text-sm transition-all ${
            toast.isError
              ? "border-red-200 bg-danger-tint text-red-800"
              : "border-emerald-200 bg-paid-tint text-emerald-900"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                {!toast.isError && (
                  <CheckCircle weight="fill" className="h-4 w-4 text-paid shrink-0" />
                )}
                <span>{toast.message}</span>
              </div>
              {!toast.isError && (
                <p className="text-xs text-emerald-800">
                  Хотите также помочь с лечением для «{toast.petName}»?
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Закрыть уведомление"
              className="rounded-lg p-1 text-current/70 hover:bg-black/5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {!toast.isError && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Link
                href="/favorites"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-brand px-3 py-1.5 text-xs font-semibold text-ink hover:bg-brand-hover"
              >
                <span>Открыть избранное</span>
                <ArrowRight weight="bold" className="h-3.5 w-3.5" />
              </Link>
              <Link
                href={`/case/${toast.caseId}`}
                className="inline-flex min-h-[44px] items-center rounded-xl px-3 py-1.5 text-xs font-semibold text-ink underline"
              >
                Открыть карточку
              </Link>
            </div>
          )}
        </div>
      )}

      {!current ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-canvas text-muted">
            <PawPrint weight="fill" className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-ink">Вы посмотрели всех питомцев</h3>
          <p className="mt-1.5 text-sm text-muted">
            Можно пройти колоду ещё раз или переключиться на сетку, чтобы выбрать микро-лот для
            оплаты.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setIndex(0)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-ink hover:bg-brand-hover"
            >
              <ArrowCounterClockwise weight="bold" className="h-4 w-4" />
              <span>Смотреть сначала</span>
            </button>
            <button
              type="button"
              onClick={onSwitchToGrid}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-gray-50"
            >
              <span>Открыть сетку</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="relative pb-2">
            {nextCard && (
              <motion.div
                inert
                aria-hidden
                className="absolute inset-x-0 top-0 bottom-2"
                style={{ scale, y }}
              >
                <PetCard pet={nextCard} deck />
              </motion.div>
            )}
            <motion.div
              key={current.id}
              drag="x"
              dragListener={!leaving}
              dragMomentum={false}
              style={{ x, rotate: reduced ? 0 : rotate }}
              className="relative cursor-pointer touch-pan-y select-none active:cursor-grabbing"
              onPointerDown={() => {
                draggedRef.current = false;
              }}
              onDragStart={() => {
                draggedRef.current = true;
              }}
              onClick={(e) => {
                if (draggedRef.current) {
                  e.preventDefault();
                  draggedRef.current = false;
                  return;
                }
                if (e.target instanceof Element && e.target.closest("a, button")) {
                  return;
                }
                router.push(`/case/${current.id}`);
              }}
              onDragEnd={(_, { offset, velocity }) => {
                if (
                  Math.abs(offset.x) > 100 ||
                  (Math.abs(offset.x) > 40 &&
                    offset.x * velocity.x > 0 &&
                    Math.abs(velocity.x) > 650)
                ) {
                  void advance(offset.x > 0 ? 1 : -1);
                } else {
                  animate(x, 0, reduced ? { duration: 0 } : spring);
                }
              }}
            >
              <PetCard pet={current} deck />
              <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium tabular-nums text-white backdrop-blur-sm">
                {index + 1} / {cases.length}
              </span>
              <motion.span
                style={{ opacity: likeOpacity }}
                className="absolute left-4 top-4 rounded-full bg-brand p-3"
              >
                <Heart weight="fill" size={24} />
              </motion.span>
              <motion.span
                style={{ opacity: skipOpacity }}
                className="absolute right-4 top-4 rounded-full bg-white p-3"
              >
                <X size={24} />
              </motion.span>
            </motion.div>
          </div>
          <div className="mt-2.5 grid grid-cols-[2fr_3fr] gap-2.5">
            <button
              disabled={leaving}
              onClick={() => void advance(-1)}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border bg-white text-sm font-medium hover:bg-gray-50"
            >
              <X size={18} />
              Дальше
            </button>
            <button
              disabled={leaving}
              onClick={() => void advance(1)}
              className="action min-h-[48px]"
            >
              <Heart size={18} />
              В избранное
            </button>
          </div>
        </>
      )}
    </div>
  );
}
