# Server Actions

**Status:** Normative · **Owner:** `06-api`

The workspace's own mutations. They are not REST, and they are not a second implementation of REST: each
one is a **thin wrapper** over a domain function, and its only jobs are to resolve the session, assert the
capability, parse with the shared schema, and shape the result.

---

## 1. Why server actions rather than `/api/v1` for our own UI

| Reason | Detail |
|---|---|
| One validation layer | The same zod schema validates the form and the server input; a REST round trip would need the payload to be serialised and re-parsed |
| No token in the browser | The session is an HTTP-only cookie; nothing to leak, nothing to refresh |
| One round trip | A booking is one action, not "POST then re-fetch the appointment" |
| Type safety across the boundary | The return type is known to the component without a codegen step |
| Progressive enhancement | A form posts and works before hydration on the critical paths (the booking details step) |

REST exists for partners. **Duplicating an endpoint in both is forbidden** — the action calls the domain
function, and the REST handler calls the same function. If a handler and an action diverge in behaviour,
one of them is a bug.

---

## 2. Convention

```ts
// lib/actions/appointments.ts
'use server';

import { z } from 'zod';
import { withTenant } from '@/lib/db/withTenant';
import { requireCapability } from '@/lib/auth/guards';
import { createAppointment } from '@/lib/domain/booking/createAppointment';
import type { ActionResult } from '@/lib/actions/result';

const input = z.object({
  client_id: z.string().uuid().optional(),
  client: z.object({
    first_name: z.string().trim().min(1).max(80),
    last_name: z.string().trim().max(80).optional(),
    email: z.string().email().optional(),
    phone: z.string().trim().min(6).max(20).optional(),
  }).optional(),
  service_id: z.string().uuid(),
  staff_profile_id: z.string().uuid().or(z.literal('any')),
  start_at: z.string().datetime(),
  addon_ids: z.array(z.string().uuid()).default([]),
  client_note: z.string().max(2000).optional(),
  internal_note: z.string().max(4000).optional(),
  is_override: z.boolean().default(false),
  override_reason: z.string().max(500).optional(),
  idempotency_key: z.string().uuid(),
}).refine(v => v.client_id || v.client, { message: 'A client is required' });

export async function createAppointmentAction(
  raw: unknown
): Promise<ActionResult<{ id: string }>> {
  return withTenant(async ctx => {
    requireCapability(ctx, 'appointment:write:all', 'appointment:write:own');
    const parsed = input.safeParse(raw);
    if (!parsed.success) return validationFailure(parsed.error);

    const result = await createAppointment(ctx, parsed.data);
    revalidatePath('/app/calendar');
    return { ok: true, data: { id: result.id } };
  });
}
```

Rules visible in that example, which every action follows:

1. `'use server'` at the top of the module.
2. Input is `unknown`, parsed with zod. **The TypeScript type of a client payload is never trusted** — a
   form can post anything.
3. `withTenant` sets the RLS session variables and gives the domain a connection.
4. `requireCapability` is called **before** the parse, so an unauthorised caller learns nothing about the
   schema. It throws a typed `ForbiddenError` that `withTenant` converts to `{ ok: false, code: 'forbidden' }`.
5. `revalidatePath` / `revalidateTag` after a successful mutation, naming the exact paths affected.
6. It returns `ActionResult<T>`, never a raw value and never a throw.

---

## 3. The catalogue

Grouped by module. `C` = the capability asserted. Every action also implicitly requires a valid session and
a tenant membership; that is not repeated.

### 3.1 Booking (workspace)

| Action | C | Notes |
|---|---|---|
| `createAppointmentAction` | `appointment:write` | Admin booking; `is_override` bypasses hours with a reason |
| `createWalkInAction` | `appointment:write` | Creates the client if needed, then the appointment at `now()`, then `check-in` |
| `createSeriesAction` | `appointment:write` | Returns `{ created, skipped, conflicts }` |
| `moveAppointmentAction` | `appointment:move` | Returns the conflict list rather than failing |
| `resizeAppointmentAction` | `appointment:move` | Same |
| `cancelAppointmentAction` | `appointment:cancel` | Requires `acknowledge_fee` when the outcome is a fee |
| `previewCancellationAction` | `appointment:read` | Read-only; powers the dialog's consequence text |
| `confirmAppointmentAction` | `appointment:status` | `pending → confirmed` |
| `checkInAppointmentAction` | `appointment:status` | `confirmed → in_progress` |
| `completeAppointmentAction` | `appointment:status` | `in_progress → completed`; may open a visit |
| `markNoShowAction` | `appointment:status` | Only allowed after `end_at` |
| `addServiceToAppointmentAction` | `appointment:write` | Extends the occupied interval; conflict-aware |
| `setAppointmentNotesAction` | `appointment:write` | Client note and internal note are separate fields, separately authorised |

### 3.2 Clients

| Action | C |
|---|---|
| `createClientAction` · `updateClientAction` | `client:write` |
| `blockClientAction` · `unblockClientAction` | `client:write` |
| `mergeClientsAction` | `client:delete` |
| `deleteClientAction` (anonymise) | `client:delete` |
| `addClientNoteAction` · `updateClientNoteAction` · `deleteClientNoteAction` | `client:write` |
| `setMarketingConsentAction` | `client:write` |

### 3.3 Catalog

| Action | C |
|---|---|
| `createServiceAction` · `updateServiceAction` · `archiveServiceAction` · `restoreServiceAction` · `reorderServicesAction` | `service:write` |
| `setServiceStaffAction` (replace assignments) | `service:write` |
| `setServiceResourcesAction` | `service:write` |
| `createCategoryAction` · `updateCategoryAction` · `archiveCategoryAction` · `reorderCategoriesAction` | `service:write` |
| `createAddonAction` · `updateAddonAction` · `archiveAddonAction` | `service:write` |
| `createResourceAction` · `updateResourceAction` · `archiveResourceAction` | `service:write` |
| `previewServiceChangeAction` | `service:read` — returns affected future appointments |

### 3.4 Availability

| Action | C |
|---|---|
| `setWeeklyAvailabilityAction` (whole set) | `availability:write:all` or `:own` |
| `upsertOverrideAction` · `deleteOverrideAction` | same |
| `createTimeOffAction` · `decideTimeOffAction` | `availability:write:all` (own for create) |
| `createCalendarBlockAction` · `deleteCalendarBlockAction` | `availability:write:own` |
| `previewAvailabilityChangeAction` | `availability:read` — slots before/after, and affected appointments |
| `resolveAvailabilityConflictsAction` | `availability:write:all` — moves or cancels the listed appointments |
| `connectCalendarAction` · `disconnectCalendarAction` | `settings:write` |
| `suppressExternalBlockAction` | `availability:write:own` |

### 3.5 Sales and payments

| Action | C |
|---|---|
| `openVisitAction` | `sale:write` |
| `updateVisitLinesAction` | `sale:write` |
| `applyDiscountAction` · `removeDiscountAction` | `sale:write` |
| `applyPackageCreditAction` · `applyGiftCardAction` | `sale:write` |
| `setTipAction` | `sale:write` |
| `finaliseVisitAction` (`Idempotency-Key` required) | `sale:write` |
| `recordManualPaymentAction` | `sale:write` |
| `chargeCardOnFileAction` | `sale:write` |
| `refundPaymentAction` | `sale:refund` |
| `createPackageAction` · `updatePackageAction` · `sellPackageAction` | `service:write` / `sale:write` |
| `issueGiftCardAction` · `redeemGiftCardAction` | `sale:write` |
| `createMembershipAction` · `enrolClientAction` · `cancelMembershipAction` | `sale:write` |

### 3.6 Settings and platform

| Action | C |
|---|---|
| `updateBusinessSettingsAction` | `settings:write` |
| `updateBrandingAction` (logo, colour, font) | `settings:write` |
| `createLocationAction` · `updateLocationAction` · `deleteLocationAction` | `settings:write` |
| `updateBookingSettingsAction` | `settings:write` |
| `createPolicyVersionAction` | `settings:write` |
| `previewPolicyChangeAction` | `settings:read` |
| `inviteMemberAction` · `updateMemberRoleAction` · `deactivateMemberAction` · `reassignAppointmentsAction` | `team:write` / `team:role` |
| `updateNotificationTemplateAction` · `testNotificationAction` | `settings:write` |
| `toggleSmsChannelAction` | `settings:write` (states the cost) |
| `createApiKeyAction` · `revokeApiKeyAction` | `platform:write` |
| `createWebhookAction` · `deleteWebhookAction` · `replayWebhookAction` | `platform:write` |
| `updateProfileAction` · `changePasswordAction` · `enableTwoFactorAction` · `signOutOtherDevicesAction` | self |
| `setPreferencesAction` (theme, density, time format, zone) | self |
| `requestDataExportAction` | `settings:danger` |
| `deleteTenantAction` (typed confirmation) | `settings:danger` |

### 3.7 Public booking (an action, not a REST call, for the page's own flow)

| Action | Notes |
|---|---|
| `startHoldAction` | Creates a `slot_holds` row bound to a session key cookie |
| `getAvailabilityAction` | The step-3 re-query when the date changes without navigation |
| `submitBookingAction` | The commit; `Idempotency-Key` generated client-side before submit |
| `previewCancellationPublicAction` | For the manage page |
| `cancelPublicAction` · `reschedulePublicAction` | Token-scoped, not session-scoped |
| `submitIntakeFormAction` | Token-scoped; encrypts sensitive answers |
| `requestManageLinkAction` | "Find my booking" by email + last 4 of phone |

---

## 4. Shape of a mutation's lifecycle in the UI

```
User acts
  → component calls the action inside startTransition
      → optimistic update applied (only for the operations listed in
        04-architecture/10-frontend-architecture.md §5.1)
      → action runs: guard → parse → domain → revalidate
  → result
      ok  → the optimistic state is kept; a live region announces the outcome
      err → the optimistic state is rolled back to the exact prior value;
            the error is rendered per its class (validation → inline,
            conflict → alternatives, permission → inline notice,
            transient → banner with retry, unexpected → boundary)
```

A server action never returns a redirect for a business outcome. A redirect is only used for navigation
after a terminal success whose destination the user expects (e.g. the booking confirmation page).

---

## 5. Idempotency in actions

Three actions can be double-submitted by an impatient user on a slow connection: `submitBookingAction`,
`finaliseVisitAction`, and `chargeCardOnFileAction`. Each requires an `idempotency_key` generated on the
client **before** the first submit and reused on retry. The action stores the key and its result in
`idempotency_keys` (§3 of `01-conventions.md`), so a double submit returns the first result rather than
creating a second appointment or charging twice.

A client-generated UUID is the only reliable way to do this: a server-side key would differ between the two
requests.

---

## 6. What actions must not do

| Forbidden | Why |
|---|---|
| Contain business rules | A rule in an action is a rule the REST API and the jobs do not have. It belongs in `lib/domain` |
| Query the database directly for business logic | The domain owns the transaction; an action that assembles its own writes cannot be reused or tested |
| Send email, SMS, or call Stripe | Side effects go through the outbox (`07-jobs-and-notifications.md`) |
| Return a domain error object to the client | Domain errors are mapped to a code and a message; an internal class name is a leak |
| Trust a client-supplied `start_at`, price, total, or status | Each is re-derived server-side inside the transaction |
| Call another action | Compose the domain functions instead |
| Be exported from a file that also exports non-async values | Next.js requires every export of a `'use server'` module to be an async function |
