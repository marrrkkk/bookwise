'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { ListRow } from '@/components/ui/list-row';
import { Textarea } from '@/components/ui/textarea';
import type { ActionResult } from '@/lib/actions/result';
import type { CategoryRecord } from '../catalog-types';

// Categories manager (inventory /app/services/categories,
// compact list): inline create/edit, up/down reorder persisted
// as the full active order, archive behind a confirm. Archived
// categories list muted at the bottom (no restore action exists
// for categories).

export interface CategoriesManagerProps {
  categories: CategoryRecord[];
  canWrite: boolean;
  createCategoryAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ categoryId: string }>>;
  updateCategoryAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ categoryId: string }>>;
  archiveCategoryAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ categoryId: string }>>;
  reorderCategoriesAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ orderedIds: string[] }>>;
}

export function CategoriesManager({
  categories,
  canWrite,
  createCategoryAction,
  updateCategoryAction,
  archiveCategoryAction,
  reorderCategoriesAction,
}: CategoriesManagerProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [adding, setAdding] = useState(false);
  const [archiving, setArchiving] = useState<CategoryRecord | null>(null);

  const active = categories.filter((c) => !c.archivedAt);
  const archived = categories.filter((c) => c.archivedAt);

  function run(action: () => Promise<ActionResult<unknown>>, done: string) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice(done);
      router.refresh();
    });
  }

  function move(category: CategoryRecord, direction: -1 | 1) {
    const index = active.findIndex((c) => c.id === category.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= active.length) {
      return;
    }
    const next = [...active];
    const [moved] = next.splice(index, 1);
    if (!moved) {
      return;
    }
    next.splice(target, 0, moved);
    run(
      () =>
        reorderCategoriesAction({
          orderedIds: next.map((c) => c.id),
        }),
      'Category order saved.',
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
        {active.map((category, index) => (
          <div key={category.id} className="flex flex-col">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <ListRow
                  primary={category.name}
                  secondary={category.description ?? undefined}
                  chevron={false}
                />
              </div>
              {canWrite ? (
                <div className="flex shrink-0 items-center gap-1 pr-2">
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Move ${category.name} up`}
                    disabled={pending || index === 0}
                    onClick={() => move(category, -1)}
                  >
                    <ChevronUp
                      aria-hidden="true"
                      size={16}
                      strokeWidth={1.75}
                    />
                  </IconButton>
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Move ${category.name} down`}
                    disabled={pending || index === active.length - 1}
                    onClick={() => move(category, 1)}
                  >
                    <ChevronDown
                      aria-hidden="true"
                      size={16}
                      strokeWidth={1.75}
                    />
                  </IconButton>
                </div>
              ) : null}
            </div>
            {canWrite ? (
              <div className="flex gap-2 px-4 pb-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (editingId === category.id) {
                      setEditingId(null);
                    } else {
                      setEditingId(category.id);
                      setEditName(category.name);
                      setEditDescription(category.description ?? '');
                    }
                  }}
                >
                  {editingId === category.id ? 'Close' : 'Edit'}
                </Button>
                <Button
                  type="button"
                  variant="danger-ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setArchiving(category)}
                >
                  Archive
                </Button>
              </div>
            ) : null}
            {editingId === category.id ? (
              <div className="flex flex-col gap-4 border-t border-border-subtle px-4 py-4">
                <Field
                  id={`cat-name-${category.id}`}
                  label="Category name"
                  required
                >
                  <Input
                    id={`cat-name-${category.id}`}
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </Field>
                <Field
                  id={`cat-desc-${category.id}`}
                  label="Description (optional)"
                >
                  <Textarea
                    id={`cat-desc-${category.id}`}
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                  />
                </Field>
                <div>
                  <Button
                    type="button"
                    loading={pending}
                    onClick={() => {
                      setEditingId(null);
                      run(
                        () =>
                          updateCategoryAction({
                            categoryId: category.id,
                            name: editName.trim(),
                            description:
                              editDescription.trim() === ''
                                ? null
                                : editDescription.trim(),
                          }),
                        `Category "${editName.trim()}" saved.`,
                      );
                    }}
                  >
                    Save category
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
        {active.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-secondary">
            No categories yet. Categories group services on your booking page —
            add one, or leave services uncategorised.
          </p>
        ) : null}
      </div>

      {archived.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus">
            Archived categories ({archived.length})
          </summary>
          <div className="mt-2 overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {archived.map((category) => (
              <ListRow
                key={category.id}
                primary={
                  <span className="text-text-tertiary">{category.name}</span>
                }
                chevron={false}
              />
            ))}
          </div>
        </details>
      ) : null}

      {canWrite ? (
        adding ? (
          <div className="flex flex-col gap-4 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
            <Field id="cat-new-name" label="Category name" required>
              <Input
                id="cat-new-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </Field>
            <Field id="cat-new-desc" label="Description (optional)">
              <Textarea
                id="cat-new-desc"
                rows={2}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => setAdding(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                loading={pending}
                onClick={() => {
                  const name = newName.trim();
                  setAdding(false);
                  setNewName('');
                  setNewDescription('');
                  run(
                    () =>
                      createCategoryAction({
                        name,
                        description:
                          newDescription.trim() === ''
                            ? null
                            : newDescription.trim(),
                      }),
                    `Category "${name}" added.`,
                  );
                }}
              >
                Add category
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAdding(true)}
            >
              Add a category
            </Button>
          </div>
        )
      ) : null}

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(next) => {
          if (!next) setArchiving(null);
        }}
        title="Archive this category?"
        description={
          archiving
            ? `${archiving.name} will be removed from your booking page grouping. Its services stay, uncategorised.`
            : undefined
        }
        confirmLabel="Archive category"
        cancelLabel="Keep category"
        variant="danger"
        confirmLoading={pending}
        onConfirm={() => {
          if (archiving) {
            const target = archiving;
            setArchiving(null);
            run(
              () => archiveCategoryAction({ categoryId: target.id }),
              `Category "${target.name}" archived.`,
            );
          }
        }}
      />
    </div>
  );
}
