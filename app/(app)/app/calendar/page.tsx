import { Temporal } from 'temporal-polyfill';
import {
  loadAvailabilityEditorData,
  loadBusinessSettingsPageData,
  loadCalendarData,
  loadLocationsPageData,
  loadServicesPageData,
} from '@/lib/actions/handlers';
import { EmptyState } from '@/components/ui/empty-state';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import {
  addPlainDays,
  instantAtMinutes,
  plainDateOf,
  weekStartOf,
} from '@/components/calendar/format';
import type { CalendarView } from '@/components/calendar/types';
import { requireTenantContext } from '../guard';
import { CalendarClient } from './calendar-client';

// Calendar page (S07): server shell resolves the viewer, roster,
// locations, catalogue and currency, computes the loader window
// in the SELECTED location's zone (Temporal; visible range ±1 day,
// always covering anchor+2 so the closing review can count
// tomorrow), and hands everything to the client island. Default
// view when ?view is absent is resolved client-side (mobile day /
// desktop week) — see calendar-client.tsx.

const CALENDAR_VIEWS: CalendarView[] = ['day', 'week', 'month', 'agenda'];

function validPlainDate(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value).toString();
  } catch {
    return null;
  }
}

function windowFor(
  view: CalendarView,
  anchor: string,
): { fromPlain: string; toPlain: string } {
  if (view === 'week') {
    const start = weekStartOf(anchor);
    return {
      fromPlain: addPlainDays(start, -1),
      toPlain: addPlainDays(start, 8),
    };
  }
  if (view === 'month') {
    const first = Temporal.PlainDate.from(anchor).with({ day: 1 });
    const start = weekStartOf(first.toString());
    return {
      fromPlain: addPlainDays(start, -1),
      toPlain: addPlainDays(start, 44),
    };
  }
  if (view === 'agenda') {
    return {
      fromPlain: addPlainDays(anchor, -1),
      toPlain: addPlainDays(anchor, 8),
    };
  }
  return {
    fromPlain: addPlainDays(anchor, -1),
    toPlain: addPlainDays(anchor, 3),
  };
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  if (!canAccess(role, 'calendar')) {
    return (
      <EmptyState
        title="You don't have access to the calendar"
        message="Ask an owner if you need a change."
      />
    );
  }

  const query = await searchParams;
  const viewRaw = typeof query.view === 'string' ? query.view : null;
  const view: CalendarView =
    viewRaw && (CALENDAR_VIEWS as string[]).includes(viewRaw)
      ? (viewRaw as CalendarView)
      : 'week';

  const [base, locationsData, servicesData, settingsData] = await Promise.all([
    loadAvailabilityEditorData({}),
    loadLocationsPageData(),
    loadServicesPageData(),
    loadBusinessSettingsPageData(),
  ]);

  const locations = locationsData.locations.map((location) => ({
    id: location.id,
    name: location.name,
    timezone: location.timezone,
  }));
  const locationParam =
    typeof query.location === 'string' &&
    locations.some((l) => l.id === query.location)
      ? query.location
      : (locations[0]?.id ?? '');
  const timeZone =
    locations.find((l) => l.id === locationParam)?.timezone ??
    Temporal.Now.timeZoneId();

  const todayPlain = plainDateOf(Temporal.Now.instant().toString(), timeZone);
  const anchor =
    validPlainDate(typeof query.date === 'string' ? query.date : undefined) ??
    todayPlain;

  const roster = base.staff.map((member) => ({
    id: member.id,
    name: member.name,
  }));
  const staffParam =
    typeof query.staff === 'string' && query.staff !== ''
      ? query.staff.split(',').filter((id) => roster.some((s) => s.id === id))
      : [];

  const { fromPlain, toPlain } = windowFor(view, anchor);
  const data = await loadCalendarData(
    {},
    {
      fromISO: instantAtMinutes(fromPlain, 0, timeZone),
      toISO: instantAtMinutes(toPlain, 0, timeZone),
      staffIds: staffParam.length > 0 ? staffParam : undefined,
      locationId: locationParam || undefined,
    },
  );

  const services = servicesData.services.map((service) => ({
    id: service.id,
    name: service.name,
    kind: service.kind,
    durationMinutes: service.durationMinutes,
    priceMinor: service.priceMinor,
    categoryId: service.categoryId,
  }));
  const categories = servicesData.categories.map((category) => ({
    id: category.id,
    name: category.name,
  }));

  return (
    <div className="flex flex-col" style={{ height: 'calc(100dvh - 8.5rem)' }}>
      <CalendarClient
        data={{
          appointments: data.appointments.map((a) => ({
            ...a,
            columnId: a.staffProfileId,
          })),
          holds: data.holds.map((h) => ({
            ...h,
            columnId: h.staffProfileId,
          })),
          blocks: data.blocks.map((b) => ({
            ...b,
            columnId: b.staffProfileId,
          })),
          classSessions: data.classSessions,
          attention: data.attention,
          serverNowISO: data.serverNowISO,
          syncConflicts: data.syncConflicts,
          syncPausedStaffIds: data.syncPausedStaffIds,
        }}
        staff={roster}
        locations={locations}
        services={services}
        categories={categories}
        currency={settingsData.settings?.currency ?? 'USD'}
        timeZone={timeZone}
        viewParam={viewRaw}
        dateParam={anchor}
        staffParam={staffParam}
        locationParam={locationParam}
        canWrite={
          can(role, 'appointment:write:all') ||
          can(role, 'appointment:write:own')
        }
        canMoveAll={can(role, 'appointment:move:all')}
      />
    </div>
  );
}
