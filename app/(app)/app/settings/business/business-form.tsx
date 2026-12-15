'use client';

import { useState, useTransition, type CSSProperties } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { ActionResult } from '@/lib/actions/result';
import type { CurrencyOption } from '@/lib/domain/tenancy/referenceData';
import type { UpdateBusinessSettingsInput } from '@/lib/domain/tenancy/schema';
import type { BusinessSettingsRecord } from '@/lib/domain/tenancy/updateBusinessSettings';
import { applyActionError } from '@/app/form-utils';

// Business settings form (workflow §2.1/§2): explicit save with a
// sticky dirty bar ("Unsaved changes" + Save/Discard), inline
// validation on blur, and a success line naming what changed. The
// brand colour shows a live swatch; unreadable-on-white colours
// are refused by the domain with the measured ratio (S6).

export interface BusinessSettingsFormProps {
  settings: BusinessSettingsRecord;
  timeZones: string[];
  currencies: CurrencyOption[];
  updateBusinessSettingsAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ changedFields: string[] }>>;
}

const FIELD_LABELS: Record<string, string> = {
  name: 'Business name',
  slug: 'Booking link',
  logoUrl: 'Logo',
  brandColor: 'Brand colour',
  displayFont: 'Display font',
  phone: 'Phone',
  email: 'Email',
  website: 'Website',
  about: 'About',
  locale: 'Locale',
  timezone: 'Time zone',
  currency: 'Currency',
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

// Client mirror of the domain schema with empty-string = clear for
// nullable fields (the server schema accepts null instead).
const businessFormSchema = z.object({
  name: z.string().trim().min(1, 'Enter your business name').max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      'Use lowercase letters, numbers and hyphens',
    ),
  logoUrl: z.string().trim().max(2048),
  brandColor: z.union([
    z.literal(''),
    z.string().trim().regex(HEX_RE, 'Use a colour like #1a73e8'),
  ]),
  displayFont: z.enum(['system', 'editorial', 'geometric']),
  phone: z.string().trim().max(40),
  email: z.union([
    z.literal(''),
    z.string().trim().max(254).email('Enter a valid email'),
  ]),
  website: z.string().trim().max(2048),
  about: z.string().trim().max(2000),
  locale: z.string().trim().min(1).max(35),
  timezone: z.string().trim().min(1).max(64),
  currency: z.string().length(3),
});

type FormValues = z.infer<typeof businessFormSchema>;

export function BusinessSettingsForm({
  settings,
  timeZones,
  currencies,
  updateBusinessSettingsAction,
}: BusinessSettingsFormProps) {
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const defaults: FormValues = {
    name: settings.name,
    slug: settings.slug,
    logoUrl: settings.logoUrl ?? '',
    brandColor: settings.brandColor ?? '',
    displayFont: settings.displayFont as FormValues['displayFont'],
    phone: settings.phone ?? '',
    email: settings.email ?? '',
    website: settings.website ?? '',
    about: settings.about ?? '',
    locale: settings.locale,
    timezone: settings.timezone,
    currency: settings.currency,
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
    resolver: zodResolver(businessFormSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: defaults,
  });

  const brandColor = watch('brandColor');
  const brandIsHex = HEX_RE.test(brandColor ?? '');

  function toPayload(values: FormValues): UpdateBusinessSettingsInput {
    const emptyToNull = (value: string) =>
      value.trim() === '' ? null : value.trim();
    return {
      name: values.name.trim(),
      slug: values.slug.trim(),
      logoUrl: emptyToNull(values.logoUrl),
      brandColor:
        values.brandColor.trim() === '' ? null : values.brandColor.trim(),
      displayFont: values.displayFont,
      phone: emptyToNull(values.phone),
      email: emptyToNull(values.email),
      website: emptyToNull(values.website),
      about: emptyToNull(values.about),
      locale: values.locale.trim(),
      timezone: values.timezone,
      currency: values.currency,
    };
  }

  function onSubmit(values: FormValues) {
    setFormError(null);
    setSuccess(null);
    startTransition(async () => {
      const payload = toPayload(values);
      const result = await updateBusinessSettingsAction(payload);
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
        reset(values);
        const labels = result.data.changedFields
          .map((field) => FIELD_LABELS[field] ?? field)
          .join(', ');
        setSuccess(
          labels ? `Saved. Updated: ${labels}.` : 'Business settings saved.',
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
        id="biz-name"
        label="Business name"
        required
        error={errors.name?.message}
      >
        <Input
          id="biz-name"
          type="text"
          autoComplete="organization"
          {...register('name')}
        />
      </Field>
      <Field
        id="biz-slug"
        label="Booking link slug"
        required
        helper="You can change this until your first booking, then it locks so client links keep working."
        error={errors.slug?.message}
      >
        <Input
          id="biz-slug"
          type="text"
          autoComplete="off"
          {...register('slug')}
        />
      </Field>
      <Field
        id="biz-logo"
        label="Logo URL (optional)"
        error={errors.logoUrl?.message}
      >
        <Input
          id="biz-logo"
          type="text"
          autoComplete="off"
          placeholder="https://…"
          {...register('logoUrl')}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-3">
          <div className="flex-1">
            <Field
              id="biz-brand"
              label="Brand colour"
              error={errors.brandColor?.message}
            >
              <Input
                id="biz-brand"
                type="text"
                autoComplete="off"
                placeholder="#1a73e8"
                {...register('brandColor')}
              />
            </Field>
          </div>
          <input
            type="color"
            aria-label="Brand colour picker"
            value={brandIsHex ? brandColor : '#000000'}
            onChange={(event) =>
              setValue('brandColor', event.target.value, { shouldDirty: true })
            }
            className="h-9 w-14 shrink-0 cursor-pointer rounded-sm border border-border-default bg-bg-input p-1"
          />
          <span
            aria-hidden="true"
            className="bw-brand-swatch h-9 w-14 shrink-0 rounded-sm border border-border-default"
            style={
              {
                '--bw-brand': brandIsHex ? brandColor : 'transparent',
              } as CSSProperties
            }
          />
        </div>
        <p className="text-xs text-text-secondary">
          White text sits on this colour on your booking page, so pale colours
          are refused with the measured contrast.
        </p>
      </div>

      <Field
        id="biz-font"
        label="Display font"
        error={errors.displayFont?.message}
      >
        <Select id="biz-font" {...register('displayFont')}>
          <option value="system">System</option>
          <option value="editorial">Editorial</option>
          <option value="geometric">Geometric</option>
        </Select>
      </Field>
      <Field
        id="biz-timezone"
        label="Time zone"
        required
        helper="You can't change this after your first appointment."
        error={errors.timezone?.message}
      >
        <Select id="biz-timezone" {...register('timezone')}>
          {timeZones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="biz-currency"
        label="Currency"
        required
        helper="You can't change this after your first payment."
        error={errors.currency?.message}
      >
        <Select id="biz-currency" {...register('currency')}>
          {currencies.map((currency) => (
            <option key={currency.code} value={currency.code}>
              {currency.code} — {currency.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="biz-locale"
        label="Locale"
        required
        error={errors.locale?.message}
      >
        <Input id="biz-locale" type="text" {...register('locale')} />
      </Field>
      <Field
        id="biz-phone"
        label="Phone (optional)"
        error={errors.phone?.message}
      >
        <Input
          id="biz-phone"
          type="tel"
          autoComplete="tel"
          {...register('phone')}
        />
      </Field>
      <Field
        id="biz-email"
        label="Email (optional)"
        error={errors.email?.message}
      >
        <Input
          id="biz-email"
          type="email"
          autoComplete="email"
          {...register('email')}
        />
      </Field>
      <Field
        id="biz-website"
        label="Website (optional)"
        error={errors.website?.message}
      >
        <Input
          id="biz-website"
          type="text"
          autoComplete="url"
          {...register('website')}
        />
      </Field>
      <Field
        id="biz-about"
        label="About (optional)"
        error={errors.about?.message}
      >
        <Textarea id="biz-about" rows={4} {...register('about')} />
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
            onClick={() => reset()}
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
