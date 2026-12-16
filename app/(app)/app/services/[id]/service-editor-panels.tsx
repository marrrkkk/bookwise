'use client';

import type { UseFormReturn } from 'react-hook-form';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { STAFF_COLORS } from '@/lib/domain/tenancy/schema';
import type { CategoryRecord, IntakeFormOption } from '../catalog-types';
import type { ServiceEditorValues } from './service-editor-schema';
import { cn } from '@/components/ui/cn';
import { focusRing } from '@/components/ui/focus';

// Basics / Pricing / Duration / Rules / Forms / Deposit panels for
// the service editor (one <form> spans every tab; panels stay
// mounted hidden via Radix forceMount so RHF state survives tab
// switches). Controls are RHF-registered where the field is a
// plain input; Checkbox/Switch rows are controlled via watch +
// setValue. readOnly renders disabled controls and no save bar
// (the shell carries the single readonly notice).

export interface EditorPanelsProps {
  form: UseFormReturn<ServiceEditorValues>;
  readOnly: boolean;
  categories: CategoryRecord[];
  currency: string;
  /** Phase 7 F4: Forms tab wiring (optional so other panels/tests omit). */
  forms?: IntakeFormOption[];
  intakeFormId?: string;
  onIntakeFormChange?: (formId: string) => void;
}

const COLOR_CLASSES: Record<string, string> = {
  'data-1': 'bg-data-1',
  'data-2': 'bg-data-2',
  'data-3': 'bg-data-3',
  'data-4': 'bg-data-4',
  'data-5': 'bg-data-5',
  'data-6': 'bg-data-6',
  'data-7': 'bg-data-7',
  'data-8': 'bg-data-8',
};

export function BasicsPanel({ form, readOnly, categories }: EditorPanelsProps) {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = form;
  const color = watch('color');
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-name"
        label="Service name"
        required
        error={errors.name?.message}
      >
        <Input
          id="svc-name"
          type="text"
          placeholder="Haircut"
          disabled={readOnly}
          {...register('name')}
        />
      </Field>
      <Field
        id="svc-slug"
        label="Link slug (optional)"
        helper="Used in your booking page link for this service. Leave blank to create it from the name."
        error={errors.slug?.message}
      >
        <Input
          id="svc-slug"
          type="text"
          autoComplete="off"
          placeholder="haircut"
          disabled={readOnly}
          {...register('slug')}
        />
      </Field>
      <Field
        id="svc-category"
        label="Category (optional)"
        error={errors.categoryId?.message}
      >
        <Select
          id="svc-category"
          disabled={readOnly}
          {...register('categoryId')}
        >
          <option value="">No category</option>
          {categories
            .filter((c) => !c.archivedAt)
            .map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
        </Select>
      </Field>
      <Field
        id="svc-description"
        label="Description (optional)"
        error={errors.description?.message}
      >
        <Textarea
          id="svc-description"
          rows={3}
          disabled={readOnly}
          placeholder="What clients should expect"
          {...register('description')}
        />
      </Field>
      <Field
        id="svc-image"
        label="Image URL (optional)"
        error={errors.imageUrl?.message}
      >
        <Input
          id="svc-image"
          type="text"
          autoComplete="off"
          placeholder="https://…"
          disabled={readOnly}
          {...register('imageUrl')}
        />
      </Field>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium text-text-primary">
          Colour (optional)
        </p>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Service colour"
        >
          <button
            type="button"
            aria-pressed={color === ''}
            disabled={readOnly}
            onClick={() => setValue('color', '', { shouldDirty: true })}
            className={cn(
              'flex h-8 items-center rounded-sm border px-2 text-sm text-text-primary disabled:cursor-not-allowed',
              color === '' ? 'border-border-selected' : 'border-border-default',
              focusRing,
            )}
          >
            None
          </button>
          {STAFF_COLORS.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={`Colour ${option}`}
              aria-pressed={color === option}
              disabled={readOnly}
              onClick={() => setValue('color', option, { shouldDirty: true })}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-full disabled:cursor-not-allowed',
                color === option &&
                  'outline-2 outline-offset-2 outline-border-selected',
                focusRing,
              )}
            >
              <span
                aria-hidden="true"
                className={cn('h-6 w-6 rounded-full', COLOR_CLASSES[option])}
              />
            </button>
          ))}
        </div>
      </div>
      <Field id="svc-kind" label="Kind" required error={errors.kind?.message}>
        <Select id="svc-kind" disabled={readOnly} {...register('kind')}>
          <option value="appointment">Appointment</option>
          <option value="class">Class</option>
        </Select>
      </Field>
    </div>
  );
}

export function PricingPanel({ form, readOnly, currency }: EditorPanelsProps) {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = form;
  const taxInclusive = watch('taxInclusive');
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-price"
        label={`Price (${currency})`}
        required
        helper="The price clients see and pay for this service."
        error={errors.priceMajor?.message}
      >
        <Input
          id="svc-price"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="45.00"
          disabled={readOnly}
          {...register('priceMajor')}
        />
      </Field>
      <Field
        id="svc-taxrate"
        label="Tax rate (optional)"
        helper="Leave blank to use your standard rate."
        error={errors.taxRateBps?.message}
      >
        <Input
          id="svc-taxrate"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Standard rate"
          disabled={readOnly}
          {...register('taxRateBps')}
        />
      </Field>
      <Switch
        id="svc-taxinclusive"
        label="Price includes tax"
        description="Clients see the final price, tax already included."
        checked={taxInclusive}
        disabled={readOnly}
        onCheckedChange={(checked) =>
          setValue('taxInclusive', checked === true, { shouldDirty: true })
        }
      />
    </div>
  );
}

export function DurationPanel({ form, readOnly }: EditorPanelsProps) {
  const {
    register,
    watch,
    formState: { errors },
  } = form;
  const kind = watch('kind');
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-duration"
        label="Duration (minutes)"
        required
        helper="How long the appointment takes, in multiples of 5 minutes."
        error={errors.durationMinutes?.message}
      >
        <Input
          id="svc-duration"
          type="number"
          step={5}
          min={5}
          disabled={readOnly}
          {...register('durationMinutes', { valueAsNumber: true })}
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="svc-bufferbefore"
          label="Buffer before (minutes)"
          error={errors.bufferBeforeMinutes?.message}
        >
          <Input
            id="svc-bufferbefore"
            type="number"
            min={0}
            max={240}
            disabled={readOnly}
            {...register('bufferBeforeMinutes', { valueAsNumber: true })}
          />
        </Field>
        <Field
          id="svc-bufferafter"
          label="Buffer after (minutes)"
          error={errors.bufferAfterMinutes?.message}
        >
          <Input
            id="svc-bufferafter"
            type="number"
            min={0}
            max={240}
            disabled={readOnly}
            {...register('bufferAfterMinutes', { valueAsNumber: true })}
          />
        </Field>
      </div>
      {kind === 'class' ? (
        <Field
          id="svc-capacity"
          label="Capacity"
          required
          helper="How many people can book this class at once. Classes need at least 2."
          error={errors.capacity?.message}
        >
          <Input
            id="svc-capacity"
            type="number"
            min={2}
            disabled={readOnly}
            {...register('capacity', { valueAsNumber: true })}
          />
        </Field>
      ) : null}
    </div>
  );
}

export function RulesPanel({ form, readOnly }: EditorPanelsProps) {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = form;
  const requiresApproval = watch('requiresApproval');
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-visibility"
        label="Visibility"
        required
        helper="Public appears on your booking page. Link only is bookable from a direct link but hidden from listings. Hidden can't be booked online."
        error={errors.visibility?.message}
      >
        <Select
          id="svc-visibility"
          disabled={readOnly}
          {...register('visibility')}
        >
          <option value="public">Public</option>
          <option value="link">Link only</option>
          <option value="hidden">Hidden</option>
        </Select>
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="svc-minnotice"
          label="Minimum notice (optional)"
          helper="Minutes before the start clients must book. Blank uses your booking settings."
          error={errors.minNoticeMinutes?.message}
        >
          <Input
            id="svc-minnotice"
            type="number"
            min={0}
            inputMode="numeric"
            placeholder="Booking settings"
            disabled={readOnly}
            {...register('minNoticeMinutes')}
          />
        </Field>
        <Field
          id="svc-maxadvance"
          label="Maximum advance (optional)"
          helper="Days ahead clients can book. Blank uses your booking settings."
          error={errors.maxAdvanceDays?.message}
        >
          <Input
            id="svc-maxadvance"
            type="number"
            min={1}
            max={730}
            inputMode="numeric"
            placeholder="Booking settings"
            disabled={readOnly}
            {...register('maxAdvanceDays')}
          />
        </Field>
      </div>
      <Field
        id="svc-maxperday"
        label="Max bookings per client per day (optional)"
        helper="Blank means no per-client daily limit for this service."
        error={errors.maxPerClientPerDay?.message}
      >
        <Input
          id="svc-maxperday"
          type="number"
          min={1}
          inputMode="numeric"
          disabled={readOnly}
          {...register('maxPerClientPerDay')}
        />
      </Field>
      <Switch
        id="svc-approval"
        label="Requires your approval"
        description="Bookings stay pending until you approve them."
        checked={requiresApproval}
        disabled={readOnly}
        onCheckedChange={(checked) =>
          setValue('requiresApproval', checked === true, { shouldDirty: true })
        }
      />
    </div>
  );
}

export function FormsPanel({
  readOnly,
  forms,
  intakeFormId,
  onIntakeFormChange,
}: EditorPanelsProps) {
  const options = forms ?? [];
  const selectedId = intakeFormId ?? '';
  const selectedName =
    options.find((form) => form.id === selectedId)?.name ?? null;
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-form"
        label="Intake form (optional)"
        helper="Clients booking this service are asked to complete this form before check-in. A required form blocks check-in until it is submitted."
      >
        <Select
          id="svc-form"
          value={selectedId}
          disabled={readOnly || !onIntakeFormChange}
          data-testid="svc-intake-form"
          onChange={(event) => onIntakeFormChange?.(event.target.value)}
        >
          <option value="">No intake form</option>
          {options.map((form) => (
            <option key={form.id} value={form.id}>
              {form.name}
              {form.isRequired ? ' (required)' : ''}
            </option>
          ))}
        </Select>
      </Field>
      <p className="text-sm text-text-secondary">
        {readOnly
          ? selectedName
            ? `This service's intake form is ${selectedName}.`
            : 'This service has no intake form.'
          : selectedName
            ? `Clients booking this service complete “${selectedName}” before check-in.`
            : 'No intake form is assigned to this service. Clients won\'t be asked extra questions for it.'}
      </p>
    </div>
  );
}

export function DepositPanel({ form, readOnly, currency }: EditorPanelsProps) {
  const {
    register,
    watch,
    formState: { errors },
  } = form;
  const mode = watch('depositMode');
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="svc-depositmode"
        label="Deposit"
        required
        error={errors.depositMode?.message}
      >
        <Select
          id="svc-depositmode"
          disabled={readOnly}
          {...register('depositMode')}
        >
          <option value="none">No deposit</option>
          <option value="fixed">Fixed amount</option>
          <option value="percent">Percentage of the price</option>
          <option value="full">Full price</option>
        </Select>
      </Field>
      {mode === 'fixed' ? (
        <Field
          id="svc-depositvalue"
          label={`Deposit amount (${currency})`}
          required
          helper="Taken when the client books."
          error={errors.depositValueMajor?.message}
        >
          <Input
            id="svc-depositvalue"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="20.00"
            disabled={readOnly}
            {...register('depositValueMajor')}
          />
        </Field>
      ) : null}
      {mode === 'percent' ? (
        <Field
          id="svc-depositpercent"
          label="Deposit percentage"
          required
          helper="Percentage of the price taken when the client books, from 1 to 100."
          error={errors.depositPercent?.message}
        >
          <Input
            id="svc-depositpercent"
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            disabled={readOnly}
            {...register('depositPercent')}
          />
        </Field>
      ) : null}
      {mode === 'full' ? (
        <p className="text-sm text-text-secondary">
          The full price is taken when the client books.
        </p>
      ) : null}
      {mode === 'none' ? (
        <p className="text-sm text-text-secondary">
          Clients pay nothing online for this service. Payment is taken at the
          visit.
        </p>
      ) : null}
    </div>
  );
}
