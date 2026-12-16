'use client';

import { Temporal } from 'temporal-polyfill';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Users } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { createClientAction, listClientsAction } from '@/lib/actions/clients';
import type { ClientListRow } from '@/lib/domain/clients/list';
import { formatMoney } from '@/lib/format/money';
import { dateShortLabel, plainDateOf, timeLabel } from '@/components/calendar/format';

// Clients list (S10): debounced search (250ms) into the URL query,
// sort select, cursor 'Load more' (appended client-side through
// listClientsAction), New client dialog (createClientAction — a
// `created: false` result means the email/phone matched an existing
// record, surfaced with a link to it). Whole row links to the record;
// at 390px only name + last visit show (responsive hidden classes).

const SORT_OPTIONS = [
  { value: '-created', label: 'Newest' },
  { value: 'name', label: 'Name' },
  { value: '-last_visit', label: 'Last visit' },
  { value: '-lifetime', label: 'Lifetime spend' },
] as const;

export interface ClientsListProps {
  initialClients: ClientListRow[];
  initialNextCursor: string | null;
  query: string;
  sort: string;
  currency: string;
  canWrite: boolean;
}

interface NewClientValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  countryCode: string;
}

const EMPTY_FORM: NewClientValues = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  countryCode: '',
};

export function ClientsList({
  initialClients,
  initialNextCursor,
  query,
  sort,
  currency,
  canWrite,
}: ClientsListProps) {
  const router = useRouter();
  const [search, setSearch] = useState(query);
  const [rows, setRows] = useState<ClientListRow[]>(initialClients);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [values, setValues] = useState<NewClientValues>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const tz = Temporal.Now.timeZoneId();

  useEffect(() => {
    setRows(initialClients);
    setNextCursor(initialNextCursor);
  }, [initialClients, initialNextCursor]);

  function replaceUrl(nextQuery: string, nextSort: string) {
    const params = new URLSearchParams();
    const trimmed = nextQuery.trim();
    if (trimmed) params.set('query', trimmed);
    if (nextSort && nextSort !== '-created') params.set('sort', nextSort);
    const qs = params.toString();
    router.replace(qs ? `/app/clients?${qs}` : '/app/clients', {
      scroll: false,
    });
  }

  // Debounced search: 250ms after the last keystroke, the URL query
  // (and with it the server loader) drives the list. The first run
  // is skipped — the initial prop already matches the input.
  const firstSearchRun = useRef(true);
  useEffect(() => {
    if (firstSearchRun.current) {
      firstSearchRun.current = false;
      return;
    }
    const timer = setTimeout(() => replaceUrl(search, sort), 250);
    return () => clearTimeout(timer);
    // replaceUrl reads the current sort prop; search is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function shortDate(iso: string | null): string {
    return iso ? dateShortLabel(plainDateOf(iso, tz)) : '—';
  }

  function absoluteTitle(iso: string | null): string | undefined {
    return iso
      ? `${dateShortLabel(plainDateOf(iso, tz))}, ${timeLabel(iso, tz)}`
      : undefined;
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    const result = await listClientsAction({
      query: query.trim() ? query.trim() : undefined,
      sort,
      cursor: nextCursor,
    });
    setLoadingMore(false);
    if (!result.ok) {
      setLoadMoreError(result.message);
      return;
    }
    setRows((current) => {
      const seen = new Set(current.map((row) => row.id));
      return [
        ...current,
        ...result.data.clients.filter((row) => !seen.has(row.id)),
      ];
    });
    setNextCursor(result.data.nextCursor);
  }

  async function createClient() {
    setCreating(true);
    setFormError(null);
    setFieldErrors({});
    setDuplicateId(null);
    const payload: Record<string, string> = {
      firstName: values.firstName.trim(),
    };
    if (values.lastName.trim()) payload.lastName = values.lastName.trim();
    if (values.email.trim()) payload.email = values.email.trim();
    if (values.phone.trim()) payload.phone = values.phone.trim();
    if (values.countryCode.trim()) {
      payload.countryCode = values.countryCode.trim();
    }
    const result = await createClientAction(payload);
    setCreating(false);
    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      setFormError(
        result.fieldErrors && Object.keys(result.fieldErrors).length > 0
          ? 'Check the highlighted fields'
          : result.message,
      );
      return;
    }
    if (!result.data.created) {
      // Dedupe hit (F2 createClient): the email/phone matched an
      // existing record — name it and offer the link, never a
      // silent second row.
      setDuplicateId(result.data.clientId);
      return;
    }
    setDialogOpen(false);
    setValues(EMPTY_FORM);
    router.refresh();
  }

  function handleDialogChange(open: boolean) {
    setDialogOpen(open);
    if (!open) {
      setFormError(null);
      setFieldErrors({});
      setDuplicateId(null);
    }
  }

  const filtered = query.trim() !== '';

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 sm:max-w-80">
          <Field id="clients-search-field" label="Search clients">
            <Input
              id="clients-search"
              type="search"
              placeholder="Name, email or phone"
              value={search}
              data-testid="clients-search"
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
        </div>
        <Field id="clients-sort-field" label="Sort by">
          <Select
            id="clients-sort"
            value={sort}
            data-testid="clients-sort"
            onChange={(event) => replaceUrl(search, event.target.value)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        {canWrite ? (
          <Button
            type="button"
            data-testid="new-client-btn"
            onClick={() => setDialogOpen(true)}
          >
            New client
          </Button>
        ) : null}
      </div>

      {rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<Users aria-hidden="true" className="h-10 w-10" />}
            title={`No clients match “${query.trim()}”`}
            message="Try a different search, or clear it to see everyone."
            action={
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  replaceUrl('', sort);
                }}
              >
                Clear search
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Users aria-hidden="true" className="h-10 w-10" />}
            title="No clients yet"
            message="Add your first client and they will appear here."
            action={
              canWrite ? (
                <Button type="button" onClick={() => setDialogOpen(true)}>
                  Add your first client
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
          <div
            aria-hidden="true"
            className="hidden items-center gap-3 border-b border-border-subtle px-4 py-2 text-xs font-medium text-text-secondary sm:flex"
          >
            <span className="min-w-0 flex-1">Name</span>
            <span className="hidden w-48 md:block">Contact</span>
            <span className="w-24 shrink-0">Last visit</span>
            <span className="hidden w-24 shrink-0 lg:block">Next</span>
            <span className="hidden w-16 shrink-0 text-right md:block">
              Visits
            </span>
            <span className="hidden w-24 shrink-0 text-right sm:block">
              Spend
            </span>
          </div>
          <ul className="flex flex-col">
            {rows.map((row) => {
              const name = `${row.firstName}${row.lastName ? ` ${row.lastName}` : ''}`;
              return (
                <li key={row.id}>
                  <a
                    href={`/app/clients/${row.id}`}
                    data-testid="client-row"
                    className="flex items-center gap-3 border-b border-border-subtle px-4 py-2 last:border-b-0 hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-base text-text-primary">
                          {name}
                        </span>
                        {row.isBlocked ? (
                          <Badge tone="danger">Blocked</Badge>
                        ) : null}
                      </span>
                      <span className="truncate text-xs text-text-secondary md:hidden">
                        {row.email ?? row.phone ?? ''}
                      </span>
                    </span>
                    <span className="hidden w-48 truncate text-sm text-text-secondary md:block">
                      {row.email ?? row.phone ?? '—'}
                    </span>
                    <span
                      className="w-auto shrink-0 text-sm text-text-secondary sm:w-24"
                      title={absoluteTitle(row.lastVisitAt)}
                    >
                      {shortDate(row.lastVisitAt)}
                    </span>
                    <span
                      className="hidden w-24 shrink-0 text-sm text-text-secondary lg:block"
                      title={absoluteTitle(row.nextAt)}
                    >
                      {shortDate(row.nextAt)}
                    </span>
                    <span className="hidden w-16 shrink-0 text-right font-numeric text-sm text-text-primary md:block">
                      {row.visitsCount}
                    </span>
                    <span className="hidden w-24 shrink-0 text-right font-numeric text-sm text-text-primary sm:block">
                      {formatMoney(row.spendMinor, currency)}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {loadMoreError ? <Alert variant="danger">{loadMoreError}</Alert> : null}
      {nextCursor && rows.length > 0 ? (
        <div>
          <Button
            type="button"
            variant="secondary"
            loading={loadingMore}
            data-testid="clients-load-more"
            onClick={() => void loadMore()}
          >
            Load more
          </Button>
        </div>
      ) : null}

      <Dialog open={dialogOpen} onOpenChange={handleDialogChange}>
        <DialogContent size="md">
          <DialogHeader
            title="New client"
            description="We add a phone or email so we can reach them. If they already exist, we will show you their record instead of creating a duplicate."
          />
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void createClient();
            }}
          >
            {formError ? <Alert variant="danger">{formError}</Alert> : null}
            {duplicateId ? (
              <Alert variant="warning">
                That client already exists.{' '}
                <a
                  href={`/app/clients/${duplicateId}`}
                  className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                >
                  Open their record
                </a>
              </Alert>
            ) : null}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                id="new-client-first"
                label="First name"
                required
                error={fieldErrors.firstName}
              >
                <Input
                  id="new-client-first"
                  autoComplete="given-name"
                  value={values.firstName}
                  onChange={(event) =>
                    setValues({ ...values, firstName: event.target.value })
                  }
                />
              </Field>
              <Field
                id="new-client-last"
                label="Last name (optional)"
                error={fieldErrors.lastName}
              >
                <Input
                  id="new-client-last"
                  autoComplete="family-name"
                  value={values.lastName}
                  onChange={(event) =>
                    setValues({ ...values, lastName: event.target.value })
                  }
                />
              </Field>
              <Field
                id="new-client-email"
                label="Email (optional)"
                error={fieldErrors.email}
              >
                <Input
                  id="new-client-email"
                  type="email"
                  autoComplete="email"
                  value={values.email}
                  onChange={(event) =>
                    setValues({ ...values, email: event.target.value })
                  }
                />
              </Field>
              <Field
                id="new-client-phone"
                label="Phone (optional)"
                error={fieldErrors.phone}
              >
                <Input
                  id="new-client-phone"
                  type="tel"
                  autoComplete="tel"
                  value={values.phone}
                  onChange={(event) =>
                    setValues({ ...values, phone: event.target.value })
                  }
                />
              </Field>
              <Field
                id="new-client-country"
                label="Country code (optional)"
                helper="Two letters, e.g. PH"
                error={fieldErrors.countryCode}
              >
                <Input
                  id="new-client-country"
                  autoComplete="country"
                  maxLength={2}
                  value={values.countryCode}
                  onChange={(event) =>
                    setValues({ ...values, countryCode: event.target.value })
                  }
                />
              </Field>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => handleDialogChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                loading={creating}
                data-testid="new-client-submit"
              >
                Add client
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
