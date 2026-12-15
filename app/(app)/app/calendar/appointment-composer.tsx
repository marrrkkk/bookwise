'use client';

import { Temporal } from 'temporal-polyfill';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  createAppointmentAction,
  createClassSessionAction,
  createSeriesAction,
  createWalkInAction,
  getMemberAvailabilityAction,
  searchClientsAction,
} from '@/lib/actions/appointments';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';
import {
  addPlainDays,
  instantFromWall,
  plainDateOf,
  timeLabel,
  wallClockValue,
} from '@/components/calendar/format';

// Appointment composer (04 §3 field order: client, service, staff,
// date & time, note — then [Book it]). A right-side panel, never a
// page. Deadline shapes per the C2 handlers (lib/actions/
// appointments.ts wrappers): strict payloads, idempotencyKey
// required on create, client-lite contact rule (Ruling 10).
// Class services branch to createClassSession (Ruling 4); weekly
// repeat branches to createSeries (Ruling 2); the walk-in toggle
// branches to createWalkIn (Ruling 10). Availability hints come
// from getMemberAvailabilityAction only — no client slot maths
// beyond wall-clock conversion in the location zone.

export interface ComposerServiceOption {
  id: string;
  name: string;
  kind: string;
  durationMinutes: number;
  priceMinor: number;
  categoryId: string | null;
}

export interface ComposerStaffOption {
  id: string;
  name: string;
}

export interface ComposerLocationOption {
  id: string;
  name: string;
  timezone: string;
}

export interface ComposerCategoryOption {
  id: string;
  name: string;
}

export interface ComposerBookedInfo {
  clientLabel: string;
  startAt: string | null;
  appointmentId: string | null;
}

export interface AppointmentComposerProps {
  services: readonly ComposerServiceOption[];
  categories: readonly ComposerCategoryOption[];
  staff: readonly ComposerStaffOption[];
  locations: readonly ComposerLocationOption[];
  currency: string;
  timeZone: string;
  initial?: {
    clientId?: string;
    clientLabel?: string;
    serviceId?: string;
    staffId?: string;
    locationId?: string;
    startAt?: string;
  };
  initialWalkIn?: boolean;
  canOverride?: boolean;
  onClose: () => void;
  onBooked: (info: ComposerBookedInfo) => void;
}

interface ClientHit {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  isBlocked: boolean;
}

export function AppointmentComposer({
  services,
  categories,
  staff,
  locations,
  currency,
  timeZone,
  initial,
  initialWalkIn = false,
  canOverride = false,
  onClose,
  onBooked,
}: AppointmentComposerProps) {
  const [walkIn, setWalkIn] = useState(initialWalkIn);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ClientHit[]>([]);
  const [selectedClient, setSelectedClient] =
    useState<{ id: string; label: string } | null>(
      initial?.clientId
        ? {
            id: initial.clientId,
            label: initial.clientLabel ?? 'Client',
          }
        : null,
    );
  const [newClientMode, setNewClientMode] = useState(false);
  const [firstName, setFirstName] = useState(initial?.clientLabel ?? '');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');

  const [serviceId, setServiceId] = useState(initial?.serviceId ?? '');
  const [staffId, setStaffId] = useState(initial?.staffId ?? 'any');
  const [locationId, setLocationId] = useState(
    initial?.locationId ?? locations[0]?.id ?? '',
  );
  const selectedLocation =
    locations.find((l) => l.id === locationId) ?? locations[0];
  const zone = selectedLocation?.timezone ?? timeZone;

  const [startAt, setStartAt] = useState<string>(
    initial?.startAt ??
      // Fallback instant built from the zone wall clock at mount.
      (() => {
        const nowISO = Temporal.Now.instant().toString();
        return instantFromWall(
          plainDateOf(nowISO, zone),
          wallClockValue(nowISO, zone),
          zone,
        );
      })(),
  );
  const [repeatWeeks, setRepeatWeeks] = useState(1);
  const [capacity, setCapacity] = useState(8);
  const [sessionEndAt, setSessionEndAt] = useState<string>(startAt);
  const [clientNote, setClientNote] = useState('');
  const [internalNote, setInternalNote] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [seriesConflicts, setSeriesConflicts] = useState<
    Array<{ date: string; reason: string }>
  >([]);
  const [showOverride, setShowOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [pending, setPending] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  const selectedService = services.find((s) => s.id === serviceId);
  const isClass = selectedService?.kind === 'class' && !walkIn;
  const needsContact =
    newClientMode && !phone.trim() && !email.trim() && !selectedClient;

  // Debounced client search (04 §3: top 5 by name/email/phone).
  useEffect(() => {
    if (selectedClient || newClientMode) return;
    const q = query.trim();
    if (q.length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const result = await searchClientsAction({ query: q });
        if (cancelled) return;
        if (result.ok) {
          setHits(result.data.clients as ClientHit[]);
        } else {
          setHits([]);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, selectedClient, newClientMode]);

  const groupedServices = useMemo(() => {
    const groups = categories
      .map((category) => ({
        key: category.id,
        heading: category.name,
        items: services.filter((s) => s.categoryId === category.id),
      }))
      .filter((g) => g.items.length > 0);
    const known = new Set(categories.map((c) => c.id));
    const other = services.filter(
      (s) => !s.categoryId || !known.has(s.categoryId),
    );
    if (other.length > 0) {
      groups.push({ key: 'other', heading: 'Other services', items: other });
    }
    return groups;
  }, [services, categories]);

  const dateValue = plainDateOf(startAt, zone);
  const timeValue = wallClockValue(startAt, zone);
  const endDateValue = plainDateOf(sessionEndAt, zone);
  const endTimeValue = wallClockValue(sessionEndAt, zone);

  function clientPayload():
    | { clientId: string }
    | {
        client: {
          firstName: string;
          lastName: string | null;
          email?: string | null;
          phone?: string | null;
        };
      }
    | null {
    if (selectedClient) return { clientId: selectedClient.id };
    if (!newClientMode && !firstName.trim()) return null;
    if (!firstName.trim()) return null;
    return {
      client: {
        firstName: firstName.trim(),
        lastName: lastName.trim() ? lastName.trim() : null,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      },
    };
  }

  function clientLabel(): string {
    if (selectedClient) return selectedClient.label;
    return firstName.trim();
  }

  async function findNextFree() {
    setError(null);
    if (!serviceId || !locationId) {
      setError('Choose a service and location first.');
      return;
    }
    const result = await getMemberAvailabilityAction({
      serviceId,
      locationId,
      staffId,
      dateFrom: dateValue,
      dateTo: addPlainDays(dateValue, 6),
    });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const first = result.data.days[0]?.candidates[0];
    if (!first) {
      setError('No free times in the next 7 days.');
      return;
    }
    setStartAt(first.startAt);
    setSessionEndAt(first.endAt);
    if (first.staffProfileId && staffId === 'any') {
      setStaffId(first.staffProfileId);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setAlternatives([]);
    setSeriesConflicts([]);
    if (pending) return;

    if (isClass) {
      if (!serviceId || !locationId) {
        setError('Choose a service and location.');
        return;
      }
      if (staffId === 'any') {
        setError('Choose who runs this class.');
        return;
      }
      setPending(true);
      const result = await createClassSessionAction({
        serviceId,
        staffProfileId: staffId,
        locationId,
        startAt,
        endAt: sessionEndAt,
        capacity,
      });
      setPending(false);
      if (!result.ok) {
        setError(result.message);
        if (result.alternatives) {
          setAlternatives(result.alternatives.map((a) => a.startAt));
        }
        return;
      }
      onBooked({
        clientLabel: selectedService?.name ?? 'Class',
        startAt,
        appointmentId: null,
      });
      return;
    }

    const client = clientPayload();
    if (!client) {
      setError('Choose a client or add a new one.');
      return;
    }
    if (needsContact) {
      setError('Add a phone or email so we can reach them.');
      return;
    }
    if (!serviceId || !locationId) {
      setError('Choose a service and location.');
      return;
    }

    const notes = {
      clientNote: clientNote.trim() ? clientNote : null,
      internalNote: internalNote.trim() ? internalNote : null,
    };

    setPending(true);
    try {
      let result:
        | Awaited<ReturnType<typeof createAppointmentAction>>
        | Awaited<ReturnType<typeof createWalkInAction>>
        | Awaited<ReturnType<typeof createSeriesAction>>;
      if (walkIn) {
        result = await createWalkInAction({
          ...client,
          serviceId,
          locationId,
          staffId,
          ...notes,
        });
      } else if (repeatWeeks > 1) {
        result = await createSeriesAction({
          ...client,
          serviceId,
          locationId,
          staffId,
          firstStartAt: startAt,
          everyWeeks: 1,
          count: repeatWeeks,
          ...notes,
          bookAvailableOnly: false,
        });
      } else {
        result = await createAppointmentAction({
          ...client,
          serviceId,
          locationId,
          staffId,
          startAt,
          ...notes,
          ...(showOverride && overrideReason.trim()
            ? { isOverride: true, overrideReason: overrideReason.trim() }
            : {}),
          idempotencyKey: idempotencyKey.current,
        });
      }

      if (!result.ok) {
        setError(result.message);
        if (result.alternatives) {
          setAlternatives(result.alternatives.map((a) => a.startAt));
        }
        const details = result.details as
          | { conflicts?: Array<{ date: string; reason: string }> }
          | undefined;
        if (details?.conflicts) setSeriesConflicts(details.conflicts);
        if (canOverride && result.code === 'slot_taken') {
          setShowOverride(true);
        }
        return;
      }

      const data = result.data as {
        appointmentId?: string;
        startAt?: string;
      };
      onBooked({
        clientLabel: clientLabel(),
        startAt: data.startAt ?? startAt,
        appointmentId: data.appointmentId ?? null,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={walkIn ? 'Walk-in' : 'New appointment'}
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border-subtle bg-bg-surface-raised shadow-lg"
      style={{ width: 'min(480px, 100vw)' }}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
        <h2 className="flex-1 truncate text-base font-semibold text-text-primary">
          {walkIn ? 'Walk-in' : 'New appointment'}
        </h2>
        {!walkIn ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setWalkIn(true)}
          >
            Walk-in
          </Button>
        ) : null}
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close composer"
          onClick={onClose}
        >
          <X aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
      </div>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
      >
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {alternatives.length > 0 ? (
          <div className="flex flex-col gap-1">
            <p className="text-sm text-text-secondary">
              Closest free times:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {alternatives.map((alt) => (
                <Button
                  key={alt}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setStartAt(alt)}
                >
                  {timeLabel(alt, zone)}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {seriesConflicts.length > 0 ? (
          <Alert variant="warning">
            Some dates in this series are taken:{' '}
            {seriesConflicts.map((c) => c.date).join(', ')}
          </Alert>
        ) : null}

        {!isClass ? (
          <div className="flex flex-col gap-2">
            <Field id="composer-client" label="Client">
              {selectedClient ? (
                <div className="flex items-center gap-2">
                  <span className="flex-1 truncate text-base text-text-primary">
                    {selectedClient.label}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedClient(null);
                      setHits([]);
                    }}
                  >
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    ref={firstFieldRef}
                    type="search"
                    autoComplete="off"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by name, email or phone"
                  />
                  {hits.length > 0 ? (
                    <ul className="overflow-hidden rounded-md border border-border-subtle">
                      {hits.map((hit) => (
                        <li key={hit.id}>
                          <button
                            type="button"
                            className="flex w-full flex-col px-3 py-2 text-left hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                            onClick={() => {
                              setSelectedClient({
                                id: hit.id,
                                label: `${hit.firstName}${hit.lastName ? ` ${hit.lastName}` : ''}`,
                              });
                              setHits([]);
                            }}
                          >
                            <span className="text-base text-text-primary">
                              {hit.firstName}
                              {hit.lastName ? ` ${hit.lastName}` : ''}
                            </span>
                            <span className="text-sm text-text-secondary">
                              {[hit.email, hit.phone]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {newClientMode ? (
                    <div className="flex flex-col gap-3 pt-1">
                      <Field id="composer-first-name" label="First name">
                        <Input
                          type="text"
                          autoComplete="given-name"
                          value={firstName}
                          onChange={(e) => setFirstName(e.target.value)}
                        />
                      </Field>
                      <Field
                        id="composer-last-name"
                        label="Last name"
                        optional
                      >
                        <Input
                          type="text"
                          autoComplete="family-name"
                          value={lastName}
                          onChange={(e) => setLastName(e.target.value)}
                        />
                      </Field>
                      <Field
                        id="composer-client-phone"
                        label="Phone"
                        helper={
                          needsContact
                            ? 'Add a phone or email so we can reach them'
                            : undefined
                        }
                      >
                        <Input
                          type="tel"
                          autoComplete="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                        />
                      </Field>
                      <Field
                        id="composer-client-email"
                        label="Email"
                        optional
                      >
                        <Input
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </Field>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="self-start"
                      onClick={() => {
                        setNewClientMode(true);
                        setFirstName(query.trim());
                      }}
                    >
                      New client
                    </Button>
                  )}
                </>
              )}
            </Field>
          </div>
        ) : null}

        <Field id="composer-service" label="Service">
          <Select
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
          >
            <option value="">Choose a service</option>
            {groupedServices.map((group) => (
              <optgroup key={group.key} label={group.heading}>
                {group.items.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} ·{' '}
                    {formatDuration(service.durationMinutes)} ·{' '}
                    {formatMoney(service.priceMinor, currency)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>

        <Field id="composer-staff" label="Staff">
          <Select
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
          >
            <option value="any">Any available</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        </Field>

        {locations.length > 1 ? (
          <Field id="composer-location" label="Location">
            <Select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        {!walkIn ? (
          <>
            <div className="flex items-end gap-2">
              <Field id="composer-date" label="Date" className="flex-1">
                <Input
                  type="date"
                  value={dateValue}
                  onChange={(e) =>
                    setStartAt(
                      instantFromWall(e.target.value, timeValue, zone),
                    )
                  }
                />
              </Field>
              <Field id="composer-time" label="Time" className="flex-1">
                <Input
                  type="time"
                  value={timeValue}
                  onChange={(e) =>
                    setStartAt(
                      instantFromWall(dateValue, e.target.value, zone),
                    )
                  }
                />
              </Field>
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-text-secondary">
                {selectedService
                  ? formatDuration(selectedService.durationMinutes)
                  : 'Choose a service'}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void findNextFree()}
              >
                Next free time
              </Button>
            </div>
          </>
        ) : null}

        {isClass ? (
          <div className="flex flex-col gap-3">
            <Field id="composer-capacity" label="Capacity">
              <Input
                type="number"
                min={1}
                max={200}
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
              />
            </Field>
            <div className="flex items-end gap-2">
              <Field id="composer-end-date" label="Ends" className="flex-1">
                <Input
                  type="date"
                  value={endDateValue}
                  onChange={(e) =>
                    setSessionEndAt(
                      instantFromWall(e.target.value, endTimeValue, zone),
                    )
                  }
                />
              </Field>
              <Field id="composer-end-time" label="End time" className="flex-1">
                <Input
                  type="time"
                  value={endTimeValue}
                  onChange={(e) =>
                    setSessionEndAt(
                      instantFromWall(endDateValue, e.target.value, zone),
                    )
                  }
                />
              </Field>
            </div>
          </div>
        ) : null}

        {!walkIn && !isClass ? (
          <Field
            id="composer-repeat"
            label="Repeat weekly for N weeks"
            helper="1 means this appointment only."
          >
            <Input
              type="number"
              min={1}
              max={52}
              value={repeatWeeks}
              onChange={(e) => setRepeatWeeks(Number(e.target.value))}
            />
          </Field>
        ) : null}

        {!isClass ? (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus">
              Add a note
            </summary>
            <div className="flex flex-col gap-3 pt-3">
              <Field id="composer-client-note" label="Note" optional>
                <Textarea
                  value={clientNote}
                  onChange={(e) => setClientNote(e.target.value)}
                />
              </Field>
              <Field id="composer-internal-note" label="Internal note" optional>
                <Textarea
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                />
              </Field>
            </div>
          </details>
        ) : null}

        {showOverride ? (
          <div className="flex flex-col gap-2">
            <Field
              id="composer-override-reason"
              label="Reason for booking outside working hours"
            >
              <Input
                type="text"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            </Field>
            <p className="text-xs text-text-secondary">
              Managers can book outside working hours with a reason. The
              appointment is marked as an override.
            </p>
          </div>
        ) : null}

        <div className="flex items-center gap-2 pt-1">
          <Button
            type="submit"
            loading={pending}
            data-testid="composer-submit"
          >
            Book it
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}
