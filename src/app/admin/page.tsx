"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowClockwise, ArrowUpRight, DownloadSimple, MagnifyingGlass, PencilSimple, Plus, SignOut, Trash,
} from "@phosphor-icons/react";
import {
  formatBYN, type AdoptionRequest, type CaseItem, type CaseStatus, type Clinic, type GlobalStats,
} from "@/lib/types";
import { verifyAdminPin } from "./actions";

type Overview = {
  stats: GlobalStats;
  cases: CaseItem[];
  clinics: Clinic[];
  adoptions: (AdoptionRequest & Pick<CaseItem, "pet_name" | "species" | "status">)[];
  recentReceipts: {
    id: number;
    case_id: number;
    pet_name: string;
    title: string;
    amount_kop: number;
    erip_tx_id_masked: string;
    created_at: string;
  }[];
};

const pinKey = "lapaclearing.admin.pin";
const tabs = ["Питомцы и сборы", "Заявки в семью", "Ветклиники (УНП)", "Платежи и сброс"];
const statuses: Record<CaseStatus, string> = {
  active: "Активен",
  pending_clinic: "На проверке",
  closed: "Закрыт",
  rejected: "Отклонён",
};
const statusOptions = Object.entries(statuses).map(([key, title]) => (
  <option key={key} value={key}>{title}</option>
));
const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });

const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors disabled:opacity-50";
const primary = button + " bg-[#FFDD2D] text-[#111315] hover:bg-[#F2CF1D]";
const quiet = button + " hover:bg-black/5";
const field = "min-h-11 min-w-0 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-base font-normal focus:border-ink focus:outline-none focus:ring-1 focus:ring-ink sm:text-sm";
const label = "grid min-w-0 gap-1 text-sm font-medium";
const empty = "py-12 text-center text-muted";

class ApiError extends Error {}
class SessionExpired extends ApiError {}

async function api(pin: string, url: string, method = "GET", body?: object) {
  const response = await fetch(url, {
    method,
    headers: { "X-Demo-Pin": pin, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 401) throw new SessionExpired("Войдите снова.");
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error || "Запрос не выполнен");
  return result;
}

function remember(pin: string | null) {
  try {
    if (pin) sessionStorage.setItem(pinKey, pin);
    else sessionStorage.removeItem(pinKey);
  } catch {
    // The session can still run in memory when browser storage is disabled.
  }
}

export default function AdminPage() {
  const [session, setSession] = useState<{ pin: string; data: Overview } | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  function logout(message = "") {
    remember(null);
    setSession(null);
    setError(message);
  }

  async function login(pin: string, signal?: AbortSignal) {
    setChecking(true);
    setError("");
    try {
      const result = await verifyAdminPin(pin);
      if (signal?.aborted) return;
      if (!result.ok) {
        logout(result.error || "Проверьте PIN-код");
        return;
      }
      const data: Overview = await api(pin, "/api/admin/overview");
      if (signal?.aborted) return;
      remember(pin);
      setSession({ pin, data });
    } catch (reason) {
      if (!signal?.aborted) logout(reason instanceof SessionExpired ? reason.message : "Не удалось войти. Повторите попытку.");
    } finally {
      if (!signal?.aborted) setChecking(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem(pinKey);
    } catch {
      // Storage is optional.
    }
    if (saved) void login(saved, controller.signal);
    else setChecking(false);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!session && !checking) {
      input.current?.focus();
      input.current?.select();
    }
  }, [session, checking]);

  if (session) return <Dashboard pin={session.pin} initial={session.data} logout={logout} />;

  return (
    <form className="mx-auto mt-12 grid max-w-sm gap-5 sm:mt-24" onSubmit={(event) => {
      event.preventDefault();
      if (!checking && input.current) void login(input.current.value.trim());
    }}>
      <h1 className="text-2xl font-semibold tracking-tight">Админ-панель приюта</h1>
      <label className={label}>
        PIN-код координатора
        <input ref={input} className={field} type="password" autoComplete="off"
          maxLength={64} disabled={checking} required aria-invalid={!!error} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button disabled={checking} className={primary}>{checking ? "Проверяем доступ…" : "Войти"}</button>
    </form>
  );
}

type Change = { url: string; method: "POST" | "PATCH" | "DELETE"; body?: object };
type Update = (change?: Change) => Promise<boolean>;

function Dashboard({ pin, initial, logout }: {
  pin: string;
  initial: Overview;
  logout: (message?: string) => void;
}) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const update: Update = async (change) => {
    setBusy(true);
    setError("");
    setNotice("");
    let saved = false;
    try {
      if (change) {
        await api(pin, change.url, change.method, change.body);
        saved = true;
      }
      setData(await api(pin, "/api/admin/overview"));
      setNotice(change ? "Изменения сохранены" : "Данные обновлены");
      return true;
    } catch (reason) {
      if (reason instanceof SessionExpired) logout(reason.message);
      else if (saved) setError("Изменения сохранены. Обновите список, чтобы увидеть их.");
      else setError(reason instanceof ApiError
        ? reason.message : "Нет ответа от сервера. Попробуйте ещё раз.");
      return saved;
    } finally {
      setBusy(false);
    }
  };

  const metrics = [
    ["Всего сборов", data.cases.length],
    ["Собрано", formatBYN(data.stats.total_collected_kop)],
    ["Заявок в семью", data.adoptions.length],
    ["Клиник в белом списке", data.clinics.filter((clinic) => clinic.verified).length],
  ];

  return (
    <fieldset disabled={busy} aria-busy={busy} className="min-w-0 text-ink tabular-nums [overflow-wrap:anywhere]">
      <legend className="sr-only">Управление приютом</legend>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Админ-панель приюта</h1>
        <div className="-mx-2 flex flex-wrap items-center [&>*]:px-2">
          <button className={quiet} onClick={() => update()}><ArrowClockwise size={17} />Обновить</button>
          <a className={quiet} href="/api/report?format=csv" download><DownloadSimple size={17} />Экспорт CSV</a>
          <button className={quiet} onClick={() => logout()}><SignOut size={17} />Выйти</button>
        </div>
      </header>
      <dl className="my-6 grid grid-cols-2 gap-5 sm:grid-cols-4 sm:my-8">
        {metrics.map(([title, value]) => (
          <div key={title}>
            <dt className="text-sm text-muted">{title}</dt>
            <dd className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{value}</dd>
          </div>
        ))}
      </dl>
      <nav aria-label="Разделы админ-панели" className="grid grid-cols-2 border-b border-gray-200 sm:flex sm:gap-4">
        {tabs.map((name, i) => (
          <button key={name} aria-current={tab === i ? "page" : undefined}
            className={`min-h-12 border-b-[3px] px-1 text-sm font-medium transition-colors ${tab === i
              ? "border-[#FFDD2D]" : "border-transparent text-muted hover:text-ink"}`}
            onClick={() => { setTab(i); setNotice(""); setError(""); }}>
            {name}
          </button>
        ))}
      </nav>
      <p role="status" className="mt-2 min-h-5 text-sm text-muted">{busy ? "Обновляем…" : notice}</p>
      {error && <p role="alert" className="sticky top-16 z-10 mb-3 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {tab === 0 && <Pets cases={data.cases} update={update} />}
      {tab === 1 && <Adoptions items={data.adoptions} />}
      {tab === 2 && <Clinics clinics={data.clinics} update={update} />}
      {tab === 3 && <Payments items={data.recentReceipts} update={update} />}
    </fieldset>
  );
}

function Pets({ cases, update }: { cases: CaseItem[]; update: Update }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const search = query.trim().toLowerCase();
  const filtered = cases.filter((pet) =>
    (!status || pet.status === status) &&
    `${pet.pet_name} ${pet.clinic_name} ${pet.patient_card_no}`.toLowerCase().includes(search)
  );

  return (
    <>
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_180px_auto]">
        <label className="relative">
          <MagnifyingGlass className="absolute left-3 top-3.5 text-muted" size={17} />
          <input type="search" className={field + " pl-10"} placeholder="Кличка, клиника или номер карты"
            aria-label="Поиск по кличке, клинике или карте" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select className={field} aria-label="Фильтр по статусу" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Все статусы</option>
          {statusOptions}
        </select>
        <Link href="/upload" className={primary}><Plus size={17} />Добавить питомца</Link>
      </div>
      {!filtered.length && <p className={empty}>{cases.length ? "Сборов по этим условиям нет" : "Сборов пока нет"}</p>}
      <div className="divide-y divide-gray-200">
        {filtered.map((pet) => {
          const url = `/api/admin/cases/${pet.id}`;
          const open = editing === pet.id;
          return (
            <article key={pet.id} className="py-4">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:grid-cols-[1fr_160px_160px_auto]">
                <div>
                  <Link className="inline-flex items-center gap-1 self-start justify-self-start font-semibold hover:underline" href={`/case/${pet.id}`}>{pet.pet_name}<ArrowUpRight size={16} className="shrink-0 text-muted" /></Link>
                  <p className="text-sm text-muted">{pet.pet_age} · {pet.clinic_name}</p>
                </div>
                <div className="text-right text-sm md:pr-4">
                  <strong className="font-semibold">{formatBYN(pet.paid_kop)}</strong>
                  <p className="text-muted">из {formatBYN(pet.total_kop)}</p>
                </div>
                <select className={field} aria-label={`Статус сбора — ${pet.pet_name}`} value={pet.status}
                  onChange={(e) => update({ url, method: "PATCH", body: { status: e.target.value } })}>
                  {statusOptions}
                </select>
                <div className="flex">
                  <button className={quiet} aria-expanded={open} onClick={() => setEditing(open ? null : pet.id)}>
                    <PencilSimple size={17} />{open ? "Свернуть" : "Изменить"}
                  </button>
                  <button className={quiet + " text-red-700"} aria-label={`Удалить сбор — ${pet.pet_name}`}
                    onClick={() => {
                      if (window.confirm(`Удалить сбор «${pet.pet_name}», все его лоты, квитанции и заявки в семью? Отменить удаление нельзя.`)) {
                        void update({ url, method: "DELETE" });
                      }
                    }}>
                    <Trash size={18} />
                  </button>
                </div>
              </div>
              {open && (
                <form className="mt-5 grid gap-3 sm:grid-cols-3" onSubmit={async (event) => {
                  event.preventDefault();
                  const body = Object.fromEntries(new FormData(event.currentTarget));
                  if (await update({ url, method: "PATCH", body })) setEditing(null);
                }}>
                  <label className={label}>Кличка
                    <input className={field} name="pet_name" defaultValue={pet.pet_name} required minLength={2} maxLength={60} />
                  </label>
                  <label className={label}>Возраст
                    <input className={field} name="pet_age" defaultValue={pet.pet_age} required maxLength={40} />
                  </label>
                  <label className={label}>Вид
                    <select className={field} name="species" defaultValue={pet.species}>
                      <option value="cat">Кошка</option>
                      <option value="dog">Собака</option>
                    </select>
                  </label>
                  <label className={label + " sm:col-span-3"}>Ссылка на фото
                    <input className={field} name="photo_url" defaultValue={pet.pet_photo_url} required maxLength={500} />
                  </label>
                  <label className={label + " sm:col-span-3"}>История
                    <textarea className={field} rows={4} name="story" defaultValue={pet.story} required minLength={10} maxLength={1000} />
                  </label>
                  <div className="flex gap-2 sm:col-span-3">
                    <button className={primary}>Сохранить</button>
                    <button type="button" className={quiet} onClick={() => setEditing(null)}>Отмена</button>
                  </div>
                </form>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}

function Adoptions({ items }: { items: Overview["adoptions"] }) {
  if (!items.length) return <p className={empty}>Заявок пока нет</p>;
  return (
    <ul className="divide-y divide-gray-200">
      {items.map((item) => (
        <li key={item.id} className="grid gap-2 py-4 sm:grid-cols-[1fr_1.5fr_2fr_auto] sm:gap-5">
          <Link className="inline-flex items-center gap-1 self-start justify-self-start font-semibold hover:underline" href={`/case/${item.case_id}`}>{item.pet_name}<ArrowUpRight size={16} className="shrink-0 text-muted" /></Link>
          <div>
            <p className="font-medium">{item.applicant_name}</p>
            <p className="select-all text-sm text-muted">{item.contact || "Контакт не указан"}</p>
          </div>
          <p className="whitespace-pre-wrap text-sm">{item.message}</p>
          <time className="text-sm text-muted" dateTime={item.created_at}>{date.format(new Date(item.created_at))}</time>
        </li>
      ))}
    </ul>
  );
}

function Clinics({ clinics, update }: { clinics: Clinic[]; update: Update }) {
  return (
    <>
      <form className="mb-5 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1.3fr_auto]"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const body = Object.fromEntries(new FormData(form));
          if (await update({ url: "/api/admin/clinics", method: "POST", body })) form.reset();
        }}>
        <label className={label}>Название
          <input className={field} name="name" required maxLength={120} />
        </label>
        <label className={label}>УНП, 9 цифр
          <input className={field} name="unp" required inputMode="numeric" pattern="[0-9]{9}" maxLength={9} />
        </label>
        <label className={label}>Город
          <input className={field} name="city" required maxLength={80} />
        </label>
        <label className={label}>Префикс E-POS
          <input className={field} name="epos_prefix" required maxLength={40} />
        </label>
        <button className={primary}><Plus size={17} />Добавить клинику</button>
      </form>
      <ul className="divide-y divide-gray-200">
        {clinics.map((clinic) => (
          <li key={clinic.id} className="flex flex-wrap items-center justify-between gap-2 py-4">
            <div>
              <p className="font-semibold">{clinic.name}</p>
              <p className="text-sm text-muted">УНП <span className="font-mono">{clinic.unp}</span> · {clinic.epos_prefix}</p>
              <p className="text-sm text-muted">{clinic.erip_path}</p>
            </div>
            <button role="switch" aria-checked={clinic.verified} aria-label={`Верификация клиники «${clinic.name}»`}
              className="flex min-h-11 items-center gap-3 text-sm font-medium"
              onClick={() => update({
                url: "/api/admin/clinics", method: "PATCH",
                body: { id: clinic.id, verified: clinic.verified ? 0 : 1 },
              })}>
              {clinic.verified ? "Верифицирована" : "Приостановлена"}
              <span className={`rounded-full p-1 transition-colors ${clinic.verified ? "bg-emerald-700" : "bg-gray-400"}`}>
                <span className={`block h-4 w-4 rounded-full bg-white motion-safe:transition-transform mr-4 ${clinic.verified ? "translate-x-4" : ""}`} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Payments({ items, update }: { items: Overview["recentReceipts"]; update: Update }) {
  return (
    <>
      <h2 className="text-lg font-semibold">Последние поступления</h2>
      {!items.length && <p className={empty}>Оплат пока нет</p>}
      <ul className="divide-y divide-gray-200">
        {items.map((item) => (
          <li key={item.id} className="grid grid-cols-[1fr_auto] items-center gap-2 py-4 text-sm sm:grid-cols-[1fr_150px_180px_110px]">
            <div>
              <Link className="inline-flex items-center gap-1 self-start justify-self-start font-semibold hover:underline" href={`/case/${item.case_id}`}>{item.pet_name}<ArrowUpRight size={16} className="shrink-0 text-muted" /></Link>
              <p>{item.title}</p>
            </div>
            <span className="font-mono text-muted">{item.erip_tx_id_masked}</span>
            <time className="text-muted" dateTime={item.created_at}>{date.format(new Date(item.created_at))}</time>
            <strong className="text-right font-semibold">{formatBYN(item.amount_kop)}</strong>
          </li>
        ))}
      </ul>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-5">
        <p className="text-sm text-muted">Сброс заменит сборы, платежи, заявки и анализы счетов демо-данными. Клиники сохранятся.</p>
        <button className={button + " border border-red-200 text-red-700 hover:bg-red-50"}
          onClick={() => {
            if (window.confirm("Сбросить демо-данные? Все текущие сборы, платежи, заявки и анализы будут удалены без возможности восстановления.")) {
              void update({ url: "/api/demo/reset", method: "POST" });
            }
          }}>
          Сбросить демо-данные
        </button>
      </div>
    </>
  );
}
