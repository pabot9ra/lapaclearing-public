import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle, Heart } from "@phosphor-icons/react";
import { formatBYN, type CaseItem } from "@/lib/types";
import { getCaseStatusMeta, getProgressPercent, resolvePetPhotoUrl } from "./helpers";

function PetPhoto({ pet }: { pet: CaseItem }) {
  const [imgError, setImgError] = useState(false);
  return (
    <img
      draggable={false}
      src={resolvePetPhotoUrl(pet.pet_photo_url, pet.species, pet.id, imgError)}
      alt={pet.pet_name}
      onError={() => setImgError(true)}
      className="absolute inset-0 h-full w-full object-cover object-[50%_22%] transition-transform duration-500 motion-safe:group-hover:scale-[1.025]"
    />
  );
}

export function PetCard({ pet, deck = false }: { pet: CaseItem; deck?: boolean }) {
  const percent = getProgressPercent(pet.paid_kop, pet.total_kop);
  const href = `/case/${pet.id}`;
  const action = pet.status === "active" ? "Помочь с лечением" : "Подробнее";
  const actionLabel = `${pet.pet_name} — ${action}`;
  const actionClass = "mt-3 flex min-h-[44px] items-center justify-between rounded-xl bg-canvas px-4 text-sm font-medium";

  return (
    <article className="surface group relative flex h-full cursor-pointer flex-col overflow-hidden">
      {!deck && (
        <Link
          href={href}
          aria-label={actionLabel}
          draggable={false}
          className="absolute inset-0 z-10 rounded-[inherit] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
        />
      )}
      <div
        className={`relative overflow-hidden ${deck ? "h-[min(34dvh,320px)]" : "aspect-[3/2]"}`}
      >
        <PetPhoto key={pet.pet_photo_url} pet={pet} />
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-baseline gap-2">
          <h2 className="text-2xl font-semibold">{pet.pet_name}</h2>
          <span className="text-muted">{pet.pet_age}</span>
          <span
            title="Отклики"
            className={`ml-auto flex items-center gap-1 text-sm text-muted ${deck ? "" : "relative z-20 cursor-default"}`}
          >
            <Heart weight={pet.adoption_count ? "fill" : "regular"} size={16} />
            {pet.adoption_count}
          </span>
        </div>
        <p className="mt-1 flex items-center gap-1 text-sm text-muted">
          {pet.clinic_name}
          {pet.clinic_verified && (
            <CheckCircle aria-label="Клиника проверена" weight="fill" size={16} />
          )}
        </p>
        <p className="mb-5 mt-3 line-clamp-2 text-[15px] leading-snug">{pet.story}</p>
        <div className="mt-auto flex flex-wrap items-baseline justify-between gap-1 text-sm">
          <span>
            <strong className="font-semibold">{formatBYN(pet.paid_kop)}</strong>
            <span className="text-muted"> из {formatBYN(pet.total_kop)}</span>
          </span>
          <span className="text-muted">
            {pet.status === "active" ? percent + "%" : getCaseStatusMeta(pet.status).label}
          </span>
        </div>
        <div className="meter mt-2">
          <div style={{ transform: `scaleX(${percent / 100})` }} />
        </div>
        {deck ? (
          // SwipeDeck owns pointer navigation; only its explicit CTA is a link.
          <Link aria-label={actionLabel} draggable={false} href={href} className={`${actionClass} hover:bg-brand`}>
            {action}
            <ArrowUpRight size={18} />
          </Link>
        ) : (
          // The real full-card link above handles clicks and has the visible CTA as its name.
          <span aria-hidden className={`${actionClass} group-hover:bg-brand group-focus-within:bg-brand`}>
            {action}
            <ArrowUpRight size={18} />
          </span>
        )}
      </div>
    </article>
  );
}
