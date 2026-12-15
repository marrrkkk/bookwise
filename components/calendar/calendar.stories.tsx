import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import type { ReactNode } from 'react';
import { AgendaList } from './AgendaList';
import { CalendarGrid } from './CalendarGrid';
import { MonthGrid } from './MonthGrid';
import type { CalendarAppointment, CalendarHold } from './types';

// Calendar stories (Phase 6 C3): density variants (5 heights on one
// client), agenda, month +N more, conflict preview, hold block,
// empty day. All instants are fixed ISO strings in UTC — no Date
// math, so the stories are deterministic in any viewer zone.

const meta = {
  title: 'Calendar/Grid',
  component: CalendarGrid,
} satisfies Meta<typeof CalendarGrid>;

export default meta;
type Story = StoryObj<typeof CalendarGrid>;

const STAFF = [
  { id: 'staff-marco', label: 'Marco R.' },
  { id: 'staff-lena', label: 'Lena S.' },
];
const NOW = '2026-12-15T11:12:00Z';

function appt(
  overrides: Partial<CalendarAppointment>,
): CalendarAppointment {
  return {
    id: 'appt-1',
    staffProfileId: 'staff-marco',
    clientId: 'client-nadia',
    serviceId: 'service-haircut',
    locationId: 'location-1',
    classSessionId: null,
    seriesId: null,
    serviceName: 'Haircut',
    clientFirstName: 'Nadia',
    startAt: '2026-12-15T09:00:00Z',
    endAt: '2026-12-15T09:45:00Z',
    timezone: 'UTC',
    status: 'confirmed',
    isOverride: false,
    priceMinor: 4500,
    hasInternalNote: false,
    columnId: 'staff-marco',
    ...overrides,
  };
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-160 flex-col bg-bg-canvas p-4">{children}</div>
  );
}

const noop = () => {};
const noopProps = {
  onBlockOpen: noop,
  onEmptySlot: noop,
  onDragPreview: noop,
  onDragDrop: noop,
  onResizePreview: noop,
  onResizeDrop: noop,
};

export const DensityVariants: Story = {
  render: () => (
    <Panel>
      <CalendarGrid
        {...noopProps}
        columns={STAFF}
        date="2026-12-15"
        timeZone="UTC"
        hourHeight={56}
        nowISO={NOW}
        currency="USD"
        ariaLabel="Calendar for Tuesday 15 December 2026, now 11:12 am"
        appointments={[
          appt({
            id: 'density-15',
            startAt: '2026-12-15T09:00:00Z',
            endAt: '2026-12-15T09:15:00Z',
          }),
          appt({
            id: 'density-30',
            startAt: '2026-12-15T09:30:00Z',
            endAt: '2026-12-15T10:00:00Z',
          }),
          appt({
            id: 'density-45',
            startAt: '2026-12-15T10:15:00Z',
            endAt: '2026-12-15T11:00:00Z',
          }),
          appt({
            id: 'density-90',
            startAt: '2026-12-15T11:15:00Z',
            endAt: '2026-12-15T12:45:00Z',
            hasInternalNote: true,
          }),
          appt({
            id: 'density-180',
            startAt: '2026-12-15T13:00:00Z',
            endAt: '2026-12-15T16:00:00Z',
            status: 'in_progress',
            hasInternalNote: true,
          }),
          appt({
            id: 'override',
            startAt: '2026-12-15T17:00:00Z',
            endAt: '2026-12-15T17:45:00Z',
            isOverride: true,
            staffProfileId: 'staff-lena',
            columnId: 'staff-lena',
            clientFirstName: 'Tom',
          }),
        ]}
        holds={[]}
        blocks={[]}
      />
    </Panel>
  ),
};

export const Agenda: Story = {
  render: () => (
    <Panel>
      <AgendaList
        timeZone="UTC"
        currency="USD"
        staffLabels={{ 'staff-marco': 'Marco R.', 'staff-lena': 'Lena S.' }}
        onBlockOpen={noop}
        appointments={[
          appt({ id: 'agenda-1' }),
          appt({
            id: 'agenda-2',
            clientFirstName: 'Tom',
            serviceName: 'Beard trim',
            startAt: '2026-12-15T10:15:00Z',
            endAt: '2026-12-15T10:45:00Z',
            staffProfileId: 'staff-lena',
            columnId: 'staff-lena',
          }),
          appt({
            id: 'agenda-3',
            clientFirstName: 'Ivy',
            startAt: '2026-12-16T09:00:00Z',
            endAt: '2026-12-16T09:30:00Z',
          }),
        ]}
      />
    </Panel>
  ),
};

export const MonthMore: Story = {
  render: () => (
    <Panel>
      <MonthGrid
        anchorDate="2026-12-15"
        timeZone="UTC"
        todayPlainDate="2026-12-15"
        onDayOpen={noop}
        onBlockOpen={noop}
        appointments={[
          appt({ id: 'month-1' }),
          ...[0, 1, 2, 3, 4].map((i) =>
            appt({
              id: `month-extra-${i}`,
              clientFirstName: `Client ${i + 1}`,
              startAt: `2026-12-16T${String(9 + i).padStart(2, '0')}:00:00Z`,
              endAt: `2026-12-16T${String(9 + i).padStart(2, '0')}:30:00Z`,
            }),
          ),
        ]}
      />
    </Panel>
  ),
};

export const ConflictPreview: Story = {
  render: () => (
    <Panel>
      <CalendarGrid
        {...noopProps}
        columns={STAFF}
        date="2026-12-15"
        timeZone="UTC"
        hourHeight={56}
        nowISO={NOW}
        currency="USD"
        ariaLabel="Calendar for Tuesday 15 December 2026, now 11:12 am"
        conflictPreview={{
          appointmentId: 'conflict-move',
          label: 'Overlaps 3:15 pm',
        }}
        dragPreview={{
          appointmentId: 'conflict-move',
          columnId: 'staff-marco',
          startAt: '2026-12-15T15:00:00Z',
          endAt: '2026-12-15T15:45:00Z',
          label: '3:00 pm',
        }}
        appointments={[
          appt({
            id: 'conflict-move',
            startAt: '2026-12-15T13:00:00Z',
            endAt: '2026-12-15T13:45:00Z',
          }),
        ]}
        holds={[]}
        blocks={[]}
      />
    </Panel>
  ),
};

export const HoldBlock: Story = {
  render: () => {
    const hold: CalendarHold = {
      id: 'hold-1',
      staffProfileId: 'staff-marco',
      serviceId: 'service-haircut',
      startAt: '2026-12-15T12:00:00Z',
      endAt: '2026-12-15T12:45:00Z',
      expiresAt: '2026-12-15T11:21:41Z',
      columnId: 'staff-marco',
    };
    return (
      <Panel>
        <CalendarGrid
          {...noopProps}
          columns={STAFF}
          date="2026-12-15"
          timeZone="UTC"
          hourHeight={56}
          nowISO={NOW}
          currency="USD"
          ariaLabel="Calendar for Tuesday 15 December 2026, now 11:12 am"
          appointments={[]}
          holds={[hold]}
          blocks={[]}
        />
      </Panel>
    );
  },
};

export const EmptyDay: Story = {
  render: () => (
    <Panel>
      <CalendarGrid
        {...noopProps}
        columns={STAFF}
        date="2026-12-15"
        timeZone="UTC"
        hourHeight={56}
        nowISO={NOW}
        currency="USD"
        ariaLabel="Calendar for Tuesday 15 December 2026, no appointments, now 11:12 am"
        appointments={[]}
        holds={[]}
        blocks={[]}
      />
      <p className="px-4 py-2 text-sm text-text-secondary">
        No appointments today
      </p>
    </Panel>
  ),
};
