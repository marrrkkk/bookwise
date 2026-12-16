import { z } from 'zod';
import {
  requireCapability,
  resolveContext as resolveContextFromGuards,
} from '@/lib/auth/guards';
import type { SessionContext } from '@/lib/auth/session';
import { withTenant } from '@/lib/db/withTenant';
import { previewNoShowFee } from '@/lib/domain/booking/manageBooking';
import {
  createPolicyVersion,
  loadPolicySettings,
  type PolicySettingsData,
} from '@/lib/domain/booking/policy';
import { BookingError } from '@/lib/domain/booking/errors';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import {
  renderedPolicyHash,
  renderPolicyPreviewText,
  type PolicyTerms,
} from '@/lib/domain/policies/evaluate';
import type { ResolveContextFn, RunWithTenantFn } from './handlers';
import { runAction, validationFailure, type ActionResult } from './result';

// Member policy cores (Phase 8 P2): settings policy versioning and
// the drawer no-show fee preview. Same house contract as
// handlers.ts — resolve -> capability BEFORE parse -> domain inside
// withTenant (RLS backstops) — in their own file so handlers.ts does
// not grow. Caps: cancellation_policies insert is settings:write in
// RLS and permissions.ts (owner/manager); reads are settings:read;
// the no-show prompt is appointment:status:all|own (own callers are
// additionally narrowed by appointments RLS, so another staff member's
// row reads as not-found through withTenant).

export interface PolicyActionDeps {
  resolveContext?: ResolveContextFn;
  runWithTenant?: RunWithTenantFn;
}

const defaultResolveContext: ResolveContextFn = () =>
  resolveContextFromGuards();

function tenantInput(ctx: SessionContext) {
  if (!ctx.tenantId || !ctx.memberId) {
    throw new UnauthenticatedError();
  }
  return {
    tenantId: ctx.tenantId,
    memberId: ctx.memberId,
    role: ctx.role,
    actorType: 'member' as const,
    userId: ctx.userId,
  };
}

function bookingFailure<T>(error: BookingError): ActionResult<T> {
  return {
    ok: false,
    code: error.code === 'NOT_FOUND' ? 'not_found' : 'validation_failed',
    message: error.message,
  };
}

const feeTypeInput = z.enum(['none', 'fixed', 'percent', 'full']);
const feeMinorInput = z.number().int().min(0).nullable().optional();
const feeBpsInput = z.number().int().min(0).max(10000).nullable().optional();

const policyTermsShape = {
  termsText: z.string().trim().min(1).max(10000),
  freeCancellationHours: z.number().int().min(0).max(720),
  lateFeeType: feeTypeInput,
  lateFeeValueMinor: feeMinorInput,
  lateFeeValueBps: feeBpsInput,
  noShowFeeType: feeTypeInput,
  noShowFeeValueMinor: feeMinorInput,
  noShowFeeValueBps: feeBpsInput,
};

interface FeeRefineValue {
  lateFeeType: string;
  lateFeeValueBps?: number | null;
  lateFeeValueMinor?: number | null;
  noShowFeeType: string;
  noShowFeeValueBps?: number | null;
  noShowFeeValueMinor?: number | null;
}

function refineFeeFields(value: FeeRefineValue, ctx: z.RefinementCtx): void {
  const checks: Array<{
    path: string;
    bad: boolean;
    message: string;
  }> = [
    {
      path: 'lateFeeValueBps',
      bad: value.lateFeeType === 'percent' && value.lateFeeValueBps == null,
      message: 'A percentage is required for a percent fee',
    },
    {
      path: 'lateFeeValueMinor',
      bad: value.lateFeeType === 'fixed' && value.lateFeeValueMinor == null,
      message: 'An amount is required for a fixed fee',
    },
    {
      path: 'noShowFeeValueBps',
      bad: value.noShowFeeType === 'percent' && value.noShowFeeValueBps == null,
      message: 'A percentage is required for a percent fee',
    },
    {
      path: 'noShowFeeValueMinor',
      bad: value.noShowFeeType === 'fixed' && value.noShowFeeValueMinor == null,
      message: 'An amount is required for a fixed fee',
    },
  ];
  for (const check of checks) {
    if (check.bad) {
      ctx.addIssue({
        code: 'custom',
        path: [check.path],
        message: check.message,
      });
    }
  }
}

const createPolicyVersionInput = z
  .strictObject({
    ...policyTermsShape,
    freeReschedules: z.number().int().min(0).max(32767),
    rescheduleMinHours: z.number().int().min(0),
  })
  .superRefine(refineFeeFields);

const previewPolicyTextInput = z
  .strictObject({
    ...policyTermsShape,
    freeReschedules: z.number().int().min(0).nullable().optional(),
    rescheduleMinHours: z.number().int().min(0).nullable().optional(),
  })
  .superRefine(refineFeeFields);

function toTerms(value: z.infer<typeof previewPolicyTextInput>): PolicyTerms {
  return {
    freeCancellationHours: value.freeCancellationHours,
    lateFeeType: value.lateFeeType,
    lateFeeValueMinor: value.lateFeeValueMinor ?? null,
    lateFeeValueBps: value.lateFeeValueBps ?? null,
    noShowFeeType: value.noShowFeeType,
    noShowFeeValueMinor: value.noShowFeeValueMinor ?? null,
    noShowFeeValueBps: value.noShowFeeValueBps ?? null,
    freeReschedules: value.freeReschedules ?? null,
    rescheduleMinHours: value.rescheduleMinHours ?? null,
  };
}

export async function createPolicyVersionHandler(
  deps: PolicyActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof createPolicyVersion>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:write');
    const parsed = createPolicyVersionInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const created = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        createPolicyVersion(tenantCtx, {
          ...toTerms(parsed.data),
          freeReschedules: parsed.data.freeReschedules,
          rescheduleMinHours: parsed.data.rescheduleMinHours,
          termsText: parsed.data.termsText,
          createdBy: ctx.memberId ?? null,
        }),
      );
      return { ok: true, data: created };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

// Pure preview: rendered client text + Ruling-14 hash for a candidate
// set of terms, no DB read or write.
export async function previewPolicyTextHandler(
  deps: PolicyActionDeps,
  raw: unknown,
): Promise<ActionResult<{ text: string; hash: string }>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'settings:read');
    const parsed = previewPolicyTextInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const terms = { ...toTerms(parsed.data), termsText: parsed.data.termsText };
    return {
      ok: true,
      data: {
        text: renderPolicyPreviewText(terms),
        hash: renderedPolicyHash(terms),
      },
    };
  });
}

const previewNoShowInput = z.object({
  appointmentId: z.uuid(),
});

// Read-only drawer prompt: the fee outcome the no-show marking is
// about to record. The marking itself stays the existing transition.
export async function previewNoShowHandler(
  deps: PolicyActionDeps,
  raw: unknown,
): Promise<ActionResult<Awaited<ReturnType<typeof previewNoShowFee>>>> {
  return runAction(async () => {
    const ctx = await (deps.resolveContext ?? defaultResolveContext)();
    requireCapability(ctx, 'appointment:status:all', 'appointment:status:own');
    const parsed = previewNoShowInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    const runWithTenant = deps.runWithTenant ?? withTenant;
    try {
      const preview = await runWithTenant(tenantInput(ctx), (tenantCtx) =>
        previewNoShowFee(tenantCtx, parsed.data.appointmentId),
      );
      return { ok: true, data: preview };
    } catch (error) {
      if (error instanceof BookingError) {
        return bookingFailure(error);
      }
      throw error;
    }
  });
}

// Settings page loader (plain server read, not an action): current
// version + all versions with appointment counts.
export async function loadPolicySettingsData(
  deps: PolicyActionDeps = {},
): Promise<PolicySettingsData> {
  const ctx = await (deps.resolveContext ?? defaultResolveContext)();
  requireCapability(ctx, 'settings:read');
  const runWithTenant = deps.runWithTenant ?? withTenant;
  return runWithTenant(tenantInput(ctx), (tenantCtx) =>
    loadPolicySettings(tenantCtx),
  );
}
