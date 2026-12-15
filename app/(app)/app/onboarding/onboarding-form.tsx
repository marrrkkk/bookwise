'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type FormEvent } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { HoursEditor } from '@/components/onboarding/hours-editor';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { CopyField } from '@/components/ui/copy-field';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { OnboardingChecklist } from '@/components/ui/onboarding-checklist';
import { Radio, RadioGroup } from '@/components/ui/radio';
import { Select } from '@/components/ui/select';
import type { ActionResult } from '@/lib/actions/result';
import type { LocationRecord } from '@/lib/domain/tenancy/locations';
import type { BusinessSettingsRecord } from '@/lib/domain/tenancy/updateBusinessSettings';
import type { ReferenceData } from '@/lib/domain/tenancy/referenceData';
import {
  deriveOnboardingProgress,
  ONBOARDING_COOKIE,
  type DerivedOnboardingProgress,
  type OnboardingCookieState,
  type OnboardingFacts,
  type PaymentChoice,
} from '@/lib/domain/onboarding/progress';
import type { SegmentTemplate } from '@/lib/domain/onboarding/templates';
import { ROLES } from '@/lib/domain/tenancy/permissions';
import {
  createServiceInput,
  createTenantInput,
  inviteMemberInput,
  slugify,
  type CreateServiceInput,
  type CreateTenantInput,
  type InviteMemberInput,
  type WeekHours,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Onboarding wizard (S13): rail + step cards 1–5 + done. Step state
// lives in ?step= (refresh-safe); completion derives from server
// facts + the bw-onboarding cookie (steps 4–5 skips written here).
// Every save goes through the server actions; after a save the page
// re-renders (router.refresh) so rail states re-derive from rows.

type StepSelection = number | 'done';

export interface OnboardingFormProps {
  tenantless: boolean;
  referenceData: ReferenceData;
  tenant: BusinessSettingsRecord | null;
  locations: LocationRecord[];
  services: Array<{ id: string; name: string }>;
  members: Array<{ id: string; displayName: string }>;
  templates: SegmentTemplate[];
  appUrl: string;
  facts: OnboardingFacts;
  initialCookieState: OnboardingCookieState;
  derived: DerivedOnboardingProgress;
  initialStep: StepSelection;
  createTenantAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ tenantId: string; slug: string }>>;
  createLocationAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ locationId: string }>>;
  updateLocationAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ locationId: string }>>;
  applyTemplateAction: (
    raw: unknown,
  ) => Promise<
    ActionResult<{ segment: string; created: number; serviceIds: string[] }>
  >;
  createServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
  inviteMemberAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ token: string; invitationId: string }>>;
}

const createWorkspaceClientSchema = createTenantInput.extend({
  slug: z
    .string()
    .trim()
    .max(40)
    .regex(
      /^([a-z0-9]+(?:-[a-z0-9]+)*)?$/,
      'Use lowercase letters, numbers and hyphens',
    )
    .optional(),
});

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  staff: 'Staff',
  front_desk: 'Front desk',
  readonly: 'Read-only',
};

export function OnboardingForm(props: OnboardingFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<StepSelection>(props.initialStep);
  const [cookieState, setCookieState] = useState<OnboardingCookieState>(
    props.initialCookieState,
  );
  const [railDismissed, setRailDismissed] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setStep(props.initialStep);
  }, [props.initialStep]);

  const derived = deriveOnboardingProgress(props.facts, cookieState);

  function goToStep(next: StepSelection) {
    setStep(next);
    router.push(`/app/onboarding?step=${next}`);
  }

  function refreshAndGo(next: StepSelection) {
    router.refresh();
    goToStep(next);
  }

  function writeCookie(patch: OnboardingCookieState) {
    const next = { ...cookieState, ...patch };
    setCookieState(next);
    document.cookie = `${ONBOARDING_COOKIE}=${encodeURIComponent(JSON.stringify(next))}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  const bookingLink = props.tenant
    ? `${props.appUrl}/b/${props.tenant.slug}`
    : null;

  return (
    <div className="flex w-full flex-col gap-6 lg:flex-row">
      {!railDismissed && step !== 'done' ? (
        <div className="w-full shrink-0 lg:w-70">
          <OnboardingChecklist
            steps={derived.steps}
            onDismiss={() => setRailDismissed(true)}
          />
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col gap-6">
        {step === 'done' ? (
          <Card>
            <CardHeader>
              <h1 className="text-2xl font-semibold text-text-primary">
                You can take bookings now.
              </h1>
            </CardHeader>
            <CardBody>
              <div className="flex flex-col gap-4">
                {bookingLink ? (
                  <>
                    <CopyField
                      id="booking-link"
                      label="Your booking link"
                      value={bookingLink}
                    />
                    <p className="text-sm text-text-secondary">
                      <a
                        href={bookingLink}
                        target="_blank"
                        rel="noreferrer"
                        className="text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                      >
                        Open your booking page →
                      </a>
                    </p>
                  </>
                ) : null}
                <div>
                  <Button
                    type="button"
                    onClick={() => goToStep(1)}
                    variant="secondary"
                  >
                    Back to setup
                  </Button>{' '}
                  <Button type="button" onClick={() => router.push('/app')}>
                    Go to your workspace
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>
        ) : step === 1 ? (
          <Step1Business
            {...props}
            pending={pending}
            startTransition={startTransition}
            onCreated={() => refreshAndGo(2)}
          />
        ) : step === 2 ? (
          <Step2Location
            {...props}
            pending={pending}
            startTransition={startTransition}
            onSaved={() => refreshAndGo(3)}
            onBack={() => goToStep(1)}
          />
        ) : step === 3 ? (
          <Step3Services
            {...props}
            pending={pending}
            startTransition={startTransition}
            onDone={() => refreshAndGo(4)}
            onBack={() => goToStep(2)}
          />
        ) : step === 4 ? (
          <Step4Invite
            {...props}
            pending={pending}
            startTransition={startTransition}
            onDone={() => {
              // Continuing without an invite is a skip: record it so
              // the rail can complete (facts win when an invite/member
              // exists, cookie only fills the gap).
              writeCookie({ step4: 'skipped' });
              refreshAndGo(5);
            }}
            onSkip={() => {
              writeCookie({ step4: 'skipped' });
              goToStep(5);
            }}
            onBack={() => goToStep(3)}
          />
        ) : (
          <Step5Payment
            {...props}
            onDone={(choice: PaymentChoice) => {
              writeCookie({ step5: choice });
              goToStep('done');
              router.refresh();
            }}
            onBack={() => goToStep(4)}
          />
        )}
      </div>
    </div>
  );
}

interface StepProps extends OnboardingFormProps {
  pending: boolean;
  startTransition: (fn: () => void | Promise<void>) => void;
}

function Step1Business({
  tenantless,
  tenant,
  referenceData,
  pending,
  startTransition,
  createTenantAction,
  onCreated,
}: StepProps & { onCreated: () => void }) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<z.infer<typeof createWorkspaceClientSchema>>({
    resolver: zodResolver(createWorkspaceClientSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      name: tenant?.name ?? '',
      slug: '',
      timezone:
        tenant?.timezone ??
        (referenceData.timeZones.includes('UTC')
          ? 'UTC'
          : (referenceData.timeZones[0] ?? '')),
      currency: tenant?.currency ?? referenceData.currencies[0]?.code ?? '',
      locale: tenant?.locale ?? 'en-US',
    },
  });
  const nameValue = watch('name');
  const slugValue = watch('slug');
  const previewSlug = slugValue?.trim()
    ? slugValue.trim()
    : slugify(nameValue ?? '');

  if (!tenantless && tenant) {
    return (
      <Card>
        <CardHeader>
          <h1 className="text-2xl font-semibold text-text-primary">
            Your business
          </h1>
          <p className="text-sm text-text-secondary">
            This is the name on your booking page.
          </p>
        </CardHeader>
        <CardBody>
          <p className="text-base text-text-primary">
            {tenant.name} · {tenant.slug}
          </p>
          <p className="mt-2 text-sm text-text-secondary">
            Business details are done. You can change them later in Settings →
            Business.
          </p>
          <div className="mt-4">
            <Button type="button" onClick={onCreated}>
              Continue
            </Button>
          </div>
        </CardBody>
      </Card>
    );
  }

  type Step1Values = z.infer<typeof createWorkspaceClientSchema>;
  function onSubmit(values: Step1Values) {
    setFormError(null);
    startTransition(async () => {
      const payload: CreateTenantInput = {
        name: values.name,
        slug: values.slug?.trim() ? values.slug.trim() : undefined,
        timezone: values.timezone,
        currency: values.currency,
        locale: values.locale,
      };
      const result = await createTenantAction(payload);
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<Step1Values>, { message: fieldMessage }),
        ['name', 'slug', 'timezone', 'currency', 'locale'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        onCreated();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-2xl font-semibold text-text-primary">
          Your business
        </h1>
        <p className="text-sm text-text-secondary">
          This is the name on your booking page.
        </p>
      </CardHeader>
      <CardBody>
        {formError ? <Alert variant="danger">{formError}</Alert> : null}
        <form
          className="mt-4 flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit(onSubmit)}
        >
          <Field
            id="ob-name"
            label="Business name"
            required
            error={errors.name?.message}
          >
            <Input
              id="ob-name"
              type="text"
              autoComplete="organization"
              placeholder="Acme Barbers"
              {...register('name')}
            />
          </Field>
          <Field
            id="ob-slug"
            label="Booking link"
            required
            helper={`Your booking page will be at /b/${previewSlug}. You can change it until your first booking, then it locks so client links keep working.`}
            error={errors.slug?.message}
          >
            <Input
              id="ob-slug"
              type="text"
              autoComplete="off"
              placeholder={slugify(nameValue ?? '')}
              {...register('slug')}
            />
          </Field>
          <Field
            id="ob-timezone"
            label="Time zone"
            required
            helper="You can't change this after your first appointment."
            error={errors.timezone?.message}
          >
            <Select id="ob-timezone" {...register('timezone')}>
              {referenceData.timeZones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="ob-currency"
            label="Currency"
            required
            helper="You can't change this after your first payment."
            error={errors.currency?.message}
          >
            <Select id="ob-currency" {...register('currency')}>
              {referenceData.currencies.map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.code} — {currency.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="ob-locale"
            label="Locale"
            required
            helper="Language and region, for example en-US."
            error={errors.locale?.message}
          >
            <Input id="ob-locale" type="text" {...register('locale')} />
          </Field>
          <Button type="submit" loading={pending}>
            Continue
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function nullableOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function Step2Location({
  tenant,
  locations,
  referenceData,
  pending,
  startTransition,
  createLocationAction,
  updateLocationAction,
  onSaved,
  onBack,
}: StepProps & { onSaved: () => void; onBack: () => void }) {
  const existing = locations[0] ?? null;
  const [formError, setFormError] = useState<string | null>(null);
  const [hoursError, setHoursError] = useState<string | undefined>(undefined);
  const [name, setName] = useState(existing?.name ?? 'Main location');
  const [timezone, setTimezone] = useState(
    existing?.timezone ??
      tenant?.timezone ??
      (referenceData.timeZones.includes('UTC')
        ? 'UTC'
        : (referenceData.timeZones[0] ?? '')),
  );
  const [addressLine1, setAddressLine1] = useState(
    existing?.addressLine1 ?? '',
  );
  const [city, setCity] = useState(existing?.city ?? '');
  const [postalCode, setPostalCode] = useState(existing?.postalCode ?? '');
  const [countryCode, setCountryCode] = useState(existing?.countryCode ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [hours, setHours] = useState<WeekHours>(existing?.hours ?? {});
  const [saved, setSaved] = useState(false);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setHoursError(undefined);
    const payload = {
      name: name.trim(),
      timezone,
      addressLine1: nullableOrNull(addressLine1),
      city: nullableOrNull(city),
      postalCode: nullableOrNull(postalCode),
      countryCode: countryCode.trim() ? countryCode.trim().toUpperCase() : null,
      phone: nullableOrNull(phone),
      hours,
    };
    startTransition(async () => {
      const result = existing
        ? await updateLocationAction({ ...payload, locationId: existing.id })
        : await createLocationAction(payload);
      if (!result.ok) {
        if (result.fieldErrors?.hours) {
          setHoursError(result.fieldErrors.hours);
        }
        setFormError(result.message);
        return;
      }
      setSaved(true);
      onSaved();
    });
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-2xl font-semibold text-text-primary">
          Where you work
        </h1>
        <p className="text-sm text-text-secondary">
          Your hours here decide when you can be booked.
        </p>
      </CardHeader>
      <CardBody>
        {formError ? <Alert variant="danger">{formError}</Alert> : null}
        {saved ? (
          <Alert variant="success" className="mt-2">
            Location saved.
          </Alert>
        ) : null}
        <form
          className="mt-4 flex flex-col gap-4"
          noValidate
          onSubmit={onSubmit}
        >
          <Field id="loc-name" label="Location name" required>
            <Input
              id="loc-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field
            id="loc-address"
            label="Address"
            required
            helper="Search is not available here — type the address; the free-text path is always available."
          >
            <Input
              id="loc-address"
              type="text"
              autoComplete="street-address"
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field id="loc-city" label="City">
              <Input
                id="loc-city"
                type="text"
                autoComplete="address-level2"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </Field>
            <Field id="loc-postal" label="Postal code">
              <Input
                id="loc-postal"
                type="text"
                autoComplete="postal-code"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
              />
            </Field>
            <Field
              id="loc-country"
              label="Country code"
              helper="Two letters, for example GB."
            >
              <Input
                id="loc-country"
                type="text"
                autoComplete="country"
                maxLength={2}
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
              />
            </Field>
          </div>
          <Field id="loc-timezone" label="Time zone" required>
            <Select
              id="loc-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {referenceData.timeZones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="loc-phone"
            label="Phone"
            required
            helper="Shown on your booking page when there are no slots."
          >
            <Input
              id="loc-phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field
            id="loc-hours"
            label="Opening hours"
            required
            error={hoursError}
          >
            <HoursEditor
              value={hours}
              onChange={setHours}
              idPrefix="loc-hours"
              disabled={pending}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onBack}>
              Back
            </Button>
            <Button type="submit" loading={pending}>
              Continue
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function Step3Services({
  templates,
  services,
  pending,
  startTransition,
  applyTemplateAction,
  createServiceAction,
  onDone,
  onBack,
}: StepProps & { onDone: () => void; onBack: () => void }) {
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CreateServiceInput>({
    resolver: zodResolver(createServiceInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      name: '',
      durationMinutes: 45,
      priceMajor: '',
      bufferAfterMinutes: 10,
      showOnBookingPage: true,
    },
  });

  function chooseTemplate(segment: string) {
    setFormError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await applyTemplateAction({ segment });
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      setNotice(
        `You can take bookings now. ${result.data.created} services added — edit them any time in Services.`,
      );
    });
  }

  function onManualSubmit(values: CreateServiceInput) {
    setFormError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await createServiceAction({
        ...values,
        categoryName: values.categoryName?.trim()
          ? values.categoryName.trim()
          : undefined,
      });
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<CreateServiceInput>, {
            message: fieldMessage,
          }),
        [
          'name',
          'durationMinutes',
          'priceMajor',
          'bufferAfterMinutes',
          'categoryName',
        ],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setNotice('You can take bookings now.');
        setManualOpen(false);
      }
    });
  }

  const hasService = services.length > 0 || notice !== null;

  return (
    <Card>
      <CardHeader>
        <h1 className="text-2xl font-semibold text-text-primary">
          What you offer
        </h1>
        <p className="text-sm text-text-secondary">
          You&apos;ll be bookable as soon as one service is published.
        </p>
      </CardHeader>
      <CardBody>
        <div className="flex flex-col gap-4">
          {formError ? <Alert variant="danger">{formError}</Alert> : null}
          {notice ? <Alert variant="success">{notice}</Alert> : null}
          <p className="text-base font-medium text-text-primary">
            Add your first service
          </p>
          <p className="text-sm text-text-secondary">
            Pick a template and edit it, or add one yourself.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {templates.map((template) => (
              <button
                key={template.segment}
                type="button"
                disabled={pending}
                onClick={() => chooseTemplate(template.segment)}
                className="flex flex-col items-start gap-1 rounded-md border border-border-default bg-bg-surface px-4 py-3 text-left hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus disabled:cursor-not-allowed disabled:text-text-disabled"
              >
                <span className="text-base font-medium text-text-primary">
                  {template.label}
                </span>
                <span className="text-sm text-text-secondary">
                  {template.services.map((s) => s.name).join(' · ')}
                </span>
              </button>
            ))}
          </div>
          {!manualOpen ? (
            <div>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setManualOpen(true)}
              >
                Add a service manually
              </Button>
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={handleSubmit(onManualSubmit)}
            >
              <Field
                id="svc-name"
                label="Service name"
                required
                error={errors.name?.message}
              >
                <Input id="svc-name" type="text" {...register('name')} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field
                  id="svc-duration"
                  label="Duration (minutes)"
                  required
                  error={errors.durationMinutes?.message}
                >
                  <Input
                    id="svc-duration"
                    type="number"
                    min={5}
                    step={5}
                    {...register('durationMinutes', { valueAsNumber: true })}
                  />
                </Field>
                <Field
                  id="svc-price"
                  label="Price"
                  required
                  error={errors.priceMajor?.message}
                >
                  <Input
                    id="svc-price"
                    type="text"
                    inputMode="decimal"
                    placeholder="45.00"
                    {...register('priceMajor')}
                  />
                </Field>
                <Field
                  id="svc-buffer"
                  label="Buffer after (minutes)"
                  error={errors.bufferAfterMinutes?.message}
                >
                  <Input
                    id="svc-buffer"
                    type="number"
                    min={0}
                    step={5}
                    {...register('bufferAfterMinutes', { valueAsNumber: true })}
                  />
                </Field>
              </div>
              <Field
                id="svc-category"
                label="Category (optional)"
                error={errors.categoryName?.message}
              >
                <Input
                  id="svc-category"
                  type="text"
                  {...register('categoryName')}
                />
              </Field>
              <label className="flex items-center gap-2 text-sm text-text-primary">
                <input type="checkbox" {...register('showOnBookingPage')} />
                Show on my booking page
              </label>
              <div>
                <Button type="submit" loading={pending}>
                  Add service
                </Button>
              </div>
            </form>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onBack}>
              Back
            </Button>
            <Button type="button" disabled={!hasService} onClick={onDone}>
              Continue
            </Button>
          </div>
          {!hasService ? (
            <p className="text-sm text-text-secondary">
              Add a service to continue — templates create them in one tap.
            </p>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}

function Step4Invite({
  members,
  appUrl,
  pending,
  startTransition,
  inviteMemberAction,
  onDone,
  onSkip,
  onBack,
}: StepProps & {
  onDone: () => void;
  onSkip: () => void;
  onBack: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<InviteMemberInput>({
    resolver: zodResolver(inviteMemberInput),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: { email: '', role: 'staff' },
  });

  function onSubmit(values: InviteMemberInput) {
    setFormError(null);
    setInviteLink(null);
    startTransition(async () => {
      const result = await inviteMemberAction(values);
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<InviteMemberInput>, {
            message: fieldMessage,
          }),
        ['email', 'role'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        setInviteLink(`${appUrl}/invite/${result.data.token}`);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <h1 className="text-2xl font-semibold text-text-primary">Who works</h1>
        <p className="text-sm text-text-secondary">
          You can add colleagues later; it isn&apos;t needed to take a booking.
          {members.length > 0
            ? ` So far: ${members.map((m) => m.displayName).join(', ')}.`
            : ' You, so far.'}
        </p>
      </CardHeader>
      <CardBody>
        <div className="flex flex-col gap-4">
          {formError ? <Alert variant="danger">{formError}</Alert> : null}
          {inviteLink ? (
            <div className="flex flex-col gap-3">
              <Alert variant="success">
                Invitation created. Share this link:
              </Alert>
              <CopyField
                id="invite-link"
                label="Invitation link"
                value={inviteLink}
              />
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              noValidate
              onSubmit={handleSubmit(onSubmit)}
            >
              <Field
                id="inv-email"
                label="Email"
                required
                error={errors.email?.message}
              >
                <Input
                  id="inv-email"
                  type="email"
                  autoComplete="email"
                  {...register('email')}
                />
              </Field>
              <Field
                id="inv-role"
                label="Role"
                required
                error={errors.role?.message}
              >
                <Select id="inv-role" {...register('role')}>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </Select>
              </Field>
              <div>
                <Button type="submit" loading={pending}>
                  Send invitation
                </Button>
              </div>
            </form>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={onBack}>
              Back
            </Button>
            <Button type="button" variant="ghost" onClick={onSkip}>
              Skip for now
            </Button>
            <Button type="button" onClick={onDone}>
              Continue
            </Button>
          </div>
          <p className="text-sm text-text-secondary">
            Skipping is fine: you can book clients either way, and invitations
            can be sent later from Team.
          </p>
        </div>
      </CardBody>
    </Card>
  );
}

function Step5Payment({
  onDone,
  onBack,
}: {
  onDone: (choice: PaymentChoice) => void;
  onBack: () => void;
}) {
  const [choice, setChoice] = useState<PaymentChoice | ''>('');

  return (
    <Card>
      <CardHeader>
        <h1 className="text-2xl font-semibold text-text-primary">Get paid</h1>
        <p className="text-sm text-text-secondary">
          Optional. You can take deposits later in Settings.
        </p>
      </CardHeader>
      <CardBody>
        <div className="flex flex-col gap-4">
          <RadioGroup
            aria-label="How will you take payment?"
            value={choice}
            onValueChange={(value) => setChoice(value as PaymentChoice)}
          >
            <Radio
              value="person"
              label="In person only"
              description="Checkout records cash or terminal payments; no online charges."
            />
            <Radio
              value="card"
              label="Card on file + deposits"
              description="Connect Stripe in Settings → Payments when you're ready to take deposits online."
              disabled
            />
            <Radio
              value="later"
              label="Later"
              description="Nothing is set up now; Settings keeps a hint until you choose."
            />
          </RadioGroup>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={onBack}>
              Back
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onDone('skipped')}
            >
              Skip for now
            </Button>
            <Button
              type="button"
              disabled={choice === '' || choice === 'card'}
              onClick={() => choice && onDone(choice as PaymentChoice)}
            >
              Continue
            </Button>
          </div>
          <p className="text-sm text-text-secondary">
            You can book clients either way; taking deposits needs the card
            option in Settings.
          </p>
        </div>
      </CardBody>
    </Card>
  );
}
