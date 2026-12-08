# Usage management: findings and proposal

Written 2026-12-04, from a long design discussion. **Status: step A built on 2026-12-08**
(sections 3 and 5, step A: the per-job cap, the per-video confirmation, the monthly limits,
prices on buttons and the Spend page). **Step B was built in part on 2026-12-08:** the pre-flight
check, Spend page warnings, the cost history per project and the one-click price correction.
The automatic comparison with each vendor, the savings hints and the 80% and quota-reset alerts
are still proposals. Section 1 describes the old
per-video budget that step A replaced. Related plan: `docs/ROADMAP.md` (Phase 1b).

## 1. What the $0.50 per-video budget is today

A safety limit on one project, not a price. Nobody is charged $0.50.

- **Where it lives:** `VIDEO_BUDGET_USD` in `.env` (default 0.50), overridable on the
  Settings → Budget card. Enforced in `apps/server/src/spend.ts`.
- **What it does:** every paid call (writing, voice, pictures, music) reserves its
  estimated cost first. If the project's recorded spend, plus reservations in flight,
  plus this call would cross the limit, the call is refused before any request is sent.
  The job fails with "budget exceeded: would take this project to $X of a $0.50
  ceiling". Nothing is charged for the refused call and finished work is kept.
- **What it counts:** everything ever recorded for that project in `usage_logs`,
  including every redo. A project that is regenerated many times reaches the limit.
- **What it does not touch:** free providers (placeholder voice and art), other
  projects, how many videos you make, and what the vendors actually charge. It is
  checked against recorded cost (units × the price entered in Settings), not an invoice.
- **Why it exists:** the handoff's own risk is a retry storm or a loop that keeps
  regenerating. It is also the hard monthly ceiling in practice (about 20 videos at
  $0.50 is at most $10).
- **Where it sits among the protections:** the prepaid fal balance is the outer wall,
  the per-video budget the inner limit, and the retry cap plus duplicate-charge
  protection stop a stuck job billing twice.

## 2. The problem

The limit does two jobs at once. It stops bugs, which is wanted. It also stops the user
when they deliberately regenerate, which is not. The Review step's *worst case* shows
why. It is the expected cost plus one full redo of all voice and all pictures.

Typical 60-second project (11 scenes, 874 characters), at the calibrated prices:

| | Cost |
|---|---|
| Voice, all scenes (ElevenLabs Multilingual v2, $0.20 per 1,000 credits) | $0.175 |
| Pictures, 22 candidates (2 per scene, fal draft at $0.003 per MP) | $0.137 |
| **Expected total** | **$0.312** |
| Worst case (voice and pictures each bought a second time) | **$0.623** |

How a user gets there: they dislike the narrator and regenerate every scene (+$0.175);
dislike the look and regenerate all pictures (+$0.137); or edit the script late, which
marks scenes as needing a redo. Redoing a single scene is cheap (about $0.016 voice and
$0.012 pictures); the cost is redoing whole sets.

At a $0.50 limit that video has about $0.19 of room for redos: one full redo of voice or
of pictures fits, both do not. A voice redo brings it to $0.487, then the picture redo
is refused after about 2 of 22 pictures.

The worst case is **not a ceiling**. It does not cover a second redo, **Final-quality
pictures** (flux/dev at 0.025 per MP, unverified, would make one set of 22 about $1.14,
over three times the whole expected cost), writing re-runs (about half a cent for all 21
calls so far), or motion clips. The budget guard is the real ceiling.

## 3. Proposal: friendlier limits

1. **A per-job cap that stops bugs and never the user.** A job may only spend what it
   quoted before it started, plus a small margin. "Regenerate 22 pictures" is quoted at
   about $0.14, so it can never spend $0.60. A runaway loop is cut at its own quote; a
   deliberate click gets a fresh quote and is never refused. The existing duplicate-charge
   protection and retry cap stay.
2. **A per-video alert instead of a hard stop.** "Ask me before a video goes over $0.50."
   A click that would cross it shows "This takes the video to $0.62. Continue?", with an
   option not to ask again for that video. Nothing is refused.
3. **A monthly hard limit across all projects.** For example $20 with a warning at 80%.
   This is the only thing that refuses deliberate work, and only in an extreme month. The
   prepaid fal balance stays behind it.
4. **The price on every paid button** ("Regenerate voice · $0.17").

Clip videos (Seedance, $2–7 per clip) then work with the same rules and no separate
per-pipeline budget: one confirmation, and the monthly limit still holds.

Code touch points: the reservation check in `spend.ts` (from "project total ≤ budget" to
"job within its quote, month within the monthly limit"); a `confirmed` flag on paid job
requests; the Settings Budget card (becomes "alert above $X per video" and "monthly limit
$Y"); price and confirmation on the paid buttons; and updated checks in
`spend:selftest`.

## 4. What provider usage can be shown (research, 2026-12-04)

Not every provider exposes its balance. What this app **spent** is always available for
every provider, because every paid call goes through one ledger (`paid_requests` and
`usage_logs`). The provider's **own** balance or quota is available only where the
provider has an API for it:

| Provider | What its API gives | What it needs |
|---|---|---|
| ElevenLabs | `GET https://api.elevenlabs.io/v1/user/subscription`: characters used (`character_count`), the plan limit (`character_limit`) and the reset time (`next_character_count_reset_unix`, can be null) | the existing key probably works; a restricted key may need read access to user info (unverified) |
| fal | `GET /v1/account/billing`: credit balance (`credits.current_balance`); per-request records at `/v1/models/billing-events` | a **separate key on fal's Billing preset**. The current API-preset key gets a 403. Organisation usage and FOCUS reports are enterprise only |
| OpenAI | `GET /v1/organization/costs`: organisation costs by day | an organisation **admin** key. Too powerful to keep in this app, so only our own recorded spend plus a dashboard link. One community thread reports a 404 on this path |

Sources:
- fal billing: https://fal.ai/docs/platform-apis/v1/account/billing
- fal billing events: https://fal.ai/docs/platform-apis/v1/models/billing-events.md
- ElevenLabs subscription: https://elevenlabs.io/docs/api-reference/user/subscription/get
- OpenAI costs: https://developers.openai.com/api/reference/resources/organization/subresources/audit_logs/methods/get_costs

**Verified on 2026-12-08** against the providers' own API reference pages, and the
ElevenLabs call against the real account:

- **ElevenLabs** works with the existing key and returned real data (876 of 40,000
  characters used, tier "starter", resets 3 Jan). The docs do not say whether the reset
  timestamp is seconds or milliseconds, so the app accepts either.
- **fal**: `GET https://api.fal.ai/v1/account/billing?expand=credits` with
  `Authorization: Key <key>`. The balance is `credits.current_balance` with
  `credits.currency` (example: "USD"). It needs the `billing:usage:read` permission, which
  the **BILLING, READONLY and FULL** key presets include. The balance is only returned with
  `expand=credits`. **Not yet tried with a real key**, because no `FAL_BILLING_KEY` is set.
- **OpenAI**: still only our own recorded spend (an admin key is needed for its costs API).

Also relevant: fal locks the account and rejects requests when the balance falls below its
lock threshold, so a picture batch can die partway. A pre-flight balance check prevents
half-finished jobs.

## 5. Proposal: a Spend page

Show money as "how many videos you have left", not only dollars.

**Step A (with the limits above):**
- the per-job cap, per-video alert with confirmation, monthly limit, and prices on paid
  buttons
- a Spend page with a card per provider: our recorded spend this month, plus the live
  ElevenLabs quota and fal balance where a key allows ("ElevenLabs: 6,200 characters
  left, about 7 videos of 60s narration, resets Dec 18")

**Step B:**
- a pre-flight check before big jobs ("this needs 874 characters, ElevenLabs has 6,200"
  or "fal has $0.10 and this needs $0.14, top up first")
- automatic comparison with the provider and suggested price corrections, applied in one
  click (today Settings → Cost accuracy needs the number typed from the usage page)
- savings hints at the moment of spending (regenerate only scenes 3 and 5; Flash voice
  halves the cost; Final quality only for the picture you pick)
- a cost history per project (what was spent on what, including redos)
- alerts: 80% of the monthly limit, a low provider balance, an approaching quota reset

The same ledger would later support per-user spend if the app ever has other users.

## 6. Decisions needed

1. **Build Step A before Phase 2?** Recommended: yes, it replaces the budget behaviour
   that was just explained.
2. **Monthly limit default.** Suggested $20 (about 60 typical videos, below the current
   fal balance of $24.95). The per-video alert stays at $0.50.
3. **A fal Billing-preset key** for the live fal balance, stored as `FAL_BILLING_KEY` in
   `.env`. Without it the fal card shows only our own records.
4. **Calibrate ElevenLabs and OpenAI** against their usage pages with Settings → Cost
   accuracy (fal is done).
