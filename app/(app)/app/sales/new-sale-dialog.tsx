'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { searchClientsAction } from '@/lib/actions/appointments';
import { openWalkInVisitAction } from '@/lib/actions/sales';

// New sale (workflow §4.1): client picker (client search reused from
// the appointment composer path), then an empty walk-in visit the
// checkout page fills with lines. The visit opens with no lines; the
// server persists them incrementally from checkout.
interface ClientHit {
  id: string;
  firstName: string;
  lastName: string | null;
}

export function NewSaleDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClientHit[]>([]);
  const [selected, setSelected] = useState<ClientHit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || query.trim() === '') {
      setResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const result = await searchClientsAction({ query: query.trim() });
        if (cancelled) return;
        if (result.ok) {
          setResults(
            (result.data.clients as ClientHit[]).map((client) => ({
              id: client.id,
              firstName: client.firstName,
              lastName: client.lastName,
            })),
          );
        } else {
          setError(result.message);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  async function startSale() {
    if (!selected) return;
    setError(null);
    setBusy(true);
    const result = await openWalkInVisitAction({
      clientId: selected.id,
      lines: [],
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setOpen(false);
    router.push(`/app/sales/${result.data.visitId}`);
  }

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        New sale
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setError(null);
            setSelected(null);
            setQuery('');
          }
        }}
      >
        <DialogContent size="sm" hideClose>
          <DialogHeader
            title="New sale"
            description="Choose a client, then add the items at checkout."
          />
          <Field id="new-sale-client" label="Client">
            <Input
              type="search"
              autoComplete="off"
              placeholder="Search clients"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected(null);
              }}
            />
          </Field>
          {results.length > 0 ? (
            <ul className="flex flex-col gap-1" aria-label="Matching clients">
              {results.map((client) => (
                <li key={client.id}>
                  <Button
                    type="button"
                    variant={
                      selected?.id === client.id ? 'primary' : 'secondary'
                    }
                    className="w-full justify-start"
                    onClick={() => setSelected(client)}
                  >
                    {client.firstName}
                    {client.lastName ? ` ${client.lastName}` : ''}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {selected ? (
            <p className="text-sm text-text-secondary">
              Starting a sale for {selected.firstName}
              {selected.lastName ? ` ${selected.lastName}` : ''}.
            </p>
          ) : null}
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
            >
              Never mind
            </Button>
            <Button
              type="button"
              disabled={!selected || busy}
              loading={busy}
              onClick={() => void startSale()}
            >
              Start sale
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
