"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import {
  MagnifyingGlass,
  SquaresFour,
  Cards,
  ArrowUpRight,
} from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { Money, spring } from "../Motion";
import { PetCard } from "./PetCard";
import type { CaseItem, GlobalStats, Species } from "@/lib/types";
import { SwipeDeck } from "./SwipeDeck";

type SpeciesFilter = "all" | Species;
type StatusFilter = "active" | "closed" | "all";
type ViewMode = "grid" | "swipe";

const EMPTY_STATS: GlobalStats = {
  total_collected_kop: 0,
  total_target_kop: 0,
  active_cases_count: 0,
  closed_cases_count: 0,
  paid_lots_count: 0,
  blocked_fakes_count: 0,
};

export function CatalogView() {
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [stats, setStats] = useState<GlobalStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [species, setSpecies] = useState<SpeciesFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const reduced = useReducedMotion();
  const deck = useRef<HTMLDivElement>(null);
  const shouldScrollToDeck = useRef(false);

  useEffect(() => {
    const tg = (window as { Telegram?: { WebApp?: { platform?: string; initData?: string } } })
      .Telegram?.WebApp;
    const isTelegramMiniApp =
      document.documentElement.dataset.telegramMiniApp === "true" ||
      Boolean(tg?.platform && tg.platform !== "unknown") ||
      Boolean(tg?.initData);
    const isMobileViewport = window.matchMedia("(max-width: 767px)").matches;

    if (isTelegramMiniApp || isMobileViewport) {
      setViewMode("swipe");
    }
  }, []);

  const handleViewModeChange = useCallback((next: ViewMode) => {
    shouldScrollToDeck.current = next === "swipe";
    setViewMode(next);
  }, []);

  useEffect(() => {
    if (viewMode === "swipe" && shouldScrollToDeck.current) {
      shouldScrollToDeck.current = false;
      deck.current?.scrollIntoView({
        behavior: reduced ? "instant" : "smooth",
        block: "start",
      });
    }
  }, [viewMode, reduced]);

  const loadCases = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/cases", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string" ? body.error : `Сервер вернул статус ${res.status}`
        );
      }
      const data = await res.json();
      const loadedCases: CaseItem[] = Array.isArray(data?.cases)
        ? data.cases
        : Array.isArray(data)
          ? data
          : [];
      const loadedStats: GlobalStats = data?.stats
        ? { ...EMPTY_STATS, ...data.stats }
        : {
            ...EMPTY_STATS,
            total_collected_kop: loadedCases.reduce(
              (acc, item) => acc + (item.paid_kop || 0),
              0
            ),
            total_target_kop: loadedCases.reduce(
              (acc, item) => acc + (item.total_kop || 0),
              0
            ),
            active_cases_count: loadedCases.filter((c) => c.status === "active").length,
            closed_cases_count: loadedCases.filter((c) => c.status === "closed").length,
          };
      setCases(loadedCases);
      setStats(loadedStats);
    } catch {
      setError("Не удалось загрузить каталог. Проверьте соединение и обновите страницу.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCases();
    const onFocus = () => void loadCases();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadCases]);

  const filteredCases = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cases.filter((c) => {
      if (species !== "all" && c.species !== species) return false;
      if (status === "active" && c.status !== "active") return false;
      if (status === "closed" && c.status !== "closed") return false;
      if (q) {
        const hay = `${c.pet_name} ${c.pet_age} ${c.clinic_name} ${c.story}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cases, query, species, status]);

  const isSwipe = viewMode === "swipe";

  return (
    <div className={isSwipe ? "space-y-3 md:space-y-5" : "space-y-5"}>
      <section
        className={`${isSwipe ? "hidden md:flex" : "flex"} flex-col gap-4 border-b border-black/10 pb-5 pt-0 md:flex-row md:items-center md:justify-between md:gap-8 md:pb-6 md:pt-1`}
      >
        <h1 className="text-[38px] font-semibold leading-none tracking-[-0.03em] sm:text-5xl lg:text-[64px]">
          Помощь питомцам
        </h1>
        <Link
          href="/report"
          className="group flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 md:flex-col md:items-end md:border-l md:border-black/10 md:pl-8 md:text-right"
        >
          <span className="mr-auto text-sm font-medium text-muted md:mr-0">
            Собрано на лечение
          </span>
          <div className="text-3xl font-semibold leading-none tracking-[-0.03em] md:my-1.5 md:text-4xl lg:text-[46px]">
            <Money kop={stats.total_collected_kop} />
          </div>
          <span className="flex items-center gap-1 text-sm font-medium text-ink group-hover:underline">
            <span className="hidden md:inline">Отчёт прозрачности</span>{" "}
            <ArrowUpRight size={16} />
          </span>
        </Link>
      </section>

      <section
        aria-label="Фильтры каталога"
        className="flex flex-wrap items-center justify-between gap-2 md:gap-3"
      >
        <label className={`${isSwipe ? "hidden md:block" : "block"} relative w-full lg:order-2 lg:ml-auto lg:w-64`}>
          <MagnifyingGlass className="absolute left-3 top-3 text-muted" size={19} />
          <input
            type="search"
            aria-label="Поиск по каталогу"
            placeholder="Кличка, клиника или история"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-xl border border-black/10 bg-white pl-10 pr-3 text-sm"
          />
        </label>
        <Segments
          label="Питомцы"
          id="species"
          value={species}
          set={setSpecies}
          options={[
            ["all", "Все"],
            ["cat", "Коты"],
            ["dog", "Собаки"],
          ]}
        />
        <div className="lg:order-3">
          <Segments
            label="Режим отображения"
            id="view"
            value={viewMode}
            set={handleViewModeChange}
            options={[
              [
                "grid",
                <>
                  <SquaresFour size={16} />
                  Сетка
                </>,
              ],
              [
                "swipe",
                <>
                  <Cards size={16} />
                  Свайп
                </>,
              ],
            ]}
          />
        </div>
        <div className={isSwipe ? "hidden md:block" : "block"}>
          <Segments
            label="Статус сбора"
            id="status"
            value={status}
            set={setStatus}
            options={[
              ["all", "Все сборы"],
              ["active", "Активные"],
              ["closed", "Закрытые"],
            ]}
          />
        </div>
      </section>
      {loading ? (
        <div className="h-56 animate-pulse rounded-2xl bg-black/5" />
      ) : error ? (
        <div role="alert" className="py-12 text-center">
          {error}
          <div>
            <button className="action mt-4" onClick={() => void loadCases()}>
              Обновить
            </button>
          </div>
        </div>
      ) : !filteredCases.length ? (
        <div className="py-10 text-center">
          <h2 className="my-4 text-xl font-medium">
            {cases.length ? "Питомцев по этим условиям нет" : "В каталоге пока нет питомцев"}
          </h2>
          {cases.length > 0 && (
            <button
              className="action"
              onClick={() => {
                setSpecies("all");
                setStatus("all");
                setQuery("");
              }}
            >
              Сбросить фильтры
            </button>
          )}
        </div>
      ) : viewMode === "swipe" ? (
        <div ref={deck} className="scroll-mt-24 md:scroll-mt-20">
          <SwipeDeck
            key={filteredCases.map((c) => c.id).join(",")}
            cases={filteredCases}
            onSwitchToGrid={() => setViewMode("grid")}
          />
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredCases.map((pet, i) => (
            <motion.div
              key={pet.id}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: 0.18,
                delay: Math.min(i, 5) * 0.035,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <PetCard pet={pet} />
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}

function Segments<T extends string>({
  id,
  label,
  value,
  set,
  options,
}: {
  id: string;
  label: string;
  value: T;
  set: (value: T) => void;
  options: [T, React.ReactNode][];
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl bg-black/[.045] p-1">
      {options.map(([key, title]) => (
        <button
          key={key}
          aria-pressed={value === key}
          onClick={() => set(key)}
          className="relative isolate flex min-h-[36px] items-center justify-center gap-1 px-2 text-[13px] font-medium text-muted hover:text-ink aria-pressed:text-ink sm:px-3 sm:text-sm"
        >
          {value === key && (
            <motion.span
              layoutId={id + "-pill"}
              transition={spring}
              className="absolute inset-0 -z-10 rounded-lg bg-white shadow-sm"
            />
          )}
          {title}
        </button>
      ))}
    </div>
  );
}
