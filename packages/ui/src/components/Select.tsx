// Searchable single select, and grouped searchable multi-select with chips, on Base UI's Combobox.
// Base UI provides the combobox/listbox semantics, keyboard handling and touch behaviour; this
// file only maps our string values to option objects and styles the parts with theme classes.
import { useId, useMemo } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Icon } from "./Icon.tsx";

export interface SelectOption {
  value: string;
  label: string;
  /** Options with a group are shown under that group's title, and search also matches it. */
  group?: string;
  description?: string;
}

interface Common {
  label: string;
  options: SelectOption[];
  error?: string;
  placeholder?: string;
  onBlur?: () => void;
  /** The id of the field users type into; the error summary moves focus there. Default: generated. */
  id?: string;
  disabled?: boolean;
}
type Props =
  | (Common & { multiple?: false; value: string; onChange: (value: string) => void })
  | (Common & { multiple: true; value: string[]; onChange: (value: string[]) => void });

export type SelectProps = Props;

interface Group {
  value: string;
  items: SelectOption[];
}

const sameOption = (a: SelectOption, b: SelectOption) => a.value === b.value;

/** Matches the label, the group title and the description, case- and accent-insensitively. */
function matches(option: SelectOption, query: string): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  return fold(`${option.label} ${option.group ?? ""} ${option.description ?? ""}`).includes(q);
}
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();

/** Searchable single select, or grouped searchable multi-select with chips (multiple). */
export function Select(props: Props) {
  const { label, options, error, placeholder, disabled } = props;
  const generated = useId();
  const inputId = props.id ?? `${generated}-input`;
  const errorId = `${inputId}-error`;

  const grouped = options.some((o) => o.group !== undefined);
  const items = useMemo<SelectOption[] | Group[]>(() => {
    if (!grouped) return options;
    const groups = new Map<string, SelectOption[]>();
    for (const o of options) {
      const key = o.group ?? "";
      groups.set(key, [...(groups.get(key) ?? []), o]);
    }
    return [...groups].map(([value, items]) => ({ value, items }));
  }, [options, grouped]);
  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o])), [options]);

  const invalid = error
    ? { "aria-invalid": true as const, "aria-describedby": errorId }
    : {};
  const inputClass =
    "min-w-16 flex-1 border-0 bg-transparent p-0 text-base outline-none placeholder:text-base-content/60 sm:text-sm";

  const option = (o: SelectOption) => (
    <Combobox.Item
      key={o.value}
      value={o}
      className="grid cursor-default grid-cols-[1rem_1fr] items-start gap-2 rounded-field px-2 py-2 text-sm outline-none select-none data-[highlighted]:bg-base-200"
    >
      <Combobox.ItemIndicator className="col-start-1 mt-0.5 text-primary">
        <span aria-hidden="true">✓</span>
      </Combobox.ItemIndicator>
      <span className="col-start-2 flex flex-col">
        <span>{o.label}</span>
        {o.description && <span className="text-xs text-base-content/70">{o.description}</span>}
      </span>
    </Combobox.Item>
  );

  const popup = (
    <Combobox.Portal>
      <Combobox.Positioner className="z-[90] outline-none" sideOffset={4}>
        <Combobox.Popup className="max-h-[min(var(--available-height),22rem)] w-[var(--anchor-width)] max-w-[var(--available-width)] overflow-y-auto overscroll-contain rounded-box border border-base-300 bg-base-100 p-1 text-base-content shadow-lg">
          <Combobox.Empty>
            <p className="px-2 py-3 text-sm text-base-content/70">No matches</p>
          </Combobox.Empty>
          <Combobox.List aria-label={label}>
            {grouped
              ? (group: Group) => (
                  <Combobox.Group key={group.value} items={group.items} className="pb-1 last:pb-0">
                    <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-semibold text-base-content/70 select-none">
                      {group.value}
                    </Combobox.GroupLabel>
                    <Combobox.Collection>{(o: SelectOption) => option(o)}</Combobox.Collection>
                  </Combobox.Group>
                )
              : (o: SelectOption) => option(o)}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );

  const groupClass = `input flex h-auto min-h-10 w-full flex-wrap items-center gap-1 py-1 ${error ? "input-error" : ""}`;

  return (
    <div className="fieldset">
      <label htmlFor={inputId} className="fieldset-legend">
        {label}
      </label>
      {props.multiple ? (
        <Combobox.Root<SelectOption, true>
          multiple
          items={items as SelectOption[]}
          value={props.value.map((v) => byValue.get(v)).filter((o): o is SelectOption => !!o)}
          onValueChange={(next) => props.onChange((next ?? []).map((o) => o.value))}
          isItemEqualToValue={sameOption}
          filter={matches}
          disabled={disabled}
        >
          <Combobox.InputGroup className={groupClass}>
            <Combobox.Value>
              {(value: SelectOption[]) => (
                <Combobox.Chips className="flex w-full flex-wrap items-center gap-1" aria-label={value.length ? `Selected ${label}` : undefined}>
                  {value.map((o) => (
                    <Combobox.Chip key={o.value} className="badge badge-neutral badge-soft gap-1 outline-none data-[highlighted]:badge-primary" aria-label={o.label}>
                      {o.label}
                      <Combobox.ChipRemove className="cursor-pointer leading-none" aria-label={`Remove ${o.label}`}>
                        <Icon name="close" className="size-[0.9em]" />
                      </Combobox.ChipRemove>
                    </Combobox.Chip>
                  ))}
                  <Combobox.Input
                    id={inputId}
                    placeholder={value.length ? "" : placeholder}
                    onBlur={props.onBlur}
                    className={inputClass}
                    {...invalid}
                  />
                </Combobox.Chips>
              )}
            </Combobox.Value>
          </Combobox.InputGroup>
          {popup}
        </Combobox.Root>
      ) : (
        <Combobox.Root<SelectOption>
          items={items as SelectOption[]}
          value={byValue.get(props.value) ?? null}
          onValueChange={(next) => props.onChange(next?.value ?? "")}
          isItemEqualToValue={sameOption}
          filter={matches}
          disabled={disabled}
        >
          <Combobox.InputGroup className={groupClass}>
            <Combobox.Input id={inputId} placeholder={placeholder} onBlur={props.onBlur} className={inputClass} {...invalid} />
            <Combobox.Clear className="btn btn-ghost btn-xs btn-square" aria-label={`Clear ${label}`}>
              <Icon name="close" className="size-[0.9em]" />
            </Combobox.Clear>
            <Combobox.Trigger className="btn btn-ghost btn-xs btn-square" aria-label={`Show ${label} options`}>
              <Icon name="sortDescending" />
            </Combobox.Trigger>
          </Combobox.InputGroup>
          {popup}
        </Combobox.Root>
      )}
      {error && (
        <p id={errorId} className="label text-error">
          {error}
        </p>
      )}
    </div>
  );
}
