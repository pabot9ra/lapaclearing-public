# ЛапаКлиринг — AGENTS.md (Lite)

- **Spec & Design:** read [BRIEF.md](./BRIEF.md), [SPEC.md](./SPEC.md) and [DESIGN.md](./DESIGN.md) before coding.
- **Core invariants:**
  - Single local Node.js Next.js + `better-sqlite3`; money is strictly integer kopecks (`amount_kop`), never floats; `SUM(lots.amount_kop) == cases.total_kop`.
  - Mandatory lecture MVP fields/flows (25 pts): catalog cards show photo + name + **age (`pet_age`)** + description; Add Pet form (`/upload`, supports immediate publish); full pet page (`/case/[id]`) includes **«Забрать в семью»** button (`POST /api/cases/[id]/adopt`, persisted in `adoption_requests`); donations persist & update totals immediately; transparency report (`/report` + CSV).
  - Projector (`/demo`) uses local SSE (with initial snapshot + 1s polling fallback); jury phones via Cloudflare Quick Tunnel use 2s polling (Quick Tunnels do not support SSE); QR uses `PUBLIC_BASE_URL`.
  - Atomic conditional `UPDATE` for 10-min lot holds (`hold_token`); single SQLite transaction + `idempotency_key` for payments; auto-close when `paid_kop == total_kop`.
  - Hard-fail server-side antifraud (unknown UNP, sum mismatch, duplicate `invoice_sha256` / `erip_tx_id` / `(clinic_id, patient_card_no, total_kop)`); bind `POST /api/cases` to `analysis_id`.
  - Protect `/clinic` actions and `/demo/reset` with PIN / `X-Demo-Key`; keep offline deterministic fallback for AI fixtures.
  - Jury 100-pt rubric: smooth flow `catalog (/) -> add pet (/upload, supports immediate publish) -> donate (/case/[id]) -> totals & transparency report (/report + CSV)`; strict Zod validation on all POST routes with clean Russian JSON errors (no raw stack traces); ZERO secrets/tokens in git (use `.env.example`); responsive mobile UI (`390px`); data must survive page reload AND server restart (`better-sqlite3` file on disk).
- **Verify before done:** `npm run build` (and acceptance checks from `SPEC.md §8`).
