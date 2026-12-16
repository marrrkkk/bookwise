import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { Temporal } from 'temporal-polyfill';
import {
  getPublicAvailabilityHandler,
  loadPublicBookingData,
} from '@/lib/actions/booking-handlers';
import { withPrivileged } from '@/lib/db/privileged';
import { emitFunnelEvent } from '@/lib/domain/reporting/funnel';
import type { AvailableDay } from '@/lib/domain/scheduling/availability';
import { StepsClient } from './steps-client';

// Public booking page (S01–S04): one server render carries the
// services, the staff choices and the first 14 days of slots
// (workflow §2.2) — the client hydrates over the SSR panels with no
// fetch before the first slot is visible (book-24/26).
export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const data = await loadPublicBookingData({}, slug);
  if (!data) {
    notFound();
  }

  // Funnel (Phase 10): page_viewed on the server render. The client's
  // session key does not exist yet at SSR, so this render carries its
  // own `page:<uuid>` key — funnel counts are per-kind, so the split
  // key costs nothing. Swallowed: analytics never breaks the page
  // (the events table lands in 0043).
  await withPrivileged(async ({ db }) =>
    emitFunnelEvent(
      { tenantId: data.tenant.id, db },
      { kind: 'page_viewed', sessionKey: `page:${randomUUID()}` },
    ).catch(() => undefined),
  ).catch(() => undefined);

  const location = data.locations[0] ?? null;
  const firstService = data.services[0] ?? null;

  const paramValue = (key: string): string | null => {
    const value = query[key];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const serviceParam = paramValue('service');
  const staffParam = paramValue('staff');
  const stepParam = paramValue('step');

  const slugify = (value: string): string =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const service =
    data.services.find(
      (candidate) =>
        serviceParam !== null &&
        (candidate.id === serviceParam || candidate.slug === serviceParam),
    ) ?? firstService;

  const deliverers = service ? (data.staffByService[service.id] ?? []) : [];
  const staffByParam = staffParam
    ? deliverers.find(
        (member) =>
          member.staffProfileId === staffParam ||
          slugify(member.displayName) === slugify(staffParam),
      )
    : undefined;
  const initialStaffId: string =
    staffByParam?.staffProfileId ??
    (deliverers.length === 1
      ? (deliverers[0] as (typeof deliverers)[number]).staffProfileId
      : data.tenant.allowAnyStaff && deliverers.length >= 2
        ? 'any'
        : (deliverers[0]?.staffProfileId ?? 'any'));

  const today = location
    ? Temporal.Now.zonedDateTimeISO(location.timezone).toPlainDate()
    : Temporal.Now.plainDateISO('UTC');
  const dateFrom = today.toString();
  const dateTo = today.add({ days: 13 }).toString();

  let initialDays: AvailableDay[] = [];
  if (service && location) {
    const availability = await getPublicAvailabilityHandler(
      {},
      {
        slug,
        serviceId: service.id,
        locationId: location.id,
        staffId: initialStaffId,
        dateFrom,
        dateTo,
      },
    );
    if (availability.ok) {
      initialDays = availability.data.days;
    }
  }

  const requestedStep = stepParam ? Number(stepParam) : null;
  return (
    <StepsClient
      slug={slug}
      data={data}
      initialDays={initialDays}
      today={dateFrom}
      initialServiceId={service?.id ?? null}
      initialStaffId={initialStaffId}
      initialDate={
        initialDays.find((day) => day.candidates.length > 0)?.date ?? dateFrom
      }
      hasServiceParam={
        serviceParam !== null &&
        data.services.some(
          (candidate) =>
            candidate.id === serviceParam || candidate.slug === serviceParam,
        )
      }
      requestedStep={
        requestedStep !== null && requestedStep >= 1 && requestedStep <= 4
          ? requestedStep
          : null
      }
    />
  );
}
