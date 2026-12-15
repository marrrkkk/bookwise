'use client';

import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { ActionResult } from '@/lib/actions/result';
import { formatDuration } from '@/lib/format/duration';
import { applyActionError } from '@/app/form-utils';
import type { BookingSettingsRecord } from '../../services/catalog-types';

// Booking page settings (workflow §2.3 — the 7 tenant columns;
// the visibility row is a per-SERVICE setting, not a tenant one):
// explicit save with sticky dirty bar, consequence helpers naming
// what changes, guest-booking-off behind an inline strong warning,
// success naming the changed settings (§2 rules).

export interface BookingSettingsFormProps {
  settings: BookingSettingsRecord;
  updateBookingSettingsAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ changedFields?: string[] }>>;
}

const FIELD_LABELS: Record<string, string> = {
  slotGranularityMinutes: 'Slot granularity',
  minNoticeMinutes: 'Minimum notice',
  maxAdvanceDays: 'Maximum advance',
  holdMinutes: 'Hold duration',
  allowAnyStaff: 'Any available staff option',
  showUnavailableSlots: 'Show booked slots as unavailable',
  allowGuestBooking: 'Guest booking',
};

const GRANULARITIES = [5, 10, 15, 20, 30, 60] as const;

const bookingFormSchema = z.object({
  slotGranularityMinutes: z.enum(['5', '10', '15', '20', '30', '60']),
  minNoticeMinutes: z.number().int().min(0),
  maxAdvanceDays: z.number().int().min(1).max(730),
  holdMinutes: z.number().int().min(5).max(30),
  allowAnyStaff: z.boolean(),
  showUnavailableSlots: z.boolean(),
  allowGuestBooking: z.boolean(),
});

type FormValues = z.infer<typeof bookingFormSchema>;

export function BookingSettingsForm({
  settings,
  updateBookingSettingsAction,
}: BookingSettingsFormProps) {
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pendingGuestOff, setPendingGuestOff] = useState(false);
  const [pending, startTransition] = useTransition();

  const defaults: FormValues = {
    slotGranularityMinutes: String(
      settings.slotGranularityMinutes,
    ) as FormValues['slotGranularityMinutes'],
    minNoticeMinutes: settings.minNoticeMinutes,
    maxAdvanceDays: settings.maxAdvanceDays,
    holdMinutes: settings.holdMinutes,
    allowAnyStaff: settings.allowAnyStaff,
    showUnavailableSlots: settings.showUnavailableSlots,
    allowGuestBooking: settings.allowGuestBooking,
  };

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    setError,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(bookingFormSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: defaults,
  });

  const granularity = watch('slotGranularityMinutes');
  const minNotice = watch('minNoticeMinutes');
  const allowAnyStaff = watch('allowAnyStaff');
  const showUnavailable = watch('showUnavailableSlots');
  const allowGuest = watch('allowGuestBooking');

  const granularityChanged = granularity !== defaults.slotGranularityMinutes;
  const minNoticeChanged = minNotice !== defaults.minNoticeMinutes;

  function toPayload(values: FormValues) {
    return {
      slotGranularityMinutes: Number(values.slotGranularityMinutes),
      minNoticeMinutes: values.minNoticeMinutes,
      maxAdvanceDays: values.maxAdvanceDays,
      holdMinutes: values.holdMinutes,
      allowAnyStaff: values.allowAnyStaff,
      showUnavailableSlots: values.showUnavailableSlots,
      allowGuestBooking: values.allowGuestBooking,
    };
  }

  function changedLabels(values: FormValues): string[] {
    const diff: Array<[keyof FormValues, string]> = [
      ['slotGranularityMinutes', FIELD_LABELS.slotGranularityMinutes as string],
      ['minNoticeMinutes', FIELD_LABELS.minNoticeMinutes as string],
      ['maxAdvanceDays', FIELD_LABELS.maxAdvanceDays as string],
      ['holdMinutes', FIELD_LABELS.holdMinutes as string],
      ['allowAnyStaff', FIELD_LABELS.allowAnyStaff as string],
      ['showUnavailableSlots', FIELD_LABELS.showUnavailableSlots as string],
      ['allowGuestBooking', FIELD_LABELS.allowGuestBooking as string],
    ];
    return diff
      .filter(([field]) => values[field] !== defaults[field])
      .map(([, label]) => label);
  }

  function onSubmit(values: FormValues) {
    setFormError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await updateBookingSettingsAction(toPayload(values));
      const message = applyActionError(
        result,
        (field, fieldMessage) =>
          setError(field as FieldPath<FormValues>, { message: fieldMessage }),
        Object.keys(FIELD_LABELS),
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        const labels =
          result.data.changedFields && result.data.changedFields.length > 0
            ? result.data.changedFields.map(
                (field) => FIELD_LABELS[field] ?? field,
              )
            : changedLabels(values);
        reset(values);
        setSuccess(
          labels.length > 0
            ? `Booking settings saved. Updated: ${labels.join(', ')}.`
            : 'Booking settings saved.',
        );
      }
    });
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={handleSubmit(onSubmit)}
    >
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      <Field
        id="booking-granularity"
        label="Slot granularity"
        required
        helper={
          granularityChanged
            ? `Your page will offer times every ${granularity} minutes instead of every ${defaults.slotGranularityMinutes}.`
            : 'How often new times appear on your booking page.'
        }
        error={errors.slotGranularityMinutes?.message}
      >
        <Select
          id="booking-granularity"
          {...register('slotGranularityMinutes')}
        >
          {GRANULARITIES.map((value) => (
            <option key={value} value={String(value)}>
              Every {value} minutes
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="booking-minnotice"
          label="Minimum notice (minutes)"
          required
          helper={
            minNoticeChanged
              ? `Clients can't book within ${formatDuration(typeof minNotice === 'number' ? minNotice : defaults.minNoticeMinutes)}.`
              : 'The earliest a client can book from now.'
          }
          error={errors.minNoticeMinutes?.message}
        >
          <Input
            id="booking-minnotice"
            type="number"
            min={0}
            inputMode="numeric"
            {...register('minNoticeMinutes', { valueAsNumber: true })}
          />
        </Field>
        <Field
          id="booking-maxadvance"
          label="Maximum advance (days)"
          required
          helper="How far ahead clients can book."
          error={errors.maxAdvanceDays?.message}
        >
          <Input
            id="booking-maxadvance"
            type="number"
            min={1}
            max={730}
            inputMode="numeric"
            {...register('maxAdvanceDays', { valueAsNumber: true })}
          />
        </Field>
      </div>

      <Switch
        id="booking-anystaff"
        label="Any available staff option"
        description="Clients can pick 'Any available' when more than one person offers a service."
        checked={allowAnyStaff}
        onCheckedChange={(checked) =>
          setValue('allowAnyStaff', checked === true, { shouldDirty: true })
        }
      />

      <Switch
        id="booking-showunavailable"
        label="Show booked slots as unavailable"
        description="Clients see which times are taken."
        checked={showUnavailable}
        onCheckedChange={(checked) =>
          setValue('showUnavailableSlots', checked === true, {
            shouldDirty: true,
          })
        }
      />

      <div className="flex flex-col gap-2">
        <Switch
          id="booking-guest"
          label="Allow guest booking"
          description="Clients can book without creating an account."
          checked={allowGuest}
          onCheckedChange={(checked) => {
            if (checked === true) {
              setValue('allowGuestBooking', true, { shouldDirty: true });
              return;
            }
            // Turning guest booking off is the one switch that
            // waits for its warning (§2.3): the field stays on
            // until the inline confirm below.
            if (allowGuest) {
              setPendingGuestOff(true);
            }
          }}
        />
        {pendingGuestOff ? (
          <Alert variant="warning" title="Turn off guest booking?">
            <p>
              Clients will have to create an account before they can book. Most
              businesses lose bookings this way, and we recommend leaving guest
              booking on.
            </p>
            <div className="mt-2 flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPendingGuestOff(false)}
              >
                Keep guest booking on
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  setPendingGuestOff(false);
                  setValue('allowGuestBooking', false, { shouldDirty: true });
                }}
              >
                Turn off guest booking
              </Button>
            </div>
          </Alert>
        ) : null}
      </div>

      <Field
        id="booking-hold"
        label="Hold duration (minutes)"
        required
        helper="How long a time is held while a client completes a booking."
        error={errors.holdMinutes?.message}
      >
        <Input
          id="booking-hold"
          type="number"
          min={5}
          max={30}
          inputMode="numeric"
          {...register('holdMinutes', { valueAsNumber: true })}
        />
      </Field>

      {isDirty ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-md border border-border-default bg-bg-surface px-4 py-3 shadow-md">
          <p className="flex-1 text-sm font-medium text-text-primary">
            Unsaved changes
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setPendingGuestOff(false);
              reset();
            }}
          >
            Discard
          </Button>
          <Button type="submit" loading={pending}>
            Save
          </Button>
        </div>
      ) : null}
    </form>
  );
}
