'use client';

import { ChevronDown, Search, X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { cn } from './cn';
import { TagChip } from './tag-chip';

// Combobox (05-components §1 row 2.4): single / multi / async /
// create-new. Hand-rolled ARIA listbox (activedescendant pattern):
// the text input keeps focus, aria-expanded/controls point at the
// listbox, aria-activedescendant names the active option, and
// ArrowUp/Down/Home/End/Enter/Esc are handled on the input.
// Options arrive via `options` (client-filtered, case-insensitive
// substring on label) or `loadOptions(query)` (async; results are
// NOT re-filtered client-side — the loader owns matching).
// `creatable` adds a "Create “query”" pseudo-option when the typed
// text matches no label exactly; onCreate resolves it to an option
// (a ComboboxOption, its value string, or a promise of either; with
// no onCreate the typed label itself becomes {value: label}).
// Field-compatible: id / aria-invalid / aria-describedby pass
// through like Input/Select, `invalid` paints the danger border.
// Multi selections render as removable TagChips above the input;
// labels for loaded values are cached so chips survive option
// reloads. Components never fetch — loadOptions is caller data.

export interface ComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
}

type CreateResult = ComboboxOption | string;

interface ComboboxSingleProps {
  multiple?: false;
  value: string | null;
  onChange: (value: string | null) => void;
}

interface ComboboxMultiProps {
  multiple: true;
  value: readonly string[];
  onChange: (value: string[]) => void;
}

export interface ComboboxPropsBase {
  id?: string;
  options?: readonly ComboboxOption[];
  loadOptions?: (query: string) => Promise<readonly ComboboxOption[]>;
  creatable?: boolean;
  onCreate?: (label: string) => CreateResult | Promise<CreateResult>;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  className?: string;
}

export type ComboboxProps = (ComboboxSingleProps | ComboboxMultiProps) &
  ComboboxPropsBase;

const CREATE_VALUE = '__create__';

export const Combobox = forwardRef<HTMLInputElement, ComboboxProps>(
  function Combobox(props, ref) {
    const {
      id,
      options,
      loadOptions,
      creatable,
      onCreate,
      placeholder,
      invalid,
      disabled,
      'aria-label': ariaLabel,
      'aria-describedby': ariaDescribedBy,
      'aria-invalid': ariaInvalid,
      className,
    } = props;
    const multiple = props.multiple === true;
    const isInvalid =
      Boolean(invalid) || ariaInvalid === true || ariaInvalid === 'true';

    const generatedId = useId();
    const inputId = id ?? generatedId;
    const listboxId = `${inputId}-listbox`;
    const optionId = (index: number) => `${inputId}-option-${index}`;

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeIndex, setActiveIndex] = useState(-1);
    const [asyncOptions, setAsyncOptions] = useState<readonly ComboboxOption[]>(
      [],
    );
    const [loading, setLoading] = useState(false);
    // value -> label cache so selected labels survive reloads.
    const labelCache = useRef(new Map<string, string>());
    const loadSeq = useRef(0);

    const selectedValues: readonly string[] = multiple
      ? props.value
      : props.value
        ? [props.value]
        : [];

    const singleValue: string | null = multiple
      ? null
      : (props.value as string | null);

    // Selected label for single mode (drives the resting input text).
    const selectedLabel = useMemo(() => {
      if (multiple || !singleValue) {
        return '';
      }
      const fromOptions = options?.find((o) => o.value === singleValue);
      return fromOptions?.label ?? labelCache.current.get(singleValue) ?? '';
      // labelCache is a ref read; re-run when value/options change.
    }, [multiple, singleValue, options]);

    // ---- option source -------------------------------------------------
    const filtered = useMemo<readonly ComboboxOption[]>(() => {
      const source = loadOptions ? asyncOptions : (options ?? []);
      const q = query.trim().toLowerCase();
      // Async results are trusted as-is (the loader owns matching);
      // sync options are substring-filtered here.
      const matched =
        loadOptions || !q
          ? [...source]
          : source.filter((o) => o.label.toLowerCase().includes(q));
      // Cache every label we have ever seen for this value.
      for (const o of source) {
        labelCache.current.set(o.value, o.label);
      }
      if (multiple) {
        return matched.filter((o) => !selectedValues.includes(o.value));
      }
      return matched;
    }, [options, loadOptions, asyncOptions, query, multiple, selectedValues]);

    const hasExactMatch = useMemo(
      () =>
        filtered.some(
          (o) => o.label.toLowerCase() === query.trim().toLowerCase(),
        ),
      [filtered, query],
    );

    const createOption: ComboboxOption | null =
      creatable && query.trim() && !hasExactMatch
        ? { value: CREATE_VALUE, label: `Create “${query.trim()}”` }
        : null;

    const displayOptions: readonly ComboboxOption[] = createOption
      ? [...filtered, createOption]
      : filtered;

    // ---- async loading ---------------------------------------------------
    useEffect(() => {
      if (!loadOptions || !open) {
        return;
      }
      const seq = ++loadSeq.current;
      setLoading(true);
      let cancelled = false;
      // Debounce: typing fires one load per pause, not per keystroke.
      const timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        loadOptions(query).then(
          (loaded) => {
            if (cancelled || seq !== loadSeq.current) {
              return;
            }
            setAsyncOptions(loaded);
            setLoading(false);
          },
          () => {
            if (!cancelled && seq === loadSeq.current) {
              setLoading(false);
            }
          },
        );
      }, 150);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [loadOptions, open, query]);

    // Active index tracks the visible list: reset on query change.
    useEffect(() => {
      setActiveIndex(-1);
    }, [query]);

    function selectOption(option: ComboboxOption) {
      if (option.disabled) {
        return;
      }
      if (option.value === CREATE_VALUE) {
        void resolveCreate(query.trim());
        return;
      }
      labelCache.current.set(option.value, option.label);
      if (multiple) {
        (props.onChange as ComboboxMultiProps['onChange'])([
          ...selectedValues,
          option.value,
        ]);
        setQuery('');
        setActiveIndex(-1);
        // Stay open for the next pick.
      } else {
        (props.onChange as ComboboxSingleProps['onChange'])(option.value);
        setQuery(option.label);
        setOpen(false);
        setActiveIndex(-1);
      }
    }

    async function resolveCreate(label: string) {
      let created: CreateResult = label;
      if (onCreate) {
        created = await onCreate(label);
      }
      const option: ComboboxOption =
        typeof created === 'string'
          ? { value: created, label: created }
          : created;
      labelCache.current.set(option.value, option.label);
      if (multiple) {
        if (!selectedValues.includes(option.value)) {
          (props.onChange as ComboboxMultiProps['onChange'])([
            ...selectedValues,
            option.value,
          ]);
        }
        setQuery('');
      } else {
        (props.onChange as ComboboxSingleProps['onChange'])(option.value);
        setQuery(option.label);
        setOpen(false);
      }
      setActiveIndex(-1);
    }

    function removeValue(value: string) {
      if (multiple) {
        (props.onChange as ComboboxMultiProps['onChange'])(
          selectedValues.filter((v) => v !== value),
        );
      }
    }

    function moveActive(delta: 1 | -1) {
      if (displayOptions.length === 0) {
        return;
      }
      setActiveIndex((current) => {
        let next = current + delta;
        // Skip disabled options; clamp at both ends (no wrap).
        while (next >= 0 && next < displayOptions.length) {
          if (!displayOptions[next]?.disabled) {
            return next;
          }
          next += delta;
        }
        return Math.max(0, Math.min(current, displayOptions.length - 1));
      });
    }

    function jumpActive(toEnd: boolean) {
      if (displayOptions.length === 0) {
        return;
      }
      if (toEnd) {
        for (let i = displayOptions.length - 1; i >= 0; i -= 1) {
          if (!displayOptions[i]?.disabled) {
            setActiveIndex(i);
            return;
          }
        }
      } else {
        for (let i = 0; i < displayOptions.length; i += 1) {
          if (!displayOptions[i]?.disabled) {
            setActiveIndex(i);
            return;
          }
        }
      }
    }

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      if (disabled) {
        return;
      }
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          setOpen(true);
          moveActive(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          if (open) {
            moveActive(-1);
          } else {
            setOpen(true);
          }
          break;
        case 'Home':
          if (open) {
            event.preventDefault();
            jumpActive(false);
          }
          break;
        case 'End':
          if (open) {
            event.preventDefault();
            jumpActive(true);
          }
          break;
        case 'Enter': {
          if (open && activeIndex >= 0) {
            const option = displayOptions[activeIndex];
            if (option) {
              event.preventDefault();
              selectOption(option);
            }
          }
          break;
        }
        case 'Escape':
          if (open) {
            event.preventDefault();
            setOpen(false);
            setActiveIndex(-1);
          }
          break;
        case 'Backspace':
          // Multi: Backspace on an empty query removes the last chip.
          if (multiple && query === '' && selectedValues.length > 0) {
            removeValue(selectedValues[selectedValues.length - 1] as string);
          }
          break;
        default:
          break;
      }
    }

    function handleBlur(_event: FocusEvent<HTMLInputElement>) {
      setOpen(false);
      setActiveIndex(-1);
      if (!multiple) {
        // Revert free text to the selected label (or clear it).
        setQuery(selectedLabel);
      }
    }

    const inputText = multiple ? query : open ? query : selectedLabel;
    const showListbox = open && !disabled;

    return (
      <div className={cn('flex w-full flex-col gap-2', className)}>
        {multiple && selectedValues.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {selectedValues.map((value) => (
              <TagChip
                key={value}
                disabled={disabled}
                removeLabel={labelCache.current.get(value) ?? value}
                onRemove={() => removeValue(value)}
              >
                {labelCache.current.get(value) ?? value}
              </TagChip>
            ))}
          </div>
        ) : null}

        <div className="relative w-full">
          <span
            style={{ height: 'var(--control-h, var(--space-8))' }}
            className={cn(
              'flex w-full items-center rounded-sm border bg-bg-input text-text-primary transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-border-focus',
              isInvalid ? 'border-border-danger' : 'border-border-default',
              disabled &&
                'cursor-not-allowed bg-bg-disabled text-text-disabled',
            )}
          >
            <span className="flex items-center pl-3 text-text-secondary">
              <Search
                aria-hidden="true"
                size={16}
                strokeWidth={1.75}
                className="h-4 w-4"
              />
            </span>
            <input
              ref={ref}
              id={inputId}
              type="text"
              role="combobox"
              aria-expanded={showListbox}
              aria-controls={listboxId}
              aria-activedescendant={
                showListbox && activeIndex >= 0
                  ? optionId(activeIndex)
                  : undefined
              }
              aria-autocomplete="list"
              aria-label={ariaLabel}
              aria-describedby={ariaDescribedBy}
              aria-invalid={isInvalid || undefined}
              aria-busy={loading || undefined}
              autoComplete="off"
              disabled={disabled}
              placeholder={placeholder}
              value={multiple ? query : inputText}
              onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
              }}
              onFocus={() => {
                setOpen(true);
                if (!multiple) {
                  setQuery(selectedLabel);
                }
              }}
              onBlur={handleBlur}
              onKeyDown={handleKeyDown}
              className="h-full min-w-0 flex-1 bg-transparent px-2 text-base text-text-primary outline-none placeholder:text-text-tertiary disabled:cursor-not-allowed"
            />
            {!multiple && singleValue && !disabled ? (
              <button
                type="button"
                aria-label="Clear selection"
                // mousedown (not click) so blur doesn't revert first.
                onMouseDown={(event) => {
                  event.preventDefault();
                  (props.onChange as ComboboxSingleProps['onChange'])(null);
                  setQuery('');
                }}
                className="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-text-secondary hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                <X
                  aria-hidden="true"
                  size={16}
                  strokeWidth={1.75}
                  className="h-4 w-4"
                />
              </button>
            ) : null}
            <span
              aria-hidden="true"
              className="pointer-events-none flex items-center pr-3 text-text-tertiary"
            >
              <ChevronDown
                aria-hidden="true"
                size={16}
                strokeWidth={1.75}
                className="h-4 w-4"
              />
            </span>
          </span>

          {showListbox ? (
            <ul
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel ?? 'Options'}
              aria-multiselectable={multiple || undefined}
              className="absolute top-full left-0 z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border-subtle bg-bg-surface-raised py-1 shadow-md"
            >
              {loading ? (
                <li
                  role="option"
                  aria-selected="false"
                  aria-disabled="true"
                  className="px-3 py-2 text-sm text-text-secondary"
                >
                  Loading…
                </li>
              ) : displayOptions.length === 0 ? (
                <li
                  role="option"
                  aria-selected="false"
                  aria-disabled="true"
                  className="px-3 py-2 text-sm text-text-secondary"
                >
                  No results
                </li>
              ) : (
                displayOptions.map((option, index) => {
                  const active = index === activeIndex;
                  const selected = selectedValues.includes(option.value);
                  return (
                    <li
                      key={`${option.value}-${index}`}
                      id={optionId(index)}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={option.disabled || undefined}
                      onMouseEnter={() => {
                        if (!option.disabled) {
                          setActiveIndex(index);
                        }
                      }}
                      onMouseDown={(event) => {
                        // Prevent input blur before selection lands.
                        event.preventDefault();
                        selectOption(option);
                      }}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 px-3 py-2 text-sm',
                        option.disabled
                          ? 'cursor-not-allowed text-text-disabled'
                          : 'text-text-primary',
                        active && !option.disabled && 'bg-bg-hover',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {selected ? (
                        <span className="text-xs font-medium text-text-brand">
                          Selected
                        </span>
                      ) : null}
                    </li>
                  );
                })
              )}
            </ul>
          ) : null}
        </div>
      </div>
    );
  },
);
