'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  getClientDetailAction,
  listClientsAction,
  mergeClientsAction,
} from '@/lib/actions/clients';
import type { ClientDetail } from '@/lib/domain/clients/detail';
import type { ClientListRow } from '@/lib/domain/clients/list';

// Merge clients (workflow 06 §2.3): two-client picker (the S10 list
// search behind listClientsAction, debounced 250ms), side-by-side
// compare with a radio per shared field defaulting to the OLDER
// record's value, a 'What moves' counts preview computed from both
// detail loads, and a typed keeper-first-name confirmation — the
// merge itself is irreversible (domain anonymises the loser and
// writes the merge log + audit row). Counts preview approximation:
// history is capped at 100 rows by the detail loader, so a loser at
// exactly 100 may have more appointments than shown.

type MergeFieldKey =
  | 'first_name'
  | 'last_name'
  | 'email'
  | 'phone'
  | 'country_code'
  | 'birth_date'
  | 'address_line1'
  | 'address_line2'
  | 'city'
  | 'region'
  | 'postal_code';

const MERGE_FIELDS: ReadonlyArray<{
  key: MergeFieldKey;
  label: string;
  read: (detail: ClientDetail) => string | null;
}> = [
  { key: 'first_name', label: 'First name', read: (d) => d.client.firstName },
  { key: 'last_name', label: 'Last name', read: (d) => d.client.lastName },
  { key: 'email', label: 'Email', read: (d) => d.client.email },
  { key: 'phone', label: 'Phone', read: (d) => d.client.phone },
  { key: 'country_code', label: 'Country', read: (d) => d.client.countryCode },
  { key: 'birth_date', label: 'Birth date', read: (d) => d.client.birthDate },
  {
    key: 'address_line1',
    label: 'Address line 1',
    read: (d) => d.client.addressLine1,
  },
  {
    key: 'address_line2',
    label: 'Address line 2',
    read: (d) => d.client.addressLine2,
  },
  { key: 'city', label: 'City', read: (d) => d.client.city },
  { key: 'region', label: 'Region', read: (d) => d.client.region },
  {
    key: 'postal_code',
    label: 'Postal code',
    read: (d) => d.client.postalCode,
  },
];

type Choice = 'keeper' | 'loser';

function fullName(row: ClientListRow | ClientDetail['client']): string {
  return `${row.firstName}${row.lastName ? ` ${row.lastName}` : ''}`;
}

interface ClientPickerProps {
  label: string;
  searchTestId: string;
  optionTestId: string;
  selected: ClientListRow | null;
  onSelect: (row: ClientListRow | null) => void;
}

function ClientPicker({
  label,
  searchTestId,
  optionTestId,
  selected,
  onSelect,
}: ClientPickerProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClientListRow[]>([]);
  const [loading, setLoading] = useState(false);
  const firstRun = useRef(true);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (selected) return;
    const timer = setTimeout(() => {
      void (async () => {
        setLoading(true);
        const result = await listClientsAction({
          query: query.trim() ? query.trim() : undefined,
        });
        setLoading(false);
        setResults(result.ok ? result.data.clients : []);
      })();
    }, 250);
    return () => clearTimeout(timer);
  }, [query, selected]);

  if (selected) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium text-text-primary">{label}</p>
        <div className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-bg-surface px-4 py-3">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-base text-text-primary">
              {fullName(selected)}
            </span>
            <span className="truncate text-xs text-text-secondary">
              {selected.email ?? selected.phone ?? ''}
            </span>
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onSelect(null)}
          >
            Change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Field id={`${searchTestId}-field`} label={label}>
        <Input
          id={searchTestId}
          type="search"
          placeholder="Search by name, email or phone"
          value={query}
          data-testid={searchTestId}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      {loading ? (
        <p className="text-sm text-text-secondary">Searching…</p>
      ) : results.length > 0 ? (
        <ul className="flex flex-col overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
          {results.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                data-testid={optionTestId}
                onClick={() => onSelect(row)}
                className="flex w-full items-center gap-3 border-b border-border-subtle px-4 py-2 text-left last:border-b-0 hover:bg-bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base text-text-primary">
                    {fullName(row)}
                  </span>
                  <span className="truncate text-xs text-text-secondary">
                    {row.email ?? row.phone ?? ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : query.trim() ? (
        <p className="text-sm text-text-secondary">
          No clients match that search.
        </p>
      ) : null}
    </div>
  );
}

export function MergeClient({ canDelete }: { canDelete: boolean }) {
  const router = useRouter();
  const [keeper, setKeeper] = useState<ClientListRow | null>(null);
  const [loser, setLoser] = useState<ClientListRow | null>(null);
  const [keeperDetail, setKeeperDetail] = useState<ClientDetail | null>(null);
  const [loserDetail, setLoserDetail] = useState<ClientDetail | null>(null);
  const [choices, setChoices] = useState<Record<MergeFieldKey, Choice>>(
    () =>
      Object.fromEntries(
        MERGE_FIELDS.map((field) => [field.key, 'keeper' as Choice]),
      ) as Record<MergeFieldKey, Choice>,
  );
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  useEffect(() => {
    if (!keeper || !loser) {
      setKeeperDetail(null);
      setLoserDetail(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      setLoadingDetails(true);
      setError(null);
      const [keeperResult, loserResult] = await Promise.all([
        getClientDetailAction({ clientId: keeper.id }),
        getClientDetailAction({ clientId: loser.id }),
      ]);
      if (cancelled) return;
      setLoadingDetails(false);
      if (!keeperResult.ok || !loserResult.ok) {
        setError(
          !keeperResult.ok
            ? keeperResult.message
            : (loserResult as { message: string }).message,
        );
        return;
      }
      const keeperData = keeperResult.data;
      const loserData = loserResult.data;
      setKeeperDetail(keeperData);
      setLoserDetail(loserData);
      // Radio default per field: the OLDER record (created_at, then
      // id on a tie) — mirrors the domain default in merge.ts.
      const keeperOlder =
        keeperData.client.createdAt < loserData.client.createdAt ||
        (keeperData.client.createdAt === loserData.client.createdAt &&
          keeperData.client.id < loserData.client.id);
      const defaultChoice: Choice = keeperOlder ? 'keeper' : 'loser';
      setChoices(
        Object.fromEntries(
          MERGE_FIELDS.map((field) => [field.key, defaultChoice]),
        ) as Record<MergeFieldKey, Choice>,
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [keeper, loser]);

  async function merge() {
    if (!keeperDetail || !loserDetail || busy) return;
    setBusy(true);
    setError(null);
    const result = await mergeClientsAction({
      keeperId: keeperDetail.client.id,
      loserId: loserDetail.client.id,
      fieldChoices: { ...choices },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.push(`/app/clients/${keeperDetail.client.id}`);
    router.refresh();
  }

  const keeperName = keeperDetail ? fullName(keeperDetail.client) : null;
  const typedMatches =
    keeperDetail !== null && typed === keeperDetail.client.firstName;
  const bothLoaded = keeperDetail !== null && loserDetail !== null;

  return (
    <div className="flex flex-col gap-6">
      <Alert variant="warning">
        Merging is irreversible. The kept record stays, the other client is
        anonymised and marked merged, and all of their appointments, notes and
        form submissions move to the kept record. There is no undo — an audit
        row records the counts.
      </Alert>

      {!canDelete ? (
        <Alert variant="danger">
          Only an owner can merge clients. You can compare two records below,
          but the merge itself needs an owner.
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ClientPicker
          label="Keep this client"
          searchTestId="merge-search-keeper"
          optionTestId="merge-option-keeper"
          selected={keeper}
          onSelect={(row) => {
            setKeeper(row);
            setTyped('');
          }}
        />
        <ClientPicker
          label="Merge this client into it (removed)"
          searchTestId="merge-search-loser"
          optionTestId="merge-option-loser"
          selected={loser}
          onSelect={(row) => {
            setLoser(row);
            setTyped('');
          }}
        />
      </div>

      {loadingDetails ? (
        <p className="text-sm text-text-secondary">Loading both records…</p>
      ) : null}
      {error ? <Alert variant="danger">{error}</Alert> : null}

      {bothLoaded && keeperDetail && loserDetail ? (
        <div className="flex flex-col gap-4">
          <div className="overflow-x-auto rounded-md border border-border-subtle bg-bg-surface">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border-subtle text-left">
                  <th
                    scope="col"
                    className="px-4 py-2 font-medium text-text-secondary"
                  >
                    Field
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 font-medium text-text-secondary"
                  >
                    Keep: {fullName(keeperDetail.client)}
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-2 font-medium text-text-secondary"
                  >
                    Merge in: {fullName(loserDetail.client)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {MERGE_FIELDS.map((field) => {
                  const keeperValue = field.read(keeperDetail);
                  const loserValue = field.read(loserDetail);
                  return (
                    <tr
                      key={field.key}
                      className="border-b border-border-subtle last:border-b-0"
                    >
                      <th
                        scope="row"
                        className="px-4 py-2 text-left font-medium text-text-secondary"
                      >
                        {field.label}
                      </th>
                      <td className="px-4 py-2">
                        <label className="flex items-center gap-2 text-text-primary">
                          <input
                            type="radio"
                            name={`merge-${field.key}`}
                            value="keeper"
                            checked={choices[field.key] === 'keeper'}
                            onChange={() =>
                              setChoices({ ...choices, [field.key]: 'keeper' })
                            }
                          />
                          <span className="min-w-0 truncate">
                            {keeperValue ?? '—'}
                          </span>
                        </label>
                      </td>
                      <td className="px-4 py-2">
                        <label className="flex items-center gap-2 text-text-primary">
                          <input
                            type="radio"
                            name={`merge-${field.key}`}
                            value="loser"
                            checked={choices[field.key] === 'loser'}
                            onChange={() =>
                              setChoices({ ...choices, [field.key]: 'loser' })
                            }
                          />
                          <span className="min-w-0 truncate">
                            {loserValue ?? '—'}
                          </span>
                        </label>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-medium text-text-secondary">
              What moves
            </h2>
            <p className="text-sm text-text-primary">
              {loserDetail.history.length} appointment
              {loserDetail.history.length === 1 ? '' : 's'},{' '}
              {loserDetail.notes.length} note
              {loserDetail.notes.length === 1 ? '' : 's'},{' '}
              {loserDetail.submissions.length} form submission
              {loserDetail.submissions.length === 1 ? '' : 's'} will move to{' '}
              {fullName(keeperDetail.client)}.
            </p>
            {loserDetail.history.length >= 100 ? (
              <p className="text-xs text-text-tertiary">
                Appointment count is capped at the 100 most recent in this
                preview; the merge itself moves every appointment.
              </p>
            ) : null}
          </div>

          <Field
            id="merge-confirm"
            label={`Type ${keeperDetail.client.firstName} to confirm the merge`}
            required
          >
            <Input
              id="merge-confirm"
              value={typed}
              autoComplete="off"
              data-testid="merge-confirm-input"
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>

          <div>
            <Button
              type="button"
              variant="danger"
              loading={busy}
              disabled={!canDelete || !typedMatches}
              data-testid="merge-btn"
              onClick={() => void merge()}
            >
              Merge into {keeperName}
            </Button>
          </div>
        </div>
      ) : keeper && loser && !loadingDetails ? (
        <p className="text-sm text-text-secondary">
          Choose a keeper and a client to merge into it to compare them here.
        </p>
      ) : null}
    </div>
  );
}
