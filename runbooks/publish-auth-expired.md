# R-05 — Publishing Auth Expired

**Trigger**: publishing adapter returns `AuthExpired`. The `PublishingAccount`
is marked `auth_expired` and the publish worker stops retrying.

**Impact**: scheduled posts for that account stop publishing. Schedules
remain `pending` indefinitely.

## Diagnosis

- `GET /api/v1/audit?subjectType=PublishingAccount` for the latest auth
  events.
- For the manual-export adapter (default), this should never fire — the
  adapter has no platform credentials.

## Mitigation

- Suspend new schedules to that account.
- Notify the account owner to re-authorize.

## Resolution

- Once re-authorized, mark the account `active` again and requeue any
  schedules whose `scheduledFor` has passed by less than the grace window.
- For schedules outside the grace window, decide whether to publish (with
  fresh timestamp) or cancel.

## Postmortem

- Add a credential-rotation reminder for the platform.
- Confirm the alert fires within minutes of the first failure.
