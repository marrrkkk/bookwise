'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Temporal } from 'temporal-polyfill';
import {
  createHoldAction,
  getBookingPaymentStatusAction,
  getPublicAvailabilityAction,
  submitBookingAction,
  trackFunnelAction,
} from '@/lib/actions/booking';
import type { ClientFunnelKind } from '@/lib/domain/reporting/funnel';
import type { PublicBookingData } from '@/lib/actions/booking-handlers';
import type {
  Stripe as StripeJsInstance,
  StripeElements,
  StripePaymentElement,
} from '@stripe/stripe-js';
import { mulBps } from '@/lib/domain/money/round';
import { Avatar, type AvatarColor } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';

// Steps 1–4 client (S01–S04): state mirrors into the URL
// (?step=&service=&staff=&date=&slot=) so refresh/back/deep links
// behave; all four panels server-render (inactive ones hidden) so
// the initial HTML carries services, staff and first-date slots
// without a client fetch (workflow §2.2, book-24/26).

interface SlotCandidate {
  staffProfileId: string | null;
  staffCount: number;
  startAt: string;
  endAt: string;
  classSessionId?: string | null;
  placesLeft?: number | null;
}

interface DayLike {
  date: string;
  candidates: SlotCandidate[];
  firstStartAt: string | null;
  lastStartAt: string | null;
}

interface FlowState {
  step: number;
  serviceId: string | null;
  staffId: string;
  date: string;
  slotStartAt: string | null;
  classSessionId: string | null;
}

interface Banner {
  message: string;
  alternatives: string[];
  // provider_unavailable: resubmitting the same payload reuses the
  // server-side payment session (new PaymentIntent attempt).
  retry?: boolean;
}

// Phase 9 step-4 payment reveal state (shape mirrors the server
// submit outcomes; set only after the server returns a secret).
interface PendingPayment {
  kind: 'charge_now' | 'save_card';
  clientSecret: string;
  sessionId?: string;
  appointmentId?: string;
  amountMinor?: number;
}

const PAYMENT_POLL_ATTEMPTS = 10;
const PAYMENT_POLL_DELAY_MS = 1500;
const PROVIDER_UNAVAILABLE_COPY =
  "We couldn't reach the payment provider. Nothing was charged.";

const WEEKDAY_SHORT = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;
const WEEKDAY_LONG = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const WEEK_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const STEP_LABELS = [
  'Choose a service',
  'Choose who',
  'Choose a time',
  'Your details',
] as const;
// Dialling prefixes for the phone country picker (reference data,
// keyed by the location's country code).
const DIAL_BY_COUNTRY: Record<string, string> = {
  US: '+1',
  CA: '+1',
  GB: '+44',
  PH: '+63',
  AU: '+61',
  NZ: '+64',
  IN: '+91',
  SG: '+65',
  DE: '+49',
  FR: '+33',
  ES: '+34',
  IT: '+39',
  AE: '+971',
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatWallTime(wall: string, pref: '12h' | '24h'): string {
  const [hourText = '0', minuteText = '00'] = wall.split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (pref === '24h') {
    return `${pad2(hour)}:${pad2(minute)}`;
  }
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad2(minute)} ${suffix}`;
}

function zoned(instantISO: string, timeZone: string) {
  return Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
}

function formatTime(
  instantISO: string,
  timeZone: string,
  pref: '12h' | '24h',
): string {
  const parts = zoned(instantISO, timeZone);
  return formatWallTime(`${parts.hour}:${parts.minute}`, pref);
}

function formatDateShort(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_SHORT[date.dayOfWeek - 1]} ${date.day} ${MONTH_SHORT[date.month - 1]}`;
}

function formatDateLong(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_LONG[date.dayOfWeek - 1]} ${date.day} ${MONTH_LONG[date.month - 1]}`;
}

function relativeWord(dateText: string, todayText: string): string {
  const diff = Temporal.PlainDate.from(dateText).since(
    Temporal.PlainDate.from(todayText),
    { largestUnit: 'days' },
  ).days;
  if (diff <= 0) {
    return 'Today';
  }
  if (diff === 1) {
    return 'Tomorrow';
  }
  if (diff < 7) {
    return WEEKDAY_LONG[
      Temporal.PlainDate.from(dateText).dayOfWeek - 1
    ] as string;
  }
  return 'Next week';
}

function gmtLabel(timeZone: string): string {
  const offset = Temporal.Now.instant().toZonedDateTimeISO(timeZone).offset;
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (!match) {
    return 'GMT';
  }
  const [, sign, hours, minutes] = match as unknown as [
    string,
    string,
    string,
    string,
  ];
  const hourValue = Number(hours);
  return minutes === '00'
    ? `GMT${sign}${hourValue}`
    : `GMT${sign}${hourValue}:${minutes}`;
}

function openNowLabel(
  hours: Record<string, string[][]>,
  timeZone: string,
  pref: '12h' | '24h',
): string {
  const now = Temporal.Now.zonedDateTimeISO(timeZone);
  const todayKey = WEEK_KEYS[now.dayOfWeek - 1] as string;
  const nowWall = `${pad2(now.hour)}:${pad2(now.minute)}`;
  const todayRanges = hours[todayKey] ?? [];
  if (todayRanges.some(([start, end]) => start <= nowWall && nowWall < end)) {
    return 'Open now';
  }
  const laterToday = todayRanges.find(([start]) => start > nowWall);
  if (laterToday) {
    return `Closed · opens ${WEEKDAY_SHORT[now.dayOfWeek - 1]} ${formatWallTime(laterToday[0] as string, pref)}`;
  }
  for (let add = 1; add <= 7; add += 1) {
    const date = now.toPlainDate().add({ days: add });
    const ranges = hours[WEEK_KEYS[date.dayOfWeek - 1] as string] ?? [];
    const first = ranges[0];
    if (first) {
      return `Closed · opens ${WEEKDAY_SHORT[date.dayOfWeek - 1]} ${formatWallTime(first[0] as string, pref)}`;
    }
  }
  return 'Closed';
}

function groupLabel(hour: number): 'Morning' | 'Afternoon' | 'Evening' {
  if (hour < 12) {
    return 'Morning';
  }
  if (hour < 17) {
    return 'Afternoon';
  }
  return 'Evening';
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function avatarColor(color: string | null): AvatarColor | undefined {
  return color && /^data-[1-8]$/.test(color)
    ? (color as AvatarColor)
    : undefined;
}

export interface StepsClientProps {
  slug: string;
  data: PublicBookingData;
  initialDays: DayLike[];
  today: string;
  initialServiceId: string | null;
  initialStaffId: string;
  initialDate: string;
  hasServiceParam: boolean;
  requestedStep: number | null;
}

export function StepsClient({
  slug,
  data,
  initialDays,
  today,
  initialServiceId,
  initialStaffId,
  initialDate,
  hasServiceParam,
  requestedStep,
}: StepsClientProps) {
  const router = useRouter();
  const location = data.locations[0] ?? null;
  const timeZone = location?.timezone ?? data.tenant.timezone;
  const phone = location?.phone ?? data.tenant.phone;

  const initialDelivererCount = initialServiceId
    ? (data.staffByService[initialServiceId] ?? []).length
    : 0;
  const computeInitialStep = (): number => {
    if (requestedStep !== null && initialServiceId) {
      if (requestedStep === 2 && initialDelivererCount <= 1) {
        return 3;
      }
      return requestedStep;
    }
    if (hasServiceParam) {
      return initialDelivererCount <= 1 ? 3 : 2;
    }
    return 1;
  };

  const [flow, setFlow] = useState<FlowState>(() => ({
    step: computeInitialStep(),
    serviceId: initialServiceId,
    staffId: initialStaffId,
    date: initialDate,
    slotStartAt: null,
    classSessionId: null,
  }));
  const [days, setDays] = useState<DayLike[]>(initialDays);
  const [daysFor, setDaysFor] = useState(
    `${initialServiceId ?? ''}|${initialStaffId}|`,
  );
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const [timeFormat, setTimeFormat] = useState<'12h' | '24h'>('12h');
  const [viewerZone, setViewerZone] = useState(timeZone);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneNational, setPhoneNational] = useState('');
  const [dial, setDial] = useState(
    () => DIAL_BY_COUNTRY[location?.countryCode ?? ''] ?? '+1',
  );
  const [note, setNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [payment, setPayment] = useState<PendingPayment | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  const flowRef = useRef(flow);
  flowRef.current = flow;
  const paymentRef = useRef<PendingPayment | null>(null);
  paymentRef.current = payment;
  // Stripe.js is lazy by contract (Phase 9 Ruling 10): the promise is
  // created only when a payment UI actually mounts.
  const stripePromiseRef = useRef<Promise<StripeJsInstance | null> | null>(
    null,
  );
  const elementsRef = useRef<StripeElements | null>(null);
  const paymentElementRef = useRef<StripePaymentElement | null>(null);
  const paymentContainerRef = useRef<HTMLDivElement | null>(null);
  const daysKeyRef = useRef(daysFor);
  const holdKeyRef = useRef<string | null>(null);
  const idempotencyRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const dateChosenRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstStepRender = useRef(true);

  const service =
    data.services.find((candidate) => candidate.id === flow.serviceId) ?? null;
  const deliverers = service ? (data.staffByService[service.id] ?? []) : [];
  const showAny = data.tenant.allowAnyStaff && deliverers.length >= 2;
  const isClass = service?.kind === 'class';

  // --- URL mirror -----------------------------------------------------
  function writeUrl(next: FlowState, push: boolean): void {
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    params.set('step', String(next.step));
    const found = data.services.find(
      (candidate) => candidate.id === next.serviceId,
    );
    if (found) {
      params.set('service', found.slug);
    }
    if (next.staffId) {
      params.set('staff', next.staffId);
    }
    params.set('date', next.date);
    if (next.slotStartAt) {
      params.set('slot', next.slotStartAt);
    } else {
      params.delete('slot');
    }
    const url = `${window.location.pathname}?${params.toString()}`;
    if (push) {
      window.history.pushState({}, '', url);
    } else {
      window.history.replaceState({}, '', url);
    }
  }

  function update(patch: Partial<FlowState>, push = false): void {
    const next = { ...flowRef.current, ...patch };
    setFlow(next);
    writeUrl(next, push);
  }

  // Funnel beacon (Phase 10): fire-and-forget step transitions; the
  // server voids failures silently (see trackFunnelHandler).
  function trackFunnel(
    kind: ClientFunnelKind,
    serviceIdOverride?: string | null,
  ): void {
    void trackFunnelAction({
      slug,
      kind,
      serviceId: serviceIdOverride ?? flowRef.current.serviceId ?? undefined,
      sessionKey: sessionKey ?? 'anon',
    }).catch(() => undefined);
  }

  function stateFromUrl(): FlowState | null {
    const params = new URLSearchParams(window.location.search);
    const serviceParam = params.get('service');
    const foundService =
      data.services.find(
        (candidate) =>
          candidate.id === serviceParam || candidate.slug === serviceParam,
      ) ?? service;
    if (!foundService) {
      return null;
    }
    const members = data.staffByService[foundService.id] ?? [];
    const staffParam = params.get('staff');
    const foundStaff = staffParam
      ? members.find(
          (member) =>
            member.staffProfileId === staffParam ||
            slugify(member.displayName) === slugify(staffParam),
        )
      : undefined;
    const staffId =
      foundStaff?.staffProfileId ??
      (staffParam === 'any'
        ? 'any'
        : members.length === 1
          ? (members[0] as (typeof members)[number]).staffProfileId
          : flowRef.current.staffId);
    const stepValue = Number(params.get('step') ?? '1');
    const step =
      stepValue >= 2 && stepValue <= 4 ? stepValue : flowRef.current.step;
    return {
      step: step === 2 && members.length <= 1 ? 3 : step,
      serviceId: foundService.id,
      staffId,
      date: params.get('date') ?? flowRef.current.date,
      slotStartAt: params.get('slot') ?? flowRef.current.slotStartAt,
      classSessionId: flowRef.current.classSessionId,
    };
  }

  // --- Mount effects ----------------------------------------------------
  useEffect(() => {
    try {
      let key = window.sessionStorage.getItem('bw-booking-session');
      if (!key) {
        key = crypto.randomUUID();
        window.sessionStorage.setItem('bw-booking-session', key);
      }
      setSessionKey(key);
    } catch {
      setSessionKey(crypto.randomUUID());
    }
    const cookie = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('bw-time-format='));
    if (cookie?.endsWith('24h')) {
      setTimeFormat('24h');
    }
    setViewerZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    // Refresh/back restore: a stepped URL (slot/date/step present)
    // rehydrates the flow; a bare deep link just normalises.
    const params = new URLSearchParams(window.location.search);
    const urlState = stateFromUrl();
    if (
      urlState &&
      (params.has('slot') || params.has('date') || params.has('step'))
    ) {
      setFlow(urlState);
    } else {
      writeUrl(flowRef.current, false);
    }
    const onPop = () => {
      const next = stateFromUrl();
      if (next) {
        setFlow(next);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // Mount once: URL normalisation + popstate subscription.
  }, []);

  useEffect(() => {
    if (firstStepRender.current) {
      firstStepRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [flow.step]);

  useEffect(() => {
    if (flow.step === 4 && !flow.slotStartAt) {
      update({ step: 3 });
    }
    // Guard only: bounce a slotless step 4 back to step 3.
  }, [flow.step, flow.slotStartAt]);

  // --- Availability fetching -------------------------------------------
  async function fetchDays(
    forServiceId: string,
    forStaffId: string,
  ): Promise<DayLike[] | null> {
    if (!location) {
      return null;
    }
    const result = await getPublicAvailabilityAction({
      slug,
      serviceId: forServiceId,
      locationId: location.id,
      staffId: forStaffId,
      dateFrom: today,
      dateTo: Temporal.PlainDate.from(today).add({ days: 13 }).toString(),
      sessionKey: sessionKey ?? undefined,
    });
    if (!result.ok) {
      return null;
    }
    const fetched = result.data.days as DayLike[];
    setDays(fetched);
    setDaysFor(`${forServiceId}|${forStaffId}|${sessionKey ?? ''}`);
    return fetched;
  }

  const daysKey = `${flow.serviceId ?? ''}|${flow.staffId}|${sessionKey ?? ''}`;
  useEffect(() => {
    if (flow.step !== 3 || !flow.serviceId || !location) {
      return;
    }
    if (daysKeyRef.current === daysKey) {
      return;
    }
    daysKeyRef.current = daysKey;
    let cancelled = false;
    void (async () => {
      const fetched = await fetchDays(flow.serviceId as string, flow.staffId);
      if (cancelled || !fetched) {
        return;
      }
      const current = flowRef.current;
      const currentHas = fetched.some(
        (day) => day.date === current.date && day.candidates.length > 0,
      );
      // Auto-pick only until the user chooses a date: closed days are
      // dropped from fetched days, so an explicit closed-date pick
      // (empty state + next-available) must not be reset away.
      if (!currentHas && !dateChosenRef.current) {
        const first = fetched.find((day) => day.candidates.length > 0);
        update({ date: first?.date ?? today });
      }
    })();
    return () => {
      cancelled = true;
    };
    // daysKeyRef is the fetch guard; deps re-run the check per combo.
  }, [flow.step, flow.serviceId, flow.staffId, sessionKey, location]);

  // Silent 15s refresh on step 3 (workflow §5.2/§5.3).
  useEffect(() => {
    if (flow.step !== 3 || !flow.serviceId || !location) {
      return;
    }
    const timer = window.setInterval(() => {
      void (async () => {
        const current = flowRef.current;
        if (!current.serviceId) {
          return;
        }
        const fetched = await fetchDays(current.serviceId, current.staffId);
        if (!fetched || !current.slotStartAt) {
          return;
        }
        const stillThere = fetched.some((day) =>
          day.candidates.some(
            (candidate) => candidate.startAt === current.slotStartAt,
          ),
        );
        if (stillThere) {
          return;
        }
        const lostLabel = formatTime(current.slotStartAt, timeZone, timeFormat);
        const alternatives = closestStarts(fetched, current.slotStartAt);
        setBanner({
          message: `${lostLabel} was just taken. The closest times are ${alternatives.map((alt) => formatTime(alt, timeZone, timeFormat)).join(', ')}.`,
          alternatives,
        });
        update({ slotStartAt: null, classSessionId: null });
      })();
    }, 15_000);
    return () => window.clearInterval(timer);
    // Interval reads flow via ref; re-created per step-3 entry.
  }, [flow.step === 3, flow.serviceId]);

  // Hold on entering step 4 (never for class sessions, Ruling 11).
  useEffect(() => {
    if (
      flow.step !== 4 ||
      !flow.slotStartAt ||
      !flow.serviceId ||
      !location ||
      !sessionKey ||
      isClass
    ) {
      return;
    }
    const key = `${flow.serviceId}|${flow.staffId}|${flow.slotStartAt}`;
    if (holdKeyRef.current === key) {
      return;
    }
    holdKeyRef.current = key;
    let cancelled = false;
    void (async () => {
      const result = await createHoldAction({
        slug,
        serviceId: flow.serviceId,
        locationId: location.id,
        staffId: flow.staffId,
        startAt: flow.slotStartAt,
        sessionKey,
      });
      if (cancelled || result.ok) {
        return;
      }
      if (result.code === 'slot_taken') {
        const fetched = await fetchDays(
          flowRef.current.serviceId as string,
          flowRef.current.staffId,
        );
        const alternatives = fetched
          ? closestStarts(fetched, flow.slotStartAt as string)
          : [];
        if (cancelled) {
          return;
        }
        setBanner({
          message: 'That time was just taken.',
          alternatives,
        });
        update({ step: 3, slotStartAt: null, classSessionId: null });
        return;
      }
      setBanner({ message: result.message, alternatives: [] });
    })();
    return () => {
      cancelled = true;
    };
    // Hold fires once per slot combo (holdKeyRef guard above).
  }, [flow.step, flow.slotStartAt, flow.serviceId, flow.staffId, sessionKey]);

  function closestStarts(pool: DayLike[], targetISO: string): string[] {
    const target = Temporal.Instant.from(targetISO).epochNanoseconds;
    const seen = new Set<string>();
    return pool
      .flatMap((day) => day.candidates)
      .filter((candidate) => !candidate.classSessionId)
      .map((candidate) => candidate.startAt)
      .filter((startAt) => {
        if (seen.has(startAt)) {
          return false;
        }
        seen.add(startAt);
        return startAt !== targetISO;
      })
      .sort((a, b) => {
        const diffA = Temporal.Instant.from(a).epochNanoseconds - target;
        const diffB = Temporal.Instant.from(b).epochNanoseconds - target;
        const absA = diffA < 0n ? -diffA : diffA;
        const absB = diffB < 0n ? -diffB : diffB;
        return absA < absB ? -1 : absA > absB ? 1 : 0;
      })
      .slice(0, 3)
      .map((startAt) => Temporal.Instant.from(startAt).toString());
  }

  // --- Selection handlers ----------------------------------------------
  function selectService(serviceId: string): void {
    trackFunnel('service_selected', serviceId);
    dateChosenRef.current = false;
    const members = data.staffByService[serviceId] ?? [];
    const keepStaff = members.some(
      (member) => member.staffProfileId === flowRef.current.staffId,
    );
    const staffId = keepStaff
      ? flowRef.current.staffId
      : members.length === 1
        ? (members[0] as (typeof members)[number]).staffProfileId
        : data.tenant.allowAnyStaff && members.length >= 2
          ? 'any'
          : (members[0]?.staffProfileId ?? 'any');
    update(
      {
        serviceId,
        staffId,
        slotStartAt: null,
        classSessionId: null,
        date: today,
        step: members.length <= 1 ? 3 : 2,
      },
      true,
    );
  }

  function selectStaff(staffId: string): void {
    trackFunnel('staff_selected');
    dateChosenRef.current = false;
    update({ staffId, slotStartAt: null, classSessionId: null, step: 3 }, true);
  }

  function selectDate(date: string): void {
    trackFunnel('date_selected');
    dateChosenRef.current = true;
    const slotOnDate =
      flow.slotStartAt &&
      zoned(flow.slotStartAt, timeZone).toPlainDate().toString() === date;
    update({
      date,
      slotStartAt: slotOnDate ? flow.slotStartAt : null,
      classSessionId: slotOnDate ? flow.classSessionId : null,
    });
  }

  function selectSlot(candidate: SlotCandidate): void {
    update({
      slotStartAt: candidate.startAt,
      classSessionId: candidate.classSessionId ?? null,
    });
  }

  function pickAlternative(startAt: string): void {
    setBanner(null);
    update(
      {
        slotStartAt: startAt,
        classSessionId: null,
        date: zoned(startAt, timeZone).toPlainDate().toString(),
        step: 3,
      },
      true,
    );
  }

  function setTimePref(pref: '12h' | '24h'): void {
    setTimeFormat(pref);
    document.cookie = `bw-time-format=${pref}; path=/; max-age=31536000; SameSite=Lax`;
  }

  // --- Details validation + submit --------------------------------------
  function validateField(name: string, value: string): string | undefined {
    if (name === 'firstName') {
      return value.trim() === '' ? 'Enter your first name' : undefined;
    }
    if (name === 'email') {
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim())
        ? undefined
        : 'Enter an email we can reach you on';
    }
    if (name === 'phone') {
      const composed = composePhone();
      return /^\+?\d{6,20}$/.test(composed)
        ? undefined
        : 'Enter a mobile number we can text';
    }
    if (name === 'note') {
      return value.length > 2000
        ? 'Keep the note under 2000 characters'
        : undefined;
    }
    return undefined;
  }

  function composePhone(): string {
    const trimmed = phoneNational.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (trimmed.startsWith('+')) {
      return `+${digits}`;
    }
    return `${dial}${digits.replace(/^0+/, '')}`;
  }

  function blurValidate(name: string, value: string): void {
    const message = validateField(name, value);
    setErrors((current) => {
      const next = { ...current };
      if (message) {
        next[name] = message;
      } else {
        delete next[name];
      }
      return next;
    });
  }

  const FIELD_IDS: Record<string, string> = {
    firstName: 'bk-first-name',
    email: 'bk-email',
    phone: 'bk-phone',
    note: 'bk-note',
  };

  function focusFirstInvalid(fieldErrors: Record<string, string>): void {
    const order = ['firstName', 'email', 'phone', 'note'];
    const first = order.find((name) => fieldErrors[name]);
    if (first) {
      document.getElementById(FIELD_IDS[first] as string)?.focus();
    }
  }

  async function handleSubmit(event?: FormEvent): Promise<void> {
    event?.preventDefault();
    if (submittingRef.current) {
      return;
    }
    // Payment revealed: Enter in a field confirms the payment, it
    // does not resubmit the booking (the server would mint a fresh
    // PaymentIntent for the same session while this one is mounted).
    if (paymentRef.current) {
      void handleConfirmPayment();
      return;
    }
    const fieldErrors: Record<string, string> = {};
    const checks: Array<[string, string]> = [
      ['firstName', firstName],
      ['email', email],
      ['phone', phoneNational],
      ['note', note],
    ];
    for (const [name, value] of checks) {
      const message = validateField(name, value);
      if (message) {
        fieldErrors[name] = message;
      }
    }
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length > 0) {
      focusFirstInvalid(fieldErrors);
      return;
    }
    if (!service || !location || !flow.slotStartAt) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    idempotencyRef.current ??= crypto.randomUUID();
    const result = await submitBookingAction({
      slug,
      serviceId: service.id,
      locationId: location.id,
      staffId: flow.staffId,
      ...(flow.classSessionId ? { classSessionId: flow.classSessionId } : {}),
      startAt: flow.slotStartAt,
      firstName: firstName.trim(),
      email: email.trim(),
      phone: composePhone(),
      ...(note.trim() ? { note: note.trim() } : {}),
      idempotencyKey: idempotencyRef.current,
      sessionKey: sessionKey ?? undefined,
    });
    submittingRef.current = false;
    setSubmitting(false);

    if (result.ok) {
      const data = result.data;
      if (data.outcome === 'confirmed') {
        idempotencyRef.current = null;
        try {
          window.sessionStorage.setItem(
            `bw-manage:${data.appointmentId}`,
            data.manageToken,
          );
        } catch {
          // Confirmation still renders its no-token minimal state.
        }
        router.push(`/b/${slug}/confirmation/${data.appointmentId}`);
        return;
      }
      // Payment outcomes keep idempotencyRef: a decline/provider
      // retry resubmits the same key and the server reuses the
      // payment session (fresh PaymentIntent attempt).
      if (data.outcome === 'payment_required') {
        setPaymentError(null);
        if (!data.clientSecret) {
          // Already consumed server-side: poll to confirmed (+token).
          void pollPaymentStatus({ sessionId: data.sessionId });
          return;
        }
        revealPayment({
          kind: 'charge_now',
          clientSecret: data.clientSecret,
          sessionId: data.sessionId,
          amountMinor: data.amountMinor,
        });
        return;
      }
      // save_card_pending: the manage token arrives with the submit
      // result (issued in the booking transaction), like a confirmed
      // booking's — store it before the SetupIntent confirm below.
      try {
        window.sessionStorage.setItem(
          `bw-manage:${data.appointmentId}`,
          data.manageToken,
        );
      } catch {
        // Confirmation still renders its no-token minimal state.
      }
      setPaymentError(null);
      if (!data.clientSecret) {
        void pollPaymentStatus({ appointmentId: data.appointmentId });
        return;
      }
      revealPayment({
        kind: 'save_card',
        clientSecret: data.clientSecret,
        appointmentId: data.appointmentId,
      });
      return;
    }
    if (result.code === 'slot_taken') {
      // New attempt, new key; typed details stay untouched.
      idempotencyRef.current = null;
      setBanner({
        message: 'That time was just taken.',
        alternatives: (result.alternatives ?? []).map((alt) => alt.startAt),
      });
      return;
    }
    if (result.code === 'validation_failed' && result.fieldErrors) {
      const mapped: Record<string, string> = {};
      for (const [name, message] of Object.entries(result.fieldErrors)) {
        if (FIELD_IDS[name]) {
          mapped[name] = message;
        }
      }
      setErrors(mapped);
      focusFirstInvalid(mapped);
      return;
    }
    if (result.code === 'provider_unavailable') {
      // Nothing was charged and no appointment was written; Try again
      // resubmits the same payload (same idempotency key → the server
      // reuses the payment session with a fresh provider attempt).
      setBanner({ message: result.message, alternatives: [], retry: true });
      return;
    }
    // payment_required (failure form) / class_full /
    // guest_booking_disabled and the rest surface the handler's own
    // sentence verbatim.
    setBanner({ message: result.message, alternatives: [] });
  }

  // --- Step-4 payment reveal (Phase 9) ----------------------------------
  function revealPayment(next: PendingPayment): void {
    setPayment(next);
    setBanner(null);
    try {
      // Survives a redirect-based confirmation return: the mount
      // effect below resumes polling from this marker.
      window.sessionStorage.setItem(
        'bw-pending-payment',
        JSON.stringify({
          kind: next.kind,
          ...(next.sessionId ? { sessionId: next.sessionId } : {}),
          ...(next.appointmentId ? { appointmentId: next.appointmentId } : {}),
        }),
      );
    } catch {
      // Polling still works in-page; only the redirect resume is lost.
    }
  }

  async function pollPaymentStatus(target: {
    sessionId?: string;
    appointmentId?: string;
  }): Promise<boolean> {
    for (let attempt = 0; attempt < PAYMENT_POLL_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await new Promise<void>((resolve) =>
          window.setTimeout(resolve, PAYMENT_POLL_DELAY_MS),
        );
      }
      const result = await getBookingPaymentStatusAction({ slug, ...target });
      if (!result.ok) {
        continue;
      }
      if (result.data.status === 'confirmed') {
        const appointmentId = result.data.appointmentId ?? target.appointmentId;
        // charge_now browsers learn the manage token only here
        // (single-reveal from the consumed session).
        if (result.data.manageToken && appointmentId) {
          try {
            window.sessionStorage.setItem(
              `bw-manage:${appointmentId}`,
              result.data.manageToken,
            );
          } catch {
            // Confirmation still renders its no-token minimal state.
          }
        }
        try {
          window.sessionStorage.removeItem('bw-pending-payment');
        } catch {
          // Nothing to resume either way.
        }
        idempotencyRef.current = null;
        setPayment(null);
        if (appointmentId) {
          router.push(`/b/${slug}/confirmation/${appointmentId}`);
        }
        return true;
      }
      if (result.data.status === 'failed') {
        try {
          window.sessionStorage.removeItem('bw-pending-payment');
        } catch {
          // Nothing to resume either way.
        }
        setPayment(null);
        setBanner({
          message:
            'This booking could not be completed. Please try booking again.',
          alternatives: [],
        });
        return false;
      }
    }
    setBanner({
      message:
        "We're finishing your booking… we'll email your confirmation as soon as it's ready.",
      alternatives: [],
    });
    return false;
  }

  function paymentErrorCopy(error: {
    code?: string | null;
    decline_code?: string | null;
    message?: string | null;
  }): string {
    // stripe-js reports every card decline as code 'card_error' (the
    // specific decline_code never needs to reach the customer).
    if (error.code === 'card_error') {
      return 'Your card was declined. Try another card.';
    }
    return error.message ?? "We couldn't process that card. Try another card.";
  }

  async function handleConfirmPayment(): Promise<void> {
    const current = paymentRef.current;
    const stripePromise = stripePromiseRef.current;
    const elements = elementsRef.current;
    if (!current || !stripePromise || !elements || paying) {
      return;
    }
    setPaying(true);
    setPaymentError(null);
    try {
      const stripe = await stripePromise;
      if (!stripe) {
        setPaymentError(PROVIDER_UNAVAILABLE_COPY);
        return;
      }
      const result =
        current.kind === 'charge_now'
          ? await stripe.confirmPayment({
              elements,
              clientSecret: current.clientSecret,
              confirmParams: { return_url: window.location.href },
              redirect: 'if_required',
            })
          : await stripe.confirmSetup({
              elements,
              clientSecret: current.clientSecret,
              confirmParams: { return_url: window.location.href },
              redirect: 'if_required',
            });
      if (result.error) {
        // Declined: no appointment is lost here — charge_now has not
        // booked yet and save_card stays pending until its webhook.
        // The mounted element accepts another card on the same
        // intent; resubmitting also mints a fresh one server-side.
        setPaymentError(paymentErrorCopy(result.error));
        return;
      }
      await pollPaymentStatus(
        current.kind === 'charge_now'
          ? { sessionId: current.sessionId }
          : { appointmentId: current.appointmentId },
      );
    } finally {
      setPaying(false);
    }
  }

  // Mount the Elements payment element for the revealed clientSecret
  // (lazy stripe-js import — Ruling 10).
  useEffect(() => {
    if (!payment) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
      if (!publishableKey) {
        setBanner({ message: PROVIDER_UNAVAILABLE_COPY, alternatives: [] });
        setPayment(null);
        return;
      }
      stripePromiseRef.current ??= import('@stripe/stripe-js').then((mod) =>
        mod.loadStripe(publishableKey),
      );
      const stripe = await stripePromiseRef.current;
      if (cancelled || !stripe || !paymentContainerRef.current) {
        return;
      }
      const elements = stripe.elements({ clientSecret: payment.clientSecret });
      const element = elements.create('payment');
      element.mount(paymentContainerRef.current);
      elementsRef.current = elements;
      paymentElementRef.current = element;
    })();
    return () => {
      cancelled = true;
      paymentElementRef.current?.unmount();
      paymentElementRef.current = null;
      elementsRef.current = null;
    };
  }, [payment]);

  // Redirect-return resume: a confirm that redirected lands back here
  // with the pending marker in sessionStorage; poll to confirmation.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem('bw-pending-payment');
    } catch {
      raw = null;
    }
    if (!raw) {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as {
        sessionId?: string;
        appointmentId?: string;
      };
      if (parsed.sessionId || parsed.appointmentId) {
        void pollPaymentStatus(parsed);
      }
    } catch {
      // Stale marker: the normal flow runs.
    }
    // Mount once: the marker is written by revealPayment during the
    // session, and redirect returns remount the page.
  }, []);

  // --- Derived slot views -------------------------------------------------
  const stripDates = Array.from({ length: 14 }, (_, index) =>
    Temporal.PlainDate.from(today).add({ days: index }).toString(),
  );
  const dayByDate = new Map(days.map((day) => [day.date, day]));
  const selectedDay = dayByDate.get(flow.date);
  const selectedCandidates = (() => {
    const byStart = new Map<string, SlotCandidate>();
    for (const candidate of selectedDay?.candidates ?? []) {
      if (!byStart.has(candidate.startAt)) {
        byStart.set(candidate.startAt, candidate);
      }
    }
    return [...byStart.values()].sort((a, b) =>
      a.startAt < b.startAt ? -1 : 1,
    );
  })();
  const groups: Array<{
    label: 'Morning' | 'Afternoon' | 'Evening';
    slots: SlotCandidate[];
  }> = (['Morning', 'Afternoon', 'Evening'] as const).map((label) => ({
    label,
    slots: selectedCandidates.filter(
      (candidate) =>
        groupLabel(zoned(candidate.startAt, timeZone).hour) === label,
    ),
  }));
  const classSessions = days
    .flatMap((day) => day.candidates)
    .filter((candidate) => candidate.classSessionId)
    .sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
  const nextAvailableDate =
    stripDates.find(
      (date) =>
        date > flow.date && (dayByDate.get(date)?.candidates.length ?? 0) > 0,
    ) ??
    stripDates.find(
      (date) => (dayByDate.get(date)?.candidates.length ?? 0) > 0,
    );

  function nextWordFor(staffId: string): string | null {
    if (daysFor !== `${service?.id ?? ''}|${staffId}|${sessionKey ?? ''}`) {
      return null;
    }
    const first = days.find((day) => day.candidates.length > 0);
    return first ? relativeWord(first.date, today) : null;
  }

  // Step-4 policy notice copy (arch §3.3): mode preview from the
  // loader facts. The server re-decides the mode at submit (it also
  // peeks the client), so a requires_deposit client sees the deposit
  // line appear only after submit — the preview covers the
  // service/tenant modes a first-time customer hits.
  const previewDepositMinor = service
    ? service.depositMode === 'fixed'
      ? (service.depositValueMinor ?? 0)
      : service.depositMode === 'percent'
        ? mulBps(service.priceMinor, service.depositPercentBps ?? 0)
        : service.depositMode === 'full'
          ? service.priceMinor
          : 0
    : 0;
  const previewMode =
    service && service.depositMode !== 'none'
      ? data.tenant.chargesEnabled
        ? 'charge_now'
        : 'deposit_unavailable'
      : data.tenant.requireCard && data.tenant.chargesEnabled
        ? 'save_card'
        : 'none';
  const policyCopy =
    previewMode === 'charge_now'
      ? service?.depositMode === 'full'
        ? `${formatMoney(previewDepositMinor, data.tenant.currency)} is charged now to complete this booking.`
        : `A ${formatMoney(previewDepositMinor, data.tenant.currency)} deposit is charged now and taken off your final bill.`
      : previewMode === 'deposit_unavailable'
        ? "A deposit is required to book online, but online payment isn't set up yet. Please call the business to book."
        : previewMode === 'save_card'
          ? `We'll save your card to hold your appointment. Nothing is charged now.${
              data.tenant.policyFreeCancelHours !== null
                ? ` If you cancel within ${data.tenant.policyFreeCancelHours} hours, you may be charged to that card.`
                : ''
            }`
          : data.tenant.policyFreeCancelHours !== null
            ? `No card needed. Please cancel at least ${data.tenant.policyFreeCancelHours} hours ahead.`
            : 'No card needed. Please cancel as early as you can.';

  const summaryText = service
    ? `${service.name} · ${formatDateShort(flow.date)}${flow.slotStartAt ? ` · ${formatTime(flow.slotStartAt, timeZone, timeFormat)}` : ''} · ${formatDuration(service.durationMinutes)} · ${formatMoney(service.priceMinor, data.tenant.currency)}`
    : '';
  const stepLabel = STEP_LABELS[flow.step - 1] ?? '';
  const errorNames = Object.keys(errors);

  return (
    <form onSubmit={handleSubmit} noValidate className="pb-24">
      <div className="flex items-center justify-between gap-3 pb-4">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-base font-semibold text-text-primary outline-none"
        >
          Step {flow.step} of 4 · {stepLabel}
        </h1>
        <span aria-hidden="true" className="text-sm text-text-secondary">
          {'●'.repeat(flow.step)}
          {'○'.repeat(4 - flow.step)}
        </span>
      </div>

      {/* Step 1 — choose a service */}
      <section
        hidden={flow.step !== 1}
        aria-label="Step 1 of 4 · Choose a service"
      >
        {location ? (
          <p className="pb-3">
            <span className="inline-flex rounded-full border border-border-subtle px-2 py-0.5 text-xs text-text-secondary">
              {openNowLabel(
                location.hours as unknown as Record<string, string[][]>,
                timeZone,
                timeFormat,
              )}
            </span>
          </p>
        ) : null}
        {data.services.length === 0 ? (
          <div className="flex flex-col gap-2 py-8 text-center">
            <p className="text-base font-medium text-text-primary">
              This business isn't taking bookings online right now.
            </p>
            {phone ? (
              <p className="text-sm text-text-secondary">
                Call us on{' '}
                <a className="text-text-brand underline" href={`tel:${phone}`}>
                  {phone}
                </a>
              </p>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col">
            {data.services.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  data-testid="service-option"
                  data-service-id={candidate.id}
                  onClick={() => selectService(candidate.id)}
                  className="flex w-full items-center justify-between gap-3 border-b border-border-subtle py-4 text-left"
                >
                  <span className="min-w-0 truncate text-lg text-text-primary">
                    {candidate.name}
                  </span>
                  <span className="shrink-0 font-numeric text-sm text-text-secondary">
                    {formatDuration(candidate.durationMinutes)} ·{' '}
                    {formatMoney(candidate.priceMinor, data.tenant.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Step 2 — choose who */}
      <section hidden={flow.step !== 2} aria-label="Step 2 of 4 · Choose who">
        <button
          type="button"
          onClick={() => update({ step: 1 }, true)}
          className="pb-3 text-sm text-text-secondary underline"
        >
          Back
        </button>
        <fieldset>
          <legend className="pb-2 text-base font-medium text-text-primary">
            Who would you like to see?
          </legend>
          <div className="flex flex-col">
            {showAny ? (
              <button
                type="button"
                data-testid="staff-option"
                data-staff-id="any"
                aria-pressed={flow.staffId === 'any'}
                onClick={() => selectStaff('any')}
                className={`flex w-full items-center gap-3 border-b border-border-subtle py-3 text-left ${
                  flow.staffId === 'any'
                    ? 'border-l-2 border-l-border-selected bg-bg-selected'
                    : ''
                }`}
              >
                <span className="flex shrink-0 items-center" aria-hidden="true">
                  {deliverers.slice(0, 3).map((member, index) => (
                    <span
                      key={member.staffProfileId}
                      className={index > 0 ? '-ml-2' : undefined}
                    >
                      <Avatar
                        name={member.displayName}
                        size={32}
                        color={avatarColor(member.color)}
                      />
                    </span>
                  ))}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-lg font-medium text-text-primary">
                    Any available
                  </span>
                  <span className="text-sm text-text-secondary">
                    {deliverers.length} people
                  </span>
                </span>
                {nextWordFor('any') ? (
                  <span className="shrink-0 text-sm text-text-secondary">
                    {nextWordFor('any')}
                  </span>
                ) : null}
              </button>
            ) : null}
            {deliverers.map((member) => (
              <button
                key={member.staffProfileId}
                type="button"
                data-testid="staff-option"
                data-staff-id={member.staffProfileId}
                aria-pressed={flow.staffId === member.staffProfileId}
                onClick={() => selectStaff(member.staffProfileId)}
                className={`flex w-full items-center gap-3 border-b border-border-subtle py-3 text-left ${
                  flow.staffId === member.staffProfileId
                    ? 'border-l-2 border-l-border-selected bg-bg-selected'
                    : ''
                }`}
              >
                <Avatar
                  name={member.displayName}
                  size={40}
                  color={avatarColor(member.color)}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-lg font-medium text-text-primary">
                    {member.displayName}
                  </span>
                  {member.title ? (
                    <span className="truncate text-sm text-text-secondary">
                      {member.title}
                    </span>
                  ) : null}
                </span>
                {nextWordFor(member.staffProfileId) ? (
                  <span className="shrink-0 text-sm text-text-secondary">
                    {nextWordFor(member.staffProfileId)}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </fieldset>
      </section>

      {/* Step 3 — choose a date and time */}
      <section
        hidden={flow.step !== 3}
        aria-label="Step 3 of 4 · Choose a time"
      >
        <button
          type="button"
          onClick={() =>
            update({ step: showAny || deliverers.length !== 1 ? 2 : 1 }, true)
          }
          className="pb-3 text-sm text-text-secondary underline"
        >
          Back
        </button>
        <div className="flex items-center justify-between gap-3 pb-3">
          <p className="text-xs text-text-secondary">
            {viewerZone !== timeZone
              ? `Times shown in ${timeZone} (${gmtLabel(timeZone)})`
              : ''}
          </p>
          <span
            className="flex shrink-0 items-center gap-1"
            role="group"
            aria-label="Time format"
          >
            <button
              type="button"
              data-testid="time-format-12h"
              aria-pressed={timeFormat === '12h'}
              onClick={() => setTimePref('12h')}
              className={`rounded-sm px-2 py-1 text-xs ${timeFormat === '12h' ? 'bg-bg-inverse text-text-inverse' : 'text-text-secondary'}`}
            >
              12h
            </button>
            <button
              type="button"
              data-testid="time-format-24h"
              aria-pressed={timeFormat === '24h'}
              onClick={() => setTimePref('24h')}
              className={`rounded-sm px-2 py-1 text-xs ${timeFormat === '24h' ? 'bg-bg-inverse text-text-inverse' : 'text-text-secondary'}`}
            >
              24h
            </button>
          </span>
        </div>

        <div
          className="flex gap-2 overflow-x-auto pb-4"
          aria-label="Choose a date"
        >
          {stripDates.map((date) => {
            const plain = Temporal.PlainDate.from(date);
            const hasSlots = (dayByDate.get(date)?.candidates.length ?? 0) > 0;
            const selected = date === flow.date;
            return (
              <button
                key={date}
                type="button"
                data-testid="date-option"
                data-date={date}
                aria-label={formatDateLong(date)}
                aria-pressed={selected}
                onClick={() => selectDate(date)}
                className={`flex h-18 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-md border ${
                  selected
                    ? 'border-transparent bg-bg-inverse text-text-inverse'
                    : 'border-border-subtle bg-bg-surface text-text-primary'
                }`}
              >
                <span className="text-xs">
                  {WEEKDAY_SHORT[plain.dayOfWeek - 1]}
                </span>
                <span className="text-lg leading-none font-semibold">
                  {plain.day}
                </span>
                <span aria-hidden="true" className="flex h-1.5 items-center">
                  {hasSlots ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        {banner ? (
          <div
            role="alert"
            className="mb-4 flex flex-col gap-2 rounded-md border border-border-danger bg-danger-subtle p-3"
          >
            <p className="text-sm text-text-primary">{banner.message}</p>
            {banner.alternatives.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {banner.alternatives.map((alt) => (
                  <button
                    key={alt}
                    type="button"
                    onClick={() => pickAlternative(alt)}
                    className="rounded-sm border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary"
                  >
                    {formatTime(alt, timeZone, timeFormat)}
                  </button>
                ))}
              </div>
            ) : null}
            {banner.retry ? (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                className="self-start text-sm text-text-brand underline"
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}

        {isClass ? (
          classSessions.length === 0 ? (
            <div className="flex flex-col gap-2 py-6 text-center">
              <p className="text-base font-medium text-text-primary">
                No sessions in the next two weeks
              </p>
              {phone ? (
                <p className="text-sm text-text-secondary">
                  Call us on{' '}
                  <a
                    className="text-text-brand underline"
                    href={`tel:${phone}`}
                  >
                    {phone}
                  </a>
                </p>
              ) : null}
            </div>
          ) : (
            <ul className="flex flex-col">
              {classSessions.map((session) => (
                <li
                  key={`${session.startAt}|${session.classSessionId}`}
                  className="flex items-center justify-between gap-3 border-b border-border-subtle py-3"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="text-base text-text-primary">
                      {formatDateShort(
                        zoned(session.startAt, timeZone)
                          .toPlainDate()
                          .toString(),
                      )}{' '}
                      · {formatTime(session.startAt, timeZone, timeFormat)}
                    </span>
                    <span className="text-sm text-text-secondary">
                      {session.placesLeft === 1
                        ? '1 place left'
                        : `${session.placesLeft ?? 0} places left`}
                    </span>
                  </span>
                  <Button
                    type="button"
                    data-testid="class-book"
                    onClick={() => {
                      trackFunnel('details_started');
                      update(
                        {
                          slotStartAt: session.startAt,
                          classSessionId: session.classSessionId ?? null,
                          date: zoned(session.startAt, timeZone)
                            .toPlainDate()
                            .toString(),
                          step: 4,
                        },
                        true,
                      );
                    }}
                  >
                    Book
                  </Button>
                </li>
              ))}
            </ul>
          )
        ) : selectedCandidates.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <p className="text-base font-medium text-text-primary">
              Fully booked on {formatDateLong(flow.date)}
            </p>
            {nextAvailableDate ? (
              <button
                type="button"
                onClick={() => selectDate(nextAvailableDate)}
                className="text-sm text-text-brand underline"
              >
                Next available: {formatDateShort(nextAvailableDate)} →
              </button>
            ) : (
              <p className="text-sm text-text-secondary">
                No times in the next two weeks
              </p>
            )}
            {phone ? (
              <p className="text-sm text-text-secondary">
                Call us on{' '}
                <a className="text-text-brand underline" href={`tel:${phone}`}>
                  {phone}
                </a>
              </p>
            ) : null}
          </div>
        ) : (
          groups
            .filter((group) => group.slots.length > 0)
            .map((group) => (
              <fieldset key={group.label} className="pb-4">
                <legend className="pb-2 text-xs text-text-secondary">
                  {group.label} · {group.slots.length} times
                </legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {group.slots.map((candidate) => {
                    const selected = flow.slotStartAt === candidate.startAt;
                    return (
                      <button
                        key={candidate.startAt}
                        type="button"
                        data-testid="slot-chip"
                        data-start-at={candidate.startAt}
                        aria-pressed={selected}
                        aria-label={formatTime(
                          candidate.startAt,
                          timeZone,
                          timeFormat,
                        )}
                        onClick={() => selectSlot(candidate)}
                        className={`h-12 rounded-md border px-2 font-numeric text-base ${
                          selected
                            ? 'border-border-selected bg-bg-selected font-semibold text-text-primary'
                            : 'border-border-default bg-bg-surface text-text-primary hover:bg-bg-hover'
                        }`}
                      >
                        {formatTime(candidate.startAt, timeZone, timeFormat)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))
        )}
      </section>

      {/* Step 4 — your details */}
      <section hidden={flow.step !== 4} aria-label="Step 4 of 4 · Your details">
        <button
          type="button"
          onClick={() => update({ step: 3 }, true)}
          className="pb-3 text-sm text-text-secondary underline"
        >
          Back
        </button>

        {banner ? (
          <div
            role="alert"
            className="mb-4 flex flex-col gap-2 rounded-md border border-border-danger bg-danger-subtle p-3"
          >
            <p className="text-sm text-text-primary">{banner.message}</p>
            {banner.alternatives.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {banner.alternatives.map((alt) => (
                  <button
                    key={alt}
                    type="button"
                    onClick={() => pickAlternative(alt)}
                    className="rounded-sm border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary"
                  >
                    {formatTime(alt, timeZone, timeFormat)}
                  </button>
                ))}
              </div>
            ) : null}
            {banner.retry ? (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                className="self-start text-sm text-text-brand underline"
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}

        {errorNames.length > 0 ? (
          <div
            role="alert"
            className="mb-4 rounded-md border border-border-danger bg-danger-subtle p-3"
          >
            <p className="text-sm font-medium text-text-primary">
              {errorNames.length === 1
                ? 'Check 1 field'
                : `Check ${errorNames.length} fields`}
            </p>
            <ul className="flex flex-col">
              {errorNames.map((name) => (
                <li key={name}>
                  <a
                    href={`#${FIELD_IDS[name]}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document
                        .getElementById(FIELD_IDS[name] as string)
                        ?.focus();
                    }}
                    className="text-sm text-text-brand underline"
                  >
                    {errors[name]}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-col gap-4">
          <Field
            id="bk-first-name"
            label="First name"
            required
            error={errors.firstName}
          >
            <Input
              autoComplete="given-name"
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              onBlur={(event) => blurValidate('firstName', event.target.value)}
              className="text-lg"
            />
          </Field>
          <Field id="bk-email" label="Email" required error={errors.email}>
            <Input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              onBlur={(event) => blurValidate('email', event.target.value)}
              className="text-lg"
            />
          </Field>
          {/* Phone is hand-labelled (not Field): the country select
              sits beside the input, so a Field wrapper would clone
              its id onto the row span and break label association. */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="bk-phone"
              className="text-sm font-medium text-text-primary"
            >
              Phone{' '}
              <span aria-hidden="true" className="text-text-danger">
                *
              </span>
            </label>
            <span className="flex items-stretch gap-2">
              <span className="w-32 shrink-0">
                <Select
                  aria-label="Country code"
                  value={dial}
                  onChange={(event) => setDial(event.target.value)}
                  className="text-lg"
                >
                  {[...new Set(Object.values(DIAL_BY_COUNTRY))].map(
                    (prefix) => (
                      <option key={prefix} value={prefix}>
                        {prefix}
                      </option>
                    ),
                  )}
                </Select>
              </span>
              <Input
                id="bk-phone"
                type="tel"
                autoComplete="tel"
                aria-describedby={errors.phone ? 'bk-phone-error' : undefined}
                aria-invalid={errors.phone ? true : undefined}
                invalid={errors.phone ? true : undefined}
                value={phoneNational}
                onChange={(event) => setPhoneNational(event.target.value)}
                onBlur={(event) => blurValidate('phone', event.target.value)}
                className="text-lg"
              />
            </span>
            {errors.phone ? (
              <p
                id="bk-phone-error"
                role="alert"
                className="text-xs text-text-danger"
              >
                {errors.phone}
              </p>
            ) : null}
          </div>

          {noteOpen ? (
            <Field
              id="bk-note"
              label="Add a note for the business"
              error={errors.note}
            >
              <Textarea
                rows={3}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onBlur={(event) => blurValidate('note', event.target.value)}
                className="text-lg"
              />
            </Field>
          ) : (
            <button
              type="button"
              aria-expanded={noteOpen}
              onClick={() => setNoteOpen(true)}
              className="self-start text-sm text-text-secondary underline"
            >
              Add a note for the business
            </button>
          )}

          {data.tenant.marketingEnabled ? (
            <Checkbox
              label={`Send me occasional news from ${data.tenant.name}`}
              checked={marketing}
              onCheckedChange={(value) => setMarketing(value === true)}
            />
          ) : null}

          <div className="flex flex-col gap-1 rounded-md bg-bg-subtle p-4">
            <p className="text-base font-semibold text-text-primary">
              Cancellation policy
            </p>
            <p className="text-sm text-text-secondary">{policyCopy}</p>
          </div>

          {payment ? (
            <div className="flex flex-col gap-2">
              <div ref={paymentContainerRef} data-testid="payment-element" />
              {paymentError ? (
                <p role="alert" className="text-sm text-text-danger">
                  {paymentError}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Summary bar: step 3 Continue, step 4 Confirm. Never hidden
          under content: sticky at the flow's bottom edge. */}
      {flow.step >= 3 ? (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border-subtle bg-bg-surface">
          <div className="mx-auto flex w-full max-w-160 items-center justify-between gap-3 px-4 py-3">
            <p className="min-w-0 truncate text-sm text-text-secondary">
              {summaryText}
            </p>
            {flow.step === 3 ? (
              <Button
                type="button"
                data-testid="continue-booking"
                disabled={!flow.slotStartAt}
                onClick={() => {
                  trackFunnel('details_started');
                  update({ step: 4 }, true);
                }}
                className="shrink-0"
              >
                Continue
              </Button>
            ) : payment ? (
              <Button
                type="button"
                data-testid="confirm-payment"
                loading={paying}
                onClick={() => void handleConfirmPayment()}
                className="w-full shrink-0 sm:w-auto"
              >
                {payment.kind === 'charge_now' &&
                payment.amountMinor !== undefined
                  ? `Pay ${formatMoney(payment.amountMinor, data.tenant.currency)} and confirm`
                  : 'Confirm booking'}
              </Button>
            ) : (
              <Button
                type="submit"
                data-testid="submit-booking"
                loading={submitting}
                onClick={() => void handleSubmit()}
                className="w-full shrink-0 sm:w-auto"
              >
                Confirm booking
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </form>
  );
}
