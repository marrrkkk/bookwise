'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/lib/actions/result';
import type { CurrencyOption } from '@/lib/domain/tenancy/referenceData';
import {
  createTenantInput,
  slugify,
  type CreateTenantInput,
} from '@/lib/domain/tenancy/schema';
import { applyActionError } from '@/app/form-utils';

// Create-workspace form (shown to a signed-in user with no tenant):
// business name, optional slug (derived from the name when blank —
// the server re-derives with the same slugify), timezone + currency
// selects fed by the server page's reference-data props, locale.
// Native <select> until the Phase 2 Select component lands. The
// client schema widens slug to allow '' (blank = derive); the server
// parses the stricter domain schema where slug is optional.
export interface CreateWorkspaceFormProps {
  timeZones: string[];
  currencies: CurrencyOption[];
  createTenantAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ tenantId: string; slug: string }>>;
}

const createWorkspaceFormSchema = createTenantInput.extend({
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

type CreateWorkspaceFormValues = z.infer<typeof createWorkspaceFormSchema>;

const selectClassName =
  'h-11 w-full rounded-sm border border-border-default bg-bg-input px-3 text-lg text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus';

export function CreateWorkspaceForm({
  timeZones,
  currencies,
  createTenantAction,
}: CreateWorkspaceFormProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<CreateWorkspaceFormValues>({
    resolver: zodResolver(createWorkspaceFormSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: {
      name: '',
      slug: '',
      timezone: timeZones.includes('UTC') ? 'UTC' : (timeZones[0] ?? ''),
      currency: currencies[0]?.code ?? '',
      locale: 'en-US',
    },
  });

  const nameValue = watch('name');
  const slugValue = watch('slug');
  const previewSlug = slugValue?.trim()
    ? slugValue.trim()
    : slugify(nameValue ?? '');

  function onSubmit(values: CreateWorkspaceFormValues) {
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
          setError(field as FieldPath<CreateWorkspaceFormValues>, {
            message: fieldMessage,
          }),
        ['name', 'slug', 'timezone', 'currency', 'locale'],
      );
      if (message) {
        setFormError(message);
        return;
      }
      if (result.ok) {
        router.refresh();
      }
    });
  }

  return (
    <div>
      {formError ? (
        <Alert variant="danger" className="mt-4">
          {formError}
        </Alert>
      ) : null}

      <form
        className="mt-6 flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit(onSubmit)}
      >
        <Field
          id="name"
          label="Business name"
          required
          error={errors.name?.message}
        >
          <Input
            id="name"
            type="text"
            autoComplete="organization"
            placeholder="Acme Barbers"
            className="text-lg"
            {...register('name')}
          />
        </Field>
        <Field
          id="slug"
          label="Booking link slug (optional)"
          helper={`Your booking page will be at /b/${previewSlug}`}
          error={errors.slug?.message}
        >
          <Input
            id="slug"
            type="text"
            autoComplete="off"
            placeholder={slugify(nameValue ?? '')}
            className="text-lg"
            {...register('slug')}
          />
        </Field>
        <Field
          id="timezone"
          label="Time zone"
          required
          error={errors.timezone?.message}
        >
          <select
            id="timezone"
            className={selectClassName}
            {...register('timezone')}
          >
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </Field>
        <Field
          id="currency"
          label="Currency"
          required
          error={errors.currency?.message}
        >
          <select
            id="currency"
            className={selectClassName}
            {...register('currency')}
          >
            {currencies.map((currency) => (
              <option key={currency.code} value={currency.code}>
                {currency.code} — {currency.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          id="locale"
          label="Locale"
          required
          helper="Language and region, for example en-US."
          error={errors.locale?.message}
        >
          <Input
            id="locale"
            type="text"
            className="text-lg"
            {...register('locale')}
          />
        </Field>

        <Button type="submit" size="touch" className="w-full" loading={pending}>
          Create workspace
        </Button>
      </form>
    </div>
  );
}
