// Searchable single and multi-select with grouped options: the WAI-ARIA combobox pattern
// (editable input, listbox popup, aria-activedescendant), written by us.
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Option } from "@spike/shared";
import { useAnchoredPosition, usePopover } from "./popover.ts";

interface Common {
  label: string;
  options: Option[];
  error?: string;
  placeholder?: string;
  onBlur?: () => void;
  name?: string;
}
type Props =
  | (Common & { multiple?: false; value: string; onChange: (value: string) => void })
  | (Common & { multiple: true; value: string[]; onChange: (value: string[]) => void });

export function Combobox(props: Props) {
  const { label, options, error, placeholder, onBlur } = props;
  const id = useId();
  const listId = `${id}-list`;
  const errorId = `${id}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = props.multiple ? props.value : props.value ? [props.value] : [];
  const selectedSingle = !props.multiple ? options.find((o) => o.value === props.value) : undefined;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.group.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const groups = useMemo(() => {
    const map = new Map<string, Option[]>();
    for (const o of filtered) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map];
  }, [filtered]);

  const style = useAnchoredPosition(wrapRef, open);
  usePopover(listRef, open);

  const optionId = (o: Option) => `${id}-opt-${o.value}`;
  const activeOption = open ? filtered[Math.min(active, filtered.length - 1)] : undefined;

  function choose(o: Option) {
    if (props.multiple) {
      props.onChange(props.value.includes(o.value) ? props.value.filter((v) => v !== o.value) : [...props.value, o.value]);
      setQuery("");
    } else {
      props.onChange(o.value);
      setQuery("");
      setOpen(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) setOpen(true);
        else setActive((a) => Math.min(a + 1, filtered.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => Math.max(a - 1, 0));
        break;
      case "Home":
      case "End":
        if (open) {
          e.preventDefault();
          setActive(e.key === "Home" ? 0 : filtered.length - 1);
        }
        break;
      case "Enter":
        if (open && activeOption) {
          e.preventDefault();
          choose(activeOption);
        }
        break;
      case "Escape":
        // Close the list only; the surrounding dialog must not see this Escape.
        if (open || query) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          setQuery("");
        }
        break;
      case "Backspace":
        if (props.multiple && !query && props.value.length) props.onChange(props.value.slice(0, -1));
        break;
    }
  }

  return (
    <div className="fieldset">
      <label className="fieldset-legend" htmlFor={id}>
        {label}
      </label>
      {props.multiple && props.value.length > 0 && (
        <ul className="flex flex-wrap gap-1 mb-1" aria-label={`${label}: selected`}>
          {props.value.map((v) => {
            const o = options.find((x) => x.value === v);
            return (
              <li key={v}>
                <button type="button" className="badge badge-primary gap-1" onClick={() => choose(o ?? { value: v, label: v, group: "" })}>
                  {o?.label ?? v}
                  <span aria-hidden="true">×</span>
                  <span className="sr-only">(remove)</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div ref={wrapRef} className={`input w-full ${error ? "input-error" : ""}`}>
        <input
          ref={inputRef}
          id={id}
          name={props.name}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOption ? optionId(activeOption) : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          className="grow"
          placeholder={placeholder}
          value={open || query ? query : (selectedSingle?.label ?? "")}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setOpen(false);
            setQuery("");
            onBlur?.();
          }}
        />
        <span aria-hidden="true">▾</span>
      </div>
      <ul
        ref={listRef}
        id={listId}
        popover="manual"
        role="listbox"
        aria-label={label}
        aria-multiselectable={props.multiple || undefined}
        className="menu bg-base-100 rounded-box shadow-lg max-h-72 overflow-y-auto flex-nowrap p-1"
        style={style}
      >
        {groups.length === 0 && <li className="p-2 text-base-content/60">No matches</li>}
        {groups.map(([group, items]) => (
          <li key={group} role="group" aria-labelledby={`${id}-g-${group}`}>
            <span id={`${id}-g-${group}`} role="presentation" className="menu-title">
              {group}
            </span>
            <ul role="presentation">
              {items.map((o) => {
                const isActive = o === activeOption;
                const isSelected = selected.includes(o.value);
                return (
                  <li
                    key={o.value}
                    id={optionId(o)}
                    role="option"
                    aria-selected={isSelected}
                    className={`rounded px-2 py-1 cursor-pointer ${isActive ? "bg-base-300" : ""}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    <span className="flex items-center gap-2">
                      {props.multiple && <span aria-hidden="true">{isSelected ? "☑" : "☐"}</span>}
                      <span>
                        {o.label}
                        {o.description && <span className="block text-xs text-base-content/60">{o.description}</span>}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {error && (
        <p id={errorId} className="label text-error">
          {error}
        </p>
      )}
    </div>
  );
}
