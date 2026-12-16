import { withPrivileged } from '@/lib/db/privileged';
import { verifyStripeSignature } from '@/lib/domain/payments/webhook-sig';
import {
  applyAccountUpdatedEvent,
  applyDisputeEvent,
  applyPaymentIntentEvent,
  applyPayoutEvent,
  applySetupIntentEvent,
  markStripeEventProcessed,
  recordStripeEvent,
  type NormalizedStripeEvent,
} from '@/lib/domain/payments/webhook';
import type { StripePort } from '@/lib/domain/payments/port';
import { createStripePort } from '@/lib/integrations/stripe';

// Platform Stripe webhook (Phase 9 M7, Ruling 2): ONE endpoint for
// platform + connected-account events (Stripe-Account header carries
// the tenant account). Never session-gated — the proxy matches this
// path but only redirects /app/* (proxy.ts isProtectedPath), and this
// handler reads no session state at all. Order is load-bearing:
// raw-body signature verify BEFORE JSON parse (pay-01), dedupe
// insert before dispatch (pay-02), handler errors answer 500 so
// Stripe retries against the still-unprocessed dedupe row. This
// module spins up its own privileged transactions (sanctioned-use
// class of lib/jobs + the calendar webhooks): three short txs —
// record, dispatch, mark processed.

export interface StripeWebhookDeps {
  stripe?: StripePort;
  webhookSecret?: string | null;
  nowSeconds?: number;
  runPrivileged?: typeof withPrivileged;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : null;
}

function normalizeEvent(
  parsed: Record<string, unknown>,
  accountHeader: string | null,
): NormalizedStripeEvent | null {
  const id = nonEmptyString(parsed.id);
  const type = nonEmptyString(parsed.type);
  const object = asRecord(asRecord(parsed.data).object);
  if (!id || !type || Object.keys(object).length === 0) return null;
  return {
    id,
    type,
    accountId: accountHeader ?? nonEmptyString(parsed.account),
    data: { object },
  };
}

export async function handleStripeWebhook(
  request: Request,
  deps: StripeWebhookDeps = {},
): Promise<Response> {
  const secret =
    deps.webhookSecret !== undefined
      ? deps.webhookSecret
      : (process.env.STRIPE_WEBHOOK_SECRET ?? null);
  if (!secret || !secret.trim()) {
    return jsonResponse({ error: 'webhook_not_configured' }, 503);
  }

  const rawBody = await request.text();
  const signature = request.headers.get('stripe-signature');
  if (
    !signature ||
    !verifyStripeSignature(
      rawBody,
      signature,
      secret,
      undefined,
      deps.nowSeconds,
    )
  ) {
    return jsonResponse({ error: 'invalid_signature' }, 400);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = asRecord(JSON.parse(rawBody) as unknown);
  } catch {
    return jsonResponse({ error: 'invalid_payload' }, 400);
  }
  const event = normalizeEvent(
    parsed,
    nonEmptyString(request.headers.get('stripe-account')),
  );
  if (!event) {
    return jsonResponse({ error: 'invalid_payload' }, 400);
  }

  const stripe = deps.stripe ?? createStripePort();
  const runPrivileged = deps.runPrivileged ?? withPrivileged;

  try {
    const shouldProcess = await runPrivileged(({ db }) =>
      recordStripeEvent(db, {
        eventId: event.id,
        type: event.type,
        accountId: event.accountId,
      }),
    );
    if (!shouldProcess) {
      return jsonResponse({ received: true, duplicate: true }, 200);
    }

    await runPrivileged(async ({ db }) => {
      switch (event.type) {
        case 'payment_intent.succeeded':
        case 'payment_intent.payment_failed':
        case 'payment_intent.failed':
        case 'payment_intent.canceled':
        case 'payment_intent.requires_action':
          await applyPaymentIntentEvent(db, event, stripe);
          break;
        case 'setup_intent.succeeded':
          await applySetupIntentEvent(db, event);
          break;
        case 'account.updated':
          await applyAccountUpdatedEvent(db, event);
          break;
        case 'payout.paid':
          await applyPayoutEvent(db, event);
          break;
        case 'charge.dispute.created':
          await applyDisputeEvent(db, event);
          break;
        default:
          // Unknown types ack 200 (forward-compatible); Stripe stops
          // retrying and a future phase can dispatch them.
          break;
      }
    });

    await runPrivileged(({ db }) => markStripeEventProcessed(db, event.id));
    return jsonResponse({ received: true }, 200);
  } catch (error) {
    // 500 → Stripe retries; the dedupe row stays unprocessed, so the
    // retry reprocesses instead of deduping away. Log ids only —
    // never the payload (job-10).
    console.error(
      'stripe webhook handler failed',
      event.type,
      event.id,
      error instanceof Error ? error.message : String(error),
    );
    return jsonResponse({ error: 'handler_failed' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  return handleStripeWebhook(request, {});
}
