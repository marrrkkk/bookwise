'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ActionResult } from '@/lib/actions/result';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney, toMajorString } from '@/lib/format/money';
import { applyActionError } from '@/app/form-utils';
import type { ServiceEditorData } from '../catalog-types';
import {
  BasicsPanel,
  DepositPanel,
  DurationPanel,
  FormsPanel,
  PricingPanel,
  RulesPanel,
} from './service-editor-panels';
import {
  AddonsPanel,
  ResourcesPanel,
  StaffPanel,
} from './service-editor-links';
import {
  addonsPayload,
  defaultsFromData,
  resourcesPayload,
  serviceEditorSchema,
  servicePayload,
  staffPayload,
  SERVICE_RENDERED_FIELDS,
  type ServiceEditorValues,
} from './service-editor-schema';

// Service editor (inventory /app/services/[id], 720px settings
// form): ONE <form> spanning all tabs (Radix forceMount keeps
// hidden panels mounted) with ONE sticky save bar. Save flow:
// basics via create/updateServiceAction, then staff/resources/
// addons links via their set* actions. Duration/price changes on
// an existing service go through the consequence preview first
// (§2.6 pattern): before→after lines + affected count from
// previewServiceChangeAction; with bookings affected (>0, not
// reachable before appointments exist) Save anyway stays disabled
// until each booking is decided Keep/Move.

export interface ServiceEditorProps {
  data: ServiceEditorData;
  readOnly: boolean;
  createServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
  updateServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
  setServiceStaffAction: (raw: unknown) => Promise<ActionResult<unknown>>;
  setServiceResourcesAction: (raw: unknown) => Promise<ActionResult<unknown>>;
  setServiceAddonsAction: (raw: unknown) => Promise<ActionResult<unknown>>;
  previewServiceChangeAction: (
    raw: unknown,
  ) => Promise<
    ActionResult<{ affectedCount?: number; affectedBookings?: unknown[] }>
  >;
  archiveServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
  /** Phase 7 F4: Forms tab attach, called on save only when changed. */
  attachIntakeFormAction?: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
}

export function ServiceEditor(props: ServiceEditorProps) {
  const { data, readOnly } = props;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>('basics');
  const [serviceId, setServiceId] = useState<string | null>(
    data.service?.id ?? null,
  );
  const [preview, setPreview] = useState<{
    lines: string[];
    affectedCount: number;
    values: ServiceEditorValues;
  } | null>(null);
  const [archiving, setArchiving] = useState(false);
  // Forms tab (F4): local select state beside RHF; attached on save
  // only when it differs from the loaded service's intake form.
  const initialIntakeFormId = data.service?.intakeFormId ?? null;
  const [intakeFormId, setIntakeFormId] = useState<string>(
    initialIntakeFormId ?? '',
  );
  const intakeChanged = (intakeFormId || null) !== initialIntakeFormId;
  const cancelRef = useRef<HTMLButtonElement>(null);

  const defaults = defaultsFromData(data);
  const form = useForm<ServiceEditorValues>({
    resolver: zodResolver(serviceEditorSchema),
    mode: 'onBlur',
    reValidateMode: 'onChange',
    defaultValues: defaults,
  });
  const {
    handleSubmit,
    reset,
    setError,
    formState: { isDirty },
  } = form;

  const isNew = serviceId === null;
  const panelsProps = {
    form,
    readOnly,
    categories: data.categories,
    currency: data.currency,
    staff: data.staff,
    resources: data.resources,
    locations: data.locations,
    addons: data.addons,
    serviceDurationMinutes: data.service?.durationMinutes ?? 30,
    servicePriceMajor: data.service
      ? toMajorString(data.service.priceMinorUnits, data.currency)
      : 'the service price',
    forms: data.forms ?? [],
    intakeFormId,
    onIntakeFormChange: setIntakeFormId,
  };

  function linkFailure(result: ActionResult<unknown>): string | null {
    return result.ok ? null : result.message;
  }

  function saveLinks(
    id: string,
    values: ServiceEditorValues,
  ): Promise<string | null> {
    return (async () => {
      const staff = staffPayload(values);
      if (staff.length > 0 || !isNew) {
        const staffResult = await props.setServiceStaffAction({
          serviceId: id,
          staff,
        });
        const failure = linkFailure(staffResult);
        if (failure) return failure;
      }
      const resources = resourcesPayload(values);
      if (resources.length > 0 || !isNew) {
        const resourcesResult = await props.setServiceResourcesAction({
          serviceId: id,
          resources,
        });
        const failure = linkFailure(resourcesResult);
        if (failure) return failure;
      }
      const addons = addonsPayload(values);
      if (addons.length > 0 || !isNew) {
        const addonsResult = await props.setServiceAddonsAction({
          serviceId: id,
          addonIds: addons,
        });
        const failure = linkFailure(addonsResult);
        if (failure) return failure;
      }
      return null;
    })();
  }

  async function doSave(values: ServiceEditorValues) {
    setFormError(null);
    setSuccess(null);
    const payload = servicePayload(values);
    let id = serviceId;
    let createdNew = false;
    if (id === null) {
      const created = await props.createServiceAction(payload);
      const message = applyActionError(
        created,
        (field, fieldMessage) =>
          setError(field as FieldPath<ServiceEditorValues>, {
            message: fieldMessage,
          }),
        SERVICE_RENDERED_FIELDS,
      );
      if (!created.ok) {
        setFormError(message ?? created.message);
        return;
      }
      id = created.data.serviceId;
      createdNew = true;
      setServiceId(id);
    } else {
      const updated = await props.updateServiceAction({
        serviceId: id,
        ...payload,
      });
      const message = applyActionError(
        updated,
        (field, fieldMessage) =>
          setError(field as FieldPath<ServiceEditorValues>, {
            message: fieldMessage,
          }),
        SERVICE_RENDERED_FIELDS,
      );
      if (!updated.ok) {
        setFormError(message ?? updated.message);
        return;
      }
    }
    const linkError = await saveLinks(id, values);
    if (linkError) {
      setFormError(linkError);
      router.refresh();
      return;
    }
    // Forms tab (F4): attach/detach only when the select changed.
    if (props.attachIntakeFormAction && intakeChanged) {
      const attached = await props.attachIntakeFormAction({
        serviceId: id,
        formId: intakeFormId === '' ? null : intakeFormId,
      });
      if (!attached.ok) {
        setFormError(attached.message);
        router.refresh();
        return;
      }
    }
    reset(values);
    setSuccess(
      `${values.name.trim()} saved. Duration ${formatDuration(values.durationMinutes)} · ${values.priceMajor.trim()} ${data.currency}.`,
    );
    if (createdNew) {
      // Canonical editor URL for the new row (staying on the 'new'
      // sentinel + refresh would reload a null-service editor).
      router.replace(`/app/services/${id}`);
    } else {
      router.refresh();
    }
  }

  function onSubmit(values: ServiceEditorValues) {
    const service = data.service;
    if (!service || serviceId === null) {
      startTransition(() => void doSave(values));
      return;
    }
    const initialMajor = toMajorString(service.priceMinorUnits, data.currency);
    const priceChanged = values.priceMajor.trim() !== initialMajor;
    const durationChanged = values.durationMinutes !== service.durationMinutes;
    if (!priceChanged && !durationChanged) {
      startTransition(() => void doSave(values));
      return;
    }
    const lines: string[] = [];
    if (durationChanged) {
      lines.push(
        `Duration: ${formatDuration(service.durationMinutes)} → ${formatDuration(values.durationMinutes)}`,
      );
    }
    if (priceChanged) {
      lines.push(
        `Price: ${formatMoney(service.priceMinorUnits, data.currency)} → ${values.priceMajor.trim()} ${data.currency}`,
      );
    }
    startTransition(async () => {
      const result = await props.previewServiceChangeAction({
        serviceId: service.id,
        durationMinutes: values.durationMinutes,
        priceMajor: values.priceMajor.trim(),
      });
      const affectedCount = result.ok
        ? (result.data.affectedCount ??
          result.data.affectedBookings?.length ??
          0)
        : 0;
      setPreview({ lines, affectedCount, values });
    });
  }

  function confirmPreviewSave() {
    if (!preview) {
      return;
    }
    const values = preview.values;
    setPreview(null);
    startTransition(() => void doSave(values));
  }

  function archive() {
    if (!serviceId) {
      return;
    }
    setFormError(null);
    startTransition(async () => {
      const result = await props.archiveServiceAction({
        serviceId,
      });
      if (!result.ok) {
        setFormError(result.message);
        setArchiving(false);
        return;
      }
      router.push('/app/services');
      router.refresh();
    });
  }

  return (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={handleSubmit(onSubmit)}
    >
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList variant="underline" aria-label="Service editor sections">
          <TabsTrigger value="basics">Basics</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
          <TabsTrigger value="duration">Duration &amp; buffers</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="staff">Staff</TabsTrigger>
          <TabsTrigger value="resources">Resources</TabsTrigger>
          <TabsTrigger value="addons">Add-ons</TabsTrigger>
          <TabsTrigger value="forms">Forms</TabsTrigger>
          <TabsTrigger value="deposit">Deposit</TabsTrigger>
        </TabsList>

        <TabsContent value="basics" forceMount>
          <BasicsPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="pricing" forceMount>
          <PricingPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="duration" forceMount>
          <DurationPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="rules" forceMount>
          <RulesPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="staff" forceMount>
          <StaffPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="resources" forceMount>
          <ResourcesPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="addons" forceMount>
          <AddonsPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="forms" forceMount>
          <FormsPanel {...panelsProps} />
        </TabsContent>
        <TabsContent value="deposit" forceMount>
          <DepositPanel {...panelsProps} />
        </TabsContent>
      </Tabs>

      {!readOnly && (isDirty || intakeChanged) ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-md border border-border-default bg-bg-surface px-4 py-3 shadow-md">
          <p className="flex-1 text-sm font-medium text-text-primary">
            Unsaved changes
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              reset();
              setIntakeFormId(initialIntakeFormId ?? '');
            }}
          >
            Discard
          </Button>
          <Button type="submit" loading={pending}>
            {isNew ? 'Create service' : 'Save service'}
          </Button>
        </div>
      ) : null}

      {!readOnly && !isNew ? (
        <div className="flex flex-col gap-2 border-t border-border-subtle pt-4">
          <p className="text-sm font-medium text-text-primary">
            Archive this service
          </p>
          <p className="text-sm text-text-secondary">
            It disappears from your booking page. Bookings already made keep
            their details, and you can restore it from the services list.
          </p>
          <div>
            <Button
              type="button"
              variant="danger-ghost"
              disabled={pending}
              onClick={() => setArchiving(true)}
            >
              Archive service
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog
        open={preview !== null}
        onOpenChange={(next) => {
          if (!next) setPreview(null);
        }}
      >
        <DialogContent
          size="md"
          hideClose
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader
            title="Save these changes?"
            description={
              preview
                ? preview.affectedCount === 0
                  ? 'No existing bookings are affected.'
                  : `${preview.affectedCount} existing booking${
                      preview.affectedCount === 1 ? ' is' : 's are'
                    } affected.`
                : undefined
            }
          />
          {preview ? (
            <ul className="flex flex-col gap-1 text-sm text-text-primary">
              {preview.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {preview && preview.affectedCount > 0 ? (
            <Alert variant="warning">
              Each affected booking needs a decision — keep it as it is, or move
              it — before these changes can be saved.
            </Alert>
          ) : null}
          <DialogFooter>
            <Button
              ref={cancelRef}
              type="button"
              variant="secondary"
              onClick={() => setPreview(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={(preview?.affectedCount ?? 0) > 0}
              loading={pending}
              onClick={confirmPreviewSave}
            >
              Save anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={archiving}
        onOpenChange={(next) => {
          if (!next) setArchiving(false);
        }}
        title="Archive this service?"
        description={`${data.service?.name ?? 'This service'} will disappear from your booking page. Bookings already made keep their details. You can restore it from the services list.`}
        confirmLabel="Archive service"
        cancelLabel="Keep service"
        variant="danger"
        confirmLoading={pending}
        onConfirm={archive}
      />
    </form>
  );
}
