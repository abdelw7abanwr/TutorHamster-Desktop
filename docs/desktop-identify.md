# Desktop App — Phone Identify API — v1

Unauthenticated bootstrap endpoint for the Electron desktop app. The user enters a phone number only; the API returns every eligible matching academy account (admin / teacher / student) so the client can store that academy’s `domain` and show a greeting.

**This endpoint does not issue a Sanctum token.** Real login still uses the existing tenant / teacher / student auth flows against the stored academy domain.

**Base URL:** `https://www.api.tutorhamster.com/api/v1/auth`

**Auth:** None

---

## Required Headers

| Header | Value |
|---|---|
| `Accept` | `application/json` |
| `Content-Type` | `application/json` |
| `Accept-Language` | Optional. `ar` (default), `en`, `fr`, `es`, `de` |

---

## Flexible phone matching

Matching reuses `PhoneDigits` (digit suffix, no required country code). Eastern Arabic / Persian numerals are normalized to Latin digits first.

Example stored as `201558104540`:

| Client input | Result |
|---|---|
| `201558104540` | match |
| `1558104540` | match |
| `01558104540` | match |
| `٠١٥٥٨١٠٤٥٤٠` | match |

Guards:

- Digits length **8–20**
- Significant digits after `ltrim(..., '0')` **≥ 8** (rejects `00000005`)
- Query match keys length **≥ 8**
- Stored phone must have **≥ 8** digits
- Max **20** candidates per role before eligibility filtering

---

## Rate limits (dual-layer)

Keyed separately so changing the phone from the same IP cannot bypass enumeration protection:

| Layer | Limit | Key |
|---|---|---|
| IP | **10 / 15 minutes** | `desktop-identify\|ip\|{ip}` |
| Phone + IP | **5 / 15 minutes** | `desktop-identify\|phone\|{last 9 digits}\|{ip}` |

HTTP `429` with the same JSON shape as other auth throttles:

```json
{ "message": "تم تجاوز عدد المحاولات المسموح بها. حاول مرة أخرى لاحقاً." }
```

---

## Endpoint

### Identify by phone — `POST /desktop-identify`

**URL:** `POST /api/v1/auth/desktop-identify`

#### Request Body

| Field | Type | Required | Description |
|---|---|---|---|
| `phone` | string | Yes | Max 32 chars; after normalization 8–20 digits with ≥ 8 significant digits |

```json
{ "phone": "1558104540" }
```

#### Success `200`

```json
{
  "message": "تم التعرف على الحسابات المرتبطة بهذا الرقم.",
  "greeting_template": "مرحبا {first_name}",
  "matches": [
    {
      "role": "student",
      "account_uid": "THS-ABCDEFGH",
      "tenant_uid": "THP-ABCDEFGH",
      "first_name": "أحمد",
      "greeting": "مرحبا أحمد",
      "academy_name": "أكاديمية المستقبل",
      "academy_logo_url": "https://www.api.tutorhamster.com/storage/tenant-settings/logos/logo.png",
      "domain": "academy.example.com"
    }
  ]
}
```

| Field | Source |
|---|---|
| `role` | `tenant` \| `teacher` \| `student` |
| `first_name` | First token of `tenants.name` / `teachers.full_name` / `students.name` |
| `greeting` | Locale `greeting_template` with `{first_name}` replaced |
| `academy_name` | `tenant_settings.system_name`, else `tenants.name` |
| `academy_logo_url` | Public URL of `tenant_settings.logo`, or `null` when empty |
| `domain` | Normalized hostname from the **active** `tenant_subscriptions.domain` |

`matches` is always an array (even for a single hit). Sort order: `tenant` → `teacher` → `student`, then `academy_name` ascending.

#### Eligibility (must all pass)

- Soft-deleted rows excluded
- Teacher / student `is_active = true`
- Tenant `status = active`
- Active platform subscription (`activeForAccess`)
- Normalized `domain` present (invalid / null domain → excluded)

If every candidate is excluded → `404 ACCOUNT_NOT_FOUND`.

#### Errors

| HTTP | Code / shape | When |
|---|---|---|
| `422` | validation on `phone` | Missing, too short/long, padded zeros |
| `404` | `ACCOUNT_NOT_FOUND` | No eligible matches |
| `429` | `{ "message": "…" }` | Dual-layer throttle |

---

## Electron usage

1. Call `POST /api/v1/auth/desktop-identify` with the typed phone.
2. If multiple `matches`, let the user pick one.
3. Persist `domain` (and optionally `role` / `tenant_uid` / `account_uid`) locally.
4. Continue login against that academy’s domain using the existing role auth APIs.

---

## Security notes

- No token / OTP is issued — bootstrap only.
- Dual-layer throttle resists IP-based phone enumeration.
- Significant-digit and min key-length guards block short-suffix fishing.
- Response payload is intentionally narrow (no email, full phone, wallet, or secrets).
