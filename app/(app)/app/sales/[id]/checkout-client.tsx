'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { CheckoutPageData } from '@/lib/actions/handlers';
import {
  addVisitLineAction,
  finaliseVisitAction,
  prepareVisitCardPaymentAction,
  removeVisitLineAction,
  setVisitDiscountAction,
  setVisitTipAction,
} from '@/lib/actions/sales';
import type { FinalisePaymentInput } from '@/lib/domain/payments/visits';
import { toMinorUnits } from '@/lib/domain/catalog/pricing';
import {
  computeVisitTotals,
  type DiscountInput,
  type TipInput,
  type VisitTotals,
} from '@/lib/domain/money';
import {
  currencyExponent,
  formatMoney,
  toMajorString,
} from '@/lib/format/money';

// S09 checkout client. Lines/discount/tip persist incrementally via
// server actions (each mutation is its own transaction); totals are
// previewed locally through the same pure money domain the server
// recomputes at finalise (409 + server totals on any drift).
// shortcut: Stripe Elements mount lazily when a new-card tender appears
// (amount changes re-mount at Complete), upgrade to mount-on-focus if
// the confirmation step ever needs to pre-date the Complete click.

const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';

interface Tender {
  id: string;
  method: 'card' | 'cash' | 'other';
  amountMajor: string;
  reference: string;
  savedMethodId: string;
  auto: boolean;
}

interface PaymentElementLike {
  mount: (element: HTMLElement) => void;
  submit: () => Promise<{ error?: { message?: string } }>;
  unmount?: () => void;
}

interface ElementsLike {
  create: (type: string) => PaymentElementLike;
}

interface StripeLike {
  elements: (options: { clientSecret: string }) => ElementsLike;
  confirmPayment: (options: {
    elements: ElementsLike;
    clientSecret: string;
    confirmRedirect: string;
  }) => Promise<{
    error?: { message?: string };
    paymentIntent?: { id: string; status: string } | null;
  }>;
}

interface CardEntry {
  elements: ElementsLike;
  paymentElement: PaymentElementLike;
  amountMinor: number;
  clientSecret: string;
  intentId: string;
}

type ServerTotalsState = VisitTotals | null;

function parseTenderAmount(tender: Tender, exponent: number): number | null {
  try {
    return toMinorUnits(tender.amountMajor, exponent);
  } catch {
    return null;
  }
}

export function CheckoutClient({
  data,
  canWrite,
}: {
  data: CheckoutPageData;
  canWrite: boolean;
}) {
  const router = useRouter();
  const currency = data.visit.currency;
  const exponent = currencyExponent(currency);
  const editable = canWrite && data.visit.status === 'open';

  const defaultRate =
    data.taxRates.find((rate) => rate.isDefault) ?? data.taxRates[0] ?? null;
  const inclusiveByBps = useMemo(() => {
    const map = new Map<number, boolean>();
    for (const rate of data.taxRates) map.set(rate.rateBps, rate.isInclusive);
    return map;
  }, [data.taxRates]);

  const [lines, setLines] = useState(data.totals.lines);
  const [discountInput, setDiscountInput] = useState<DiscountInput | null>(
    data.discountSnapshot?.discount ??
      (data.totals.discountMinor > 0
        ? { kind: 'fixed', amountMinor: data.totals.discountMinor }
        : null),
  );
  const [discountEligibleKinds, setDiscountEligibleKinds] = useState<
    readonly string[] | undefined
  >(
    data.discountSnapshot?.kind === 'code' &&
      data.discountSnapshot.appliesTo === 'services'
      ? ['service']
      : undefined,
  );
  const [tipInput, setTipInput] = useState<TipInput | null>(
    data.tipSnapshot ??
      (data.totals.tipMinor > 0
        ? { kind: 'fixed', amountMinor: data.totals.tipMinor }
        : null),
  );
  const [codeText, setCodeText] = useState('');
  const [manualMode, setManualMode] = useState<'percent' | 'fixed'>('percent');
  const [manualValue, setManualValue] = useState('');
  const [tipCustom, setTipCustom] = useState('');
  const [newLineLabel, setNewLineLabel] = useState('');
  const [newLineAmount, setNewLineAmount] = useState('');
  const [newLineTaxBps, setNewLineTaxBps] = useState('');

  const [tenders, setTenders] = useState<Tender[]>(() =>
    data.totals.totalMinor > 0
      ? [
          {
            id: 'tender-1',
            method: 'cash',
            amountMajor: toMajorString(data.totals.totalMinor, currency),
            reference: '',
            savedMethodId: '',
            auto: true,
          },
        ]
      : [],
  );
  const tenderSeq = useRef(1);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<ServerTotalsState>(null);
  const [invoiceNumber, setInvoiceNumber] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stripeRef = useRef<StripeLike | null>(null);
  const cardEntries = useRef(new Map<string, CardEntry>());
  const mountedTenders = useRef(new Set<string>());

  const preview = useMemo(
    () =>
      computeVisitTotals({
        lines: lines.map((line) => ({
          kind: line.kind,
          amountMinor: line.amountMinor,
          taxRateBps: line.taxRateBps ?? undefined,
          taxInclusive:
            line.taxRateBps === null
              ? (defaultRate?.isInclusive ?? false)
              : inclusiveByBps.get(line.taxRateBps),
        })),
        discount: discountInput,
        discountEligibleKinds,
        tip: tipInput,
        tipOnTotal: false,
        defaultTaxRateBps: defaultRate?.rateBps ?? 0,
        taxInclusive: defaultRate?.isInclusive ?? false,
      }),
    [
      lines,
      discountInput,
      discountEligibleKinds,
      tipInput,
      defaultRate,
      inclusiveByBps,
    ],
  );

  // The single untouched tender tracks the previewed total as lines,
  // discount or tip change; editing its amount makes it manual.
  useEffect(() => {
    setTenders((current) =>
      current.length === 1 && current[0]?.auto
        ? [
            {
              ...current[0],
              amountMajor: toMajorString(preview.totalMinor, currency),
            },
          ]
        : current,
    );
  }, [preview.totalMinor, currency]);

  useEffect(() => {
    if (!editable || PUBLISHABLE_KEY === '' || preview.totalMinor <= 0) return;
    for (const tender of tenders) {
      if (
        tender.method === 'card' &&
        tender.savedMethodId === '' &&
        !mountedTenders.current.has(tender.id)
      ) {
        mountedTenders.current.add(tender.id);
        void mountCard(tender, null);
      }
    }
    // mountCard is stable enough for this mount-on-appear effect.
  }, [tenders, editable, preview.totalMinor]);

  function updateTender(id: string, patch: Partial<Tender>) {
    setTenders((current) =>
      current.map((tender) =>
        tender.id === id ? { ...tender, ...patch } : tender,
      ),
    );
  }

  async function loadStripeJs(): Promise<StripeLike | null> {
    if (stripeRef.current) return stripeRef.current;
    if (PUBLISHABLE_KEY === '') return null;
    const mod = await import('@stripe/stripe-js');
    const loaded = (await mod.loadStripe(
      PUBLISHABLE_KEY,
    )) as unknown as StripeLike | null;
    stripeRef.current = loaded;
    return loaded;
  }

  async function mountCard(
    tender: Tender,
    forcedAmountMinor: number | null,
  ): Promise<CardEntry | null> {
    const amountMinor =
      forcedAmountMinor ?? parseTenderAmount(tender, exponent);
    if (amountMinor === null || amountMinor <= 0) return null;
    const existing = cardEntries.current.get(tender.id);
    if (existing && existing.amountMinor === amountMinor) return existing;
    existing?.paymentElement.unmount?.();
    cardEntries.current.delete(tender.id);

    const prepared = await prepareVisitCardPaymentAction({
      visitId: data.visit.id,
      amountMinor,
    });
    if (!prepared.ok) {
      setError(prepared.message);
      return null;
    }
    if (!prepared.data.clientSecret) {
      setError('Card payments are not available right now.');
      return null;
    }
    const stripe = await loadStripeJs();
    if (!stripe) {
      setError('Card payments are not configured for this workspace.');
      return null;
    }
    const container = document.getElementById(`checkout-card-${tender.id}`);
    if (!container) return null;
    const elements = stripe.elements({
      clientSecret: prepared.data.clientSecret,
    });
    const paymentElement = elements.create('payment');
    paymentElement.mount(container);
    const entry: CardEntry = {
      elements,
      paymentElement,
      amountMinor,
      clientSecret: prepared.data.clientSecret,
      intentId: prepared.data.paymentIntentId,
    };
    cardEntries.current.set(tender.id, entry);
    return entry;
  }

  async function confirmNewCard(
    tender: Tender,
    amountMinor: number,
  ): Promise<string | null> {
    const stripe = await loadStripeJs();
    if (!stripe) {
      setError('Card payments are not configured for this workspace.');
      return null;
    }
    let entry = cardEntries.current.get(tender.id) ?? null;
    if (!entry || entry.amountMinor !== amountMinor) {
      entry = await mountCard(tender, amountMinor);
    }
    if (!entry) return null;
    const submitted = await entry.paymentElement.submit();
    if (submitted.error) {
      setError(submitted.error.message ?? 'Check the card details.');
      return null;
    }
    const result = await stripe.confirmPayment({
      elements: entry.elements,
      clientSecret: entry.clientSecret,
      confirmRedirect: 'if_required',
    });
    if (result.error) {
      setError(result.error.message ?? 'The card payment did not complete.');
      return null;
    }
    return result.paymentIntent?.id ?? entry.intentId;
  }

  async function addLine() {
    setError(null);
    let amountMinor: number;
    try {
      amountMinor = toMinorUnits(newLineAmount, exponent);
    } catch {
      setError('Enter a line amount like 15.00.');
      return;
    }
    setBusy(true);
    const result = await addVisitLineAction({
      visitId: data.visit.id,
      line: {
        kind: 'other',
        label: newLineLabel.trim(),
        amountMinor,
        taxRateBps: newLineTaxBps === '' ? null : Number(newLineTaxBps),
      },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setLines((current) => [
      ...current,
      {
        id: result.data.lineId,
        kind: 'other',
        label: newLineLabel.trim(),
        amountMinor,
        taxRateBps:
          newLineTaxBps === ''
            ? (defaultRate?.rateBps ?? null)
            : Number(newLineTaxBps),
        serviceId: null,
        staffProfileId: null,
        quantity: 1,
        position: current.length,
      },
    ]);
    setNewLineLabel('');
    setNewLineAmount('');
  }

  async function removeLine(lineId: string) {
    setError(null);
    setBusy(true);
    const result = await removeVisitLineAction({
      visitId: data.visit.id,
      lineId,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setLines((current) => current.filter((line) => line.id !== lineId));
  }

  async function applyDiscountCode() {
    setError(null);
    setBusy(true);
    const result = await setVisitDiscountAction({
      visitId: data.visit.id,
      discount: { kind: 'code', code: codeText.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDiscountInput({ kind: 'fixed', amountMinor: result.data.discountMinor });
    setDiscountEligibleKinds(undefined);
    setNotice('Discount applied.');
    router.refresh();
  }

  async function applyManualDiscount() {
    setError(null);
    let discount: DiscountInput;
    if (manualMode === 'percent') {
      const bps = Math.round(Number(manualValue) * 100);
      if (!Number.isFinite(bps) || bps < 0 || bps > 10000) {
        setError('Enter a discount percent between 0 and 100.');
        return;
      }
      discount = { kind: 'percent', bps };
    } else {
      try {
        discount = {
          kind: 'fixed',
          amountMinor: toMinorUnits(manualValue, exponent),
        };
      } catch {
        setError('Enter a discount amount like 5.00.');
        return;
      }
    }
    setBusy(true);
    const result = await setVisitDiscountAction({
      visitId: data.visit.id,
      discount: { kind: 'manual', discount },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDiscountInput(discount);
    setDiscountEligibleKinds(undefined);
    setNotice('Discount applied.');
    router.refresh();
  }

  async function clearDiscount() {
    setError(null);
    setBusy(true);
    const result = await setVisitDiscountAction({
      visitId: data.visit.id,
      discount: null,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDiscountInput(null);
    setDiscountEligibleKinds(undefined);
    setCodeText('');
    setManualValue('');
  }

  async function applyTip(tip: TipInput | null) {
    setError(null);
    setBusy(true);
    const result = await setVisitTipAction({ visitId: data.visit.id, tip });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setTipInput(tip);
  }

  async function applyCustomTip() {
    let amountMinor: number;
    try {
      amountMinor = toMinorUnits(tipCustom, exponent);
    } catch {
      setError('Enter a tip amount like 5.00.');
      return;
    }
    await applyTip(amountMinor > 0 ? { kind: 'fixed', amountMinor } : null);
  }

  const tenderAmounts = tenders.map((tender) =>
    parseTenderAmount(tender, exponent),
  );
  const tenderSumMinor = tenderAmounts.every((amount) => amount !== null)
    ? tenderAmounts.reduce((sum, amount) => sum + (amount ?? 0), 0)
    : null;

  async function completePayment() {
    setError(null);
    setNotice(null);
    setMismatch(null);
    if (preview.totalMinor < 0) {
      setError('The deposit applied exceeds the visit total.');
      return;
    }
    const amounts: number[] = [];
    for (const tender of tenders) {
      const amount = parseTenderAmount(tender, exponent);
      if (amount === null || amount <= 0) {
        setError('Enter an amount for every payment.');
        return;
      }
      amounts.push(amount);
    }
    const sumMinor = amounts.reduce((sum, amount) => sum + amount, 0);
    if (
      preview.totalMinor === 0
        ? amounts.length > 0
        : sumMinor !== preview.totalMinor
    ) {
      setError(
        sumMinor > preview.totalMinor
          ? 'Those payments exceed the amount due.'
          : 'The payments must cover the amount due exactly.',
      );
      return;
    }

    setBusy(true);
    const payments: FinalisePaymentInput[] = [];
    for (let index = 0; index < tenders.length; index += 1) {
      const tender = tenders[index] as Tender;
      const amountMinor = amounts[index] as number;
      if (tender.method === 'card') {
        if (tender.savedMethodId !== '') {
          const saved = data.savedMethods.find(
            (method) => method.id === tender.savedMethodId,
          );
          const prepared = await prepareVisitCardPaymentAction({
            visitId: data.visit.id,
            amountMinor,
            paymentMethodId:
              saved?.providerPaymentMethodId ?? tender.savedMethodId,
            customerId: saved?.providerCustomerId ?? null,
          });
          if (!prepared.ok) {
            setBusy(false);
            setError(prepared.message);
            return;
          }
          payments.push({
            method: 'card',
            amountMinor,
            providerPaymentIntentId: prepared.data.paymentIntentId,
          });
        } else {
          const intentId = await confirmNewCard(tender, amountMinor);
          if (!intentId) {
            setBusy(false);
            return;
          }
          payments.push({
            method: 'card',
            amountMinor,
            providerPaymentIntentId: intentId,
          });
        }
      } else {
        payments.push({
          method: tender.method,
          amountMinor,
          reference:
            tender.reference.trim() === '' ? null : tender.reference.trim(),
        });
      }
    }

    const result = await finaliseVisitAction({
      visitId: data.visit.id,
      clientTotalMinor: preview.totalMinor,
      payments,
    });
    setBusy(false);
    if (!result.ok) {
      const serverTotals = (
        result.details as { serverTotals?: VisitTotals } | undefined
      )?.serverTotals;
      if (result.code === 'conflict' && serverTotals) {
        setMismatch(serverTotals);
      } else {
        setError(result.message);
      }
      return;
    }
    setInvoiceNumber(result.data.invoiceNumber);
    setNotice(`Paid — invoice ${result.data.invoiceNumber}.`);
    router.refresh();
  }

  const grossMinor = preview.subtotalMinor + data.totals.depositAppliedMinor;
  const tipPresetActive = (bps: number) =>
    tipInput?.kind === 'percent' && tipInput.bps === bps;

  return (
    <div className="flex flex-col gap-6">
      {data.hasOutstandingForm ? (
        <Alert variant="warning">
          A required form is still outstanding. Payment is allowed; check-in is
          not.
        </Alert>
      ) : null}
      {data.visit.status !== 'open' ? (
        <Alert variant="success">
          This visit is {data.visit.status.replace('_', ' ')}.
          {invoiceNumber ? ` Invoice ${invoiceNumber}.` : ''}
        </Alert>
      ) : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {mismatch ? (
        <div className="flex flex-col gap-2">
          <Alert variant="danger">
            The total has changed. Server total:{' '}
            {formatMoney(mismatch.totalMinor, currency)} (subtotal{' '}
            {formatMoney(mismatch.subtotalMinor, currency)}, discount −{' '}
            {formatMoney(mismatch.discountMinor, currency)}, tax{' '}
            {formatMoney(mismatch.taxMinor, currency)}, tip{' '}
            {formatMoney(mismatch.tipMinor, currency)}). Nothing was written.
          </Alert>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => window.location.reload()}
            >
              Reload with the updated total
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card>
            <CardBody>
              <h2 className="text-base font-medium text-text-primary">Lines</h2>
              <ul className="flex flex-col pt-2">
                {lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex items-baseline justify-between gap-3 border-b border-border-subtle py-2"
                  >
                    <span className="min-w-0 text-sm text-text-primary">
                      {line.label}
                      {line.kind === 'deposit_applied' ? (
                        <span className="text-text-secondary"> (deposit)</span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="font-numeric text-sm text-text-primary">
                        {formatMoney(line.amountMinor, currency)}
                      </span>
                      {editable && line.kind !== 'deposit_applied' ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`Remove ${line.label}`}
                          onClick={() => void removeLine(line.id)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              {editable ? (
                <div className="grid gap-3 pt-4 sm:grid-cols-4">
                  <Field id="checkout-line-label" label="Description">
                    <Input
                      value={newLineLabel}
                      onChange={(e) => setNewLineLabel(e.target.value)}
                      placeholder="Extra item"
                    />
                  </Field>
                  <Field id="checkout-line-amount" label="Amount">
                    <Input
                      inputMode="decimal"
                      value={newLineAmount}
                      onChange={(e) => setNewLineAmount(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                  <Field id="checkout-line-tax" label="Tax rate">
                    <Select
                      value={newLineTaxBps}
                      onChange={(e) => setNewLineTaxBps(e.target.value)}
                    >
                      <option value="">Default tax</option>
                      <option value="0">No tax (0%)</option>
                      {data.taxRates.map((rate) => (
                        <option key={rate.id} value={rate.rateBps}>
                          {rate.name} · {(rate.rateBps / 100).toString()}%
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        busy ||
                        newLineLabel.trim() === '' ||
                        newLineAmount === ''
                      }
                      onClick={() => void addLine()}
                    >
                      Add line
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardBody>
          </Card>

          {editable ? (
            <Card>
              <CardBody>
                <h2 className="text-base font-medium text-text-primary">
                  Discount
                </h2>
                <div className="flex flex-wrap items-end gap-3 pt-3">
                  <Field id="checkout-discount-code" label="Code">
                    <Input
                      value={codeText}
                      onChange={(e) => setCodeText(e.target.value)}
                      placeholder="Code"
                      list="checkout-discount-codes"
                    />
                  </Field>
                  {data.discountCodes.length > 0 ? (
                    <datalist id="checkout-discount-codes">
                      {data.discountCodes.map((code) => (
                        <option key={code.id} value={code.code} />
                      ))}
                    </datalist>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy || codeText.trim() === ''}
                    onClick={() => void applyDiscountCode()}
                  >
                    Apply code
                  </Button>
                  {preview.discountMinor > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void clearDiscount()}
                    >
                      Clear discount
                    </Button>
                  ) : null}
                </div>
                {data.canManualDiscount ? (
                  <div className="flex flex-wrap items-end gap-3 pt-3">
                    <Field
                      id="checkout-manual-discount-mode"
                      label="Manual discount"
                    >
                      <Select
                        value={manualMode}
                        onChange={(e) =>
                          setManualMode(e.target.value as 'percent' | 'fixed')
                        }
                      >
                        <option value="percent">Percent</option>
                        <option value="fixed">Amount</option>
                      </Select>
                    </Field>
                    <Field id="checkout-manual-discount-value" label="Value">
                      <Input
                        inputMode="decimal"
                        value={manualValue}
                        onChange={(e) => setManualValue(e.target.value)}
                        placeholder={manualMode === 'percent' ? '10' : '0.00'}
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy || manualValue === ''}
                      onClick={() => void applyManualDiscount()}
                    >
                      Apply manually
                    </Button>
                  </div>
                ) : null}
              </CardBody>
            </Card>
          ) : null}

          {editable ? (
            <Card>
              <CardBody>
                <h2 className="text-base font-medium text-text-primary">Tip</h2>
                <p className="pt-1 text-xs text-text-secondary">
                  On the subtotal after discount. Tip now:{' '}
                  {formatMoney(preview.tipMinor, currency)}
                </p>
                <div className="flex flex-wrap gap-2 pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant={tipInput === null ? 'primary' : 'secondary'}
                    disabled={busy}
                    onClick={() => void applyTip(null)}
                  >
                    0
                  </Button>
                  {[1000, 1500, 2000].map((bps) => (
                    <Button
                      key={bps}
                      type="button"
                      size="sm"
                      variant={tipPresetActive(bps) ? 'primary' : 'secondary'}
                      disabled={busy}
                      onClick={() => void applyTip({ kind: 'percent', bps })}
                    >
                      {(bps / 100).toString()}%
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-3 pt-3">
                  <Field id="checkout-tip-custom" label="Custom tip">
                    <Input
                      inputMode="decimal"
                      value={tipCustom}
                      onChange={(e) => setTipCustom(e.target.value)}
                      placeholder="0.00"
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy || tipCustom === ''}
                    onClick={() => void applyCustomTip()}
                  >
                    Apply tip
                  </Button>
                </div>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardBody>
              <h2 className="text-base font-medium text-text-primary">
                Totals
              </h2>
              <dl
                className="flex flex-col gap-1 pt-3"
                aria-live="polite"
                aria-label="Visit totals"
              >
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-text-secondary">Subtotal</dt>
                  <dd className="font-numeric text-sm text-text-primary">
                    {formatMoney(grossMinor, currency)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-text-secondary">Discount</dt>
                  <dd className="font-numeric text-sm text-text-primary">
                    −{formatMoney(preview.discountMinor, currency)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-text-secondary">Tax</dt>
                  <dd className="font-numeric text-sm text-text-primary">
                    {formatMoney(preview.taxMinor, currency)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-text-secondary">Tip</dt>
                  <dd className="font-numeric text-sm text-text-primary">
                    {formatMoney(preview.tipMinor, currency)}
                  </dd>
                </div>
                {data.totals.depositAppliedMinor > 0 ? (
                  <div className="flex items-baseline justify-between gap-4">
                    <dt className="text-sm text-text-secondary">
                      Deposit applied
                    </dt>
                    <dd className="font-numeric text-sm text-text-primary">
                      −{formatMoney(data.totals.depositAppliedMinor, currency)}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-2">
                  <dt className="text-sm font-medium text-text-primary">
                    Total due
                  </dt>
                  <dd className="font-numeric text-base font-medium text-text-primary">
                    {formatMoney(preview.totalMinor, currency)}
                  </dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          {data.totals.payments.length > 0 ? (
            <Card>
              <CardBody>
                <h2 className="text-base font-medium text-text-primary">
                  Payments
                </h2>
                <ul className="flex flex-col gap-1 pt-2">
                  {data.totals.payments.map((payment) => (
                    <li
                      key={payment.id}
                      className="flex items-baseline justify-between gap-4 text-sm"
                    >
                      <span className="text-text-secondary">
                        {payment.method} · {payment.status}
                        {payment.reference ? ` · ${payment.reference}` : ''}
                      </span>
                      <span className="font-numeric text-text-primary">
                        {formatMoney(payment.amountMinor, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardBody>
              <h2 className="text-base font-medium text-text-primary">
                Payment
              </h2>
              {preview.totalMinor === 0 ? (
                <p className="pt-2 text-sm text-text-secondary">
                  Nothing due — the deposit covers this visit.
                </p>
              ) : editable ? (
                <div className="flex flex-col gap-4 pt-3">
                  {tenders.map((tender) => (
                    <div
                      key={tender.id}
                      className="flex flex-col gap-3 rounded-md border border-border-subtle p-3"
                    >
                      <Field id={`tender-method-${tender.id}`} label="Method">
                        <Select
                          value={tender.method}
                          onChange={(e) => {
                            const method = e.target.value as Tender['method'];
                            updateTender(tender.id, { method, auto: false });
                            if (
                              method === 'card' &&
                              tender.savedMethodId === ''
                            ) {
                              mountedTenders.current.delete(tender.id);
                            }
                          }}
                        >
                          <option value="card">Card</option>
                          <option value="cash">Cash</option>
                          <option value="other">Other</option>
                        </Select>
                      </Field>
                      {tender.method === 'card' &&
                      data.savedMethods.length > 0 ? (
                        <Field id={`tender-saved-${tender.id}`} label="Card">
                          <Select
                            value={tender.savedMethodId}
                            onChange={(e) => {
                              updateTender(tender.id, {
                                savedMethodId: e.target.value,
                              });
                              if (e.target.value === '') {
                                mountedTenders.current.delete(tender.id);
                              }
                            }}
                          >
                            <option value="">New card</option>
                            {data.savedMethods.map((method) => (
                              <option key={method.id} value={method.id}>
                                {method.brand ?? 'Card'} ••••{' '}
                                {method.last4 ?? '····'}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      ) : null}
                      {tender.method === 'card' &&
                      tender.savedMethodId === '' ? (
                        PUBLISHABLE_KEY === '' ? (
                          <p className="text-sm text-text-secondary">
                            Card payments aren't set up here. Take cash or
                            another method.
                          </p>
                        ) : (
                          <div
                            id={`checkout-card-${tender.id}`}
                            className="min-h-12"
                            aria-label="New card details"
                          />
                        )
                      ) : null}
                      {tender.method === 'other' ? (
                        <Field
                          id={`tender-reference-${tender.id}`}
                          label="Reference"
                          optional
                        >
                          <Input
                            value={tender.reference}
                            onChange={(e) =>
                              updateTender(tender.id, {
                                reference: e.target.value,
                              })
                            }
                            placeholder="Bank reference"
                          />
                        </Field>
                      ) : null}
                      <Field id={`tender-amount-${tender.id}`} label="Amount">
                        <Input
                          inputMode="decimal"
                          value={tender.amountMajor}
                          onChange={(e) =>
                            updateTender(tender.id, {
                              amountMajor: e.target.value,
                              auto: false,
                            })
                          }
                        />
                      </Field>
                      {tenders.length > 1 ? (
                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label="Remove this payment"
                            onClick={() =>
                              setTenders((current) =>
                                current.filter((row) => row.id !== tender.id),
                              )
                            }
                          >
                            Remove payment
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={
                        tenderSumMinor === null ||
                        tenderSumMinor >= preview.totalMinor
                      }
                      onClick={() => {
                        tenderSeq.current += 1;
                        const remaining =
                          preview.totalMinor - (tenderSumMinor ?? 0);
                        setTenders((current) => [
                          ...current,
                          {
                            id: `tender-${tenderSeq.current}`,
                            method: 'cash',
                            amountMajor:
                              remaining > 0
                                ? toMajorString(remaining, currency)
                                : '',
                            reference: '',
                            savedMethodId: '',
                            auto: false,
                          },
                        ]);
                      }}
                    >
                      Add payment
                    </Button>
                  </div>
                  {tenderSumMinor !== null &&
                  tenderSumMinor > preview.totalMinor ? (
                    <Alert variant="warning">
                      Those payments exceed the amount due by{' '}
                      {formatMoney(
                        tenderSumMinor - preview.totalMinor,
                        currency,
                      )}
                      .
                    </Alert>
                  ) : null}
                </div>
              ) : (
                <p className="pt-2 text-sm text-text-secondary">
                  Amount due {formatMoney(preview.totalMinor, currency)}.
                </p>
              )}

              {editable ? (
                <div className="flex flex-col gap-2 pt-4">
                  <Button
                    type="button"
                    loading={busy}
                    disabled={invoiceNumber !== null}
                    onClick={() => void completePayment()}
                  >
                    {preview.totalMinor === 0
                      ? 'Complete'
                      : `Complete payment ${formatMoney(preview.totalMinor, currency)}`}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => router.push('/app/sales')}
                  >
                    Save without payment
                  </Button>
                  <p className="text-xs text-text-tertiary">
                    Lines, discount and tip save as you go. Save without payment
                    keeps this visit open.
                  </p>
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
