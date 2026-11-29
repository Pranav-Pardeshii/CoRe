# API Contracts

All endpoints match the contracts consumed by the React SPA (`frontend/src/api/client.ts`).

## Health & Root

- `GET /` -> `200 OK`: `{"message": "MHT-CET College Predictor"}`
- `GET | HEAD /ping` -> `200 OK`: `{"status": "ok"}` (executes `SELECT 1`, public rate-limited)
- `GET /health/live` -> `200 OK`: `{"status": "alive"}` (process liveness, no DB call)
- `GET /health/ready` -> `200 OK`: `{"status": "ready"}` or `503 Service Unavailable`: `{"status": "unavailable"}` (verifies MySQL via `SELECT 1`)

## Authentication (`/auth`)

- `POST /auth/register`
  - Body (JSON): `{"username": str, "password": str}` (`username`: 3–50 chars matching `^[A-Za-z0-9_.-]{3,50}$`; `password`: 8–128 chars)
  - `200 OK`: `{"message": "User registered successfully."}`
  - `409 Conflict`: `{"detail": "Username already exists."}`
- `POST /auth/login`
  - Body (form-encoded `OAuth2PasswordRequestForm`): `username`, `password`
  - `200 OK`: `{"access_token": str, "token_type": "bearer"}`
  - `401 Unauthorized`: `{"detail": "Invalid username or password."}` (uniform for unknown user and wrong password, timing-equalized with dummy Argon2id check)
  - `429 Too Many Requests`: IP or per-username failed-login threshold exceeded

## Catalog (`/catalog`)

- `GET /catalog/filters` (`Cache-Control: public, max-age=3600`)
  - `200 OK`: `{"categories": [str], "branches": [str], "divisions": [str], "years": [int], "levels": [str], "institute_types": [str]}`

## Recommendations (`/recommender`)

- `GET /recommender/` (`Cache-Control: public, max-age=3600`)
  - Query params: `percentile` (`Decimal` `0 <= x <= 100`), `category`, `branch`, `division`, `search` (optional `str <= 100` chars; matches college name, college code, or branch code), `institute_type` (optional, `"All"` or one of `Government`, `Autonomous`, `Un-Aided`, `Minority`, `University`; default `"All"`), `sort_by` (optional `max_cutoff_desc` | `min_cutoff_desc` | `closest_match`; default `max_cutoff_desc`), `page` (`>= 1`, default `1`), `page_size` (`5 <= x <= 30`, default `10`)
  - `200 OK`: `{"eligible_colleges": [{"college": str, "college_code": str, "branch": str, "branch_code": str, "division": str | null, "status": str | null, "min_cutoff": float, "max_cutoff": float, "best_merit_rank": int | null, "closing_merit_rank": int | null}], "count": int}`

## Trends (`/trends`)

- `GET /trends/` (`Cache-Control: public, max-age=3600`)
  - Query params: `branch_code`, `category` (`"All"` defaults to `"GOPENS"`), `level` (optional `str`)
  - `200 OK`: `{"branch_code": str, "count": int, "trends": [{"year": int, "round": int, "level": str, "percentile": float}]}`

## Saved Lists (`/saved-lists`)

All endpoints require `Authorization: Bearer <token>` and are rate-limited per authenticated user (`CORE_SAVED_LIST_RATE_LIMIT_*`). User identity is derived from the signed JWT `sub` claim.

- `GET /saved-lists/` -> `200 OK`: `{"saved_list": [{"id": int, "college_code": str, "branch_code": str, "college_name": str, "branch_name": str}]}`
- `POST /saved-lists/` -> Body `{"branch_code": str}` -> `200 OK`: `{"message": "Item saved successfully."}` (`409` `"Item is already in your saved list."`, `400` `"Invalid branch code."` or 100-item limit)
- `PUT /saved-lists/` -> Body `{"ordered_list": [int, ...]}` -> `200 OK`: `{"message": "Saved list reordered successfully."}` (`422` on duplicate IDs in payload, `400` `"Invalid reorder payload."` on mismatched/non-owned IDs)
- `POST /saved-lists/bulk`

### `POST /saved-lists/bulk`

Atomically import multiple branch codes from a guest local draft in a single transaction. Bypasses the per-request 429 self-DoS that sequential single-item POSTs would cause.

**Auth:** Required (Bearer JWT)
**Rate limit:** Subject to `SAVED_LIST_RATE_LIMIT` (counted as one request)

**Request body:**
```json
{
  "branch_codes": ["0627124510", "0301219110"]
}
```
- `branch_codes`: 1–100 items. Whitespace is stripped; blank strings and duplicates are silently removed (first-seen order preserved).

**Response `200 OK`:**
```json
{
  "imported": 2,
  "skipped_duplicates": 0,
  "skipped_limit": 0,
  "invalid_codes": 0
}
```

| Field | Description |
|---|---|
| `imported` | Number of branch codes successfully added |
| `skipped_duplicates` | Already present in the saved list |
| `skipped_limit` | 100-item cap reached before these could be added |
| `invalid_codes` | Branch codes not found in the catalog |

**Errors:** `401 Unauthorized`, `422 Unprocessable Entity` (empty list)

- `DELETE /saved-lists/{id}` -> `200 OK`: `{"message": "Item deleted successfully."}` (`404` `"Saved item not found."` if not found or not owned)
