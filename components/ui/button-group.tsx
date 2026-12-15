'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';
import { focusRing } from './focus';

// Button Group (05-components §1.3): segmented single-select
// (radiogroup semantics, arrow-key roving focus — the selected
// segment is the one tab stop, arrows move AND select, APG radio
// pattern) and multi-select (toggle buttons, all tabbable,
// aria-pressed). Options are data, never fetched by the component.

export interface ButtonGroupOption {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

interface ButtonGroupBaseProps {
  options: readonly ButtonGroupOption[];
  /** Required accessible name (the group has no visible label of its own). */
  'aria-label': string;
  disabled?: boolean;
  className?: string;
}

export interface ButtonGroupSingleProps extends ButtonGroupBaseProps {
  multiple?: false;
  value: string | null;
  onChange: (value: string) => void;
}

export interface ButtonGroupMultiProps extends ButtonGroupBaseProps {
  multiple: true;
  value: readonly string[];
  onChange: (value: string[]) => void;
}

export type ButtonGroupProps = ButtonGroupSingleProps | ButtonGroupMultiProps;

export function ButtonGroup(props: ButtonGroupProps) {
  const { options, disabled, className } = props;
  const ariaLabel = props['aria-label'];
  const multiple = props.multiple === true;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const isSelected = (value: string): boolean =>
    multiple
      ? (props.value as readonly string[]).includes(value)
      : props.value === value;

  function handleSelect(value: string) {
    if (multiple) {
      const current = props.value as readonly string[];
      (props.onChange as (v: string[]) => void)(
        current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value],
      );
    } else {
      (props.onChange as (v: string) => void)(value);
    }
  }

  function handleSingleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    // Radio-group arrows: move focus and selection together,
    // skipping disabled segments; Home/End jump to the ends.
    const enabled = options
      .map((option, i) => ({ option, i }))
      .filter(({ option }) => !option.disabled && !disabled);
    if (enabled.length === 0) {
      return;
    }
    let target: number | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      target = enabled.find(({ i }) => i > index)?.i ?? enabled[0]?.i;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      target =
        [...enabled].reverse().find(({ i }) => i < index)?.i ??
        enabled[enabled.length - 1]?.i;
    } else if (event.key === 'Home') {
      target = enabled[0]?.i;
    } else if (event.key === 'End') {
      target = enabled[enabled.length - 1]?.i;
    } else {
      return;
    }
    event.preventDefault();
    const option = options[target as number];
    if (option) {
      handleSelect(option.value);
      refs.current[target as number]?.focus();
    }
  }

  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-md border border-border-default bg-bg-surface p-0.5',
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = isSelected(option.value);
        // Single-select: exactly one tab stop — the selected enabled
        // segment, or the first enabled segment when none selected.
        const selectedEnabledIndex = options.findIndex(
          (o) => !o.disabled && isSelected(o.value),
        );
        const firstEnabledIndex = options.findIndex((o) => !o.disabled);
        const rovingIndex =
          selectedEnabledIndex === -1
            ? firstEnabledIndex
            : selectedEnabledIndex;
        const tabIndex = multiple ? 0 : index === rovingIndex ? 0 : -1;
        return (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role={multiple ? undefined : 'radio'}
            aria-checked={multiple ? undefined : selected}
            aria-pressed={multiple ? selected : undefined}
            aria-disabled={option.disabled || undefined}
            disabled={disabled || option.disabled}
            tabIndex={disabled ? -1 : tabIndex}
            onClick={() => handleSelect(option.value)}
            onKeyDown={
              multiple
                ? undefined
                : (event) => handleSingleKeyDown(event, index)
            }
            className={cn(
              `inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-120 ease-out disabled:cursor-not-allowed disabled:text-text-disabled ${focusRing}`,
              selected
                ? 'bg-bg-selected text-text-primary'
                : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
