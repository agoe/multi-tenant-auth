// Searchable single and grouped multi-select: Preline's HSSelect behind a typed React wrapper.
// React renders only an empty host; the <select> and everything HSSelect builds around it are
// created here, outside React's tree, because the plugin moves and rewrites that DOM.
import { useEffect, useId, useRef } from "react";
import { HSSelect, usePreline } from "./preline.ts";

export interface SelectOption {
  value: string;
  label: string;
  /** Options with a group are shown under that group's title, and search also matches it. */
  group?: string;
  description?: string;
}

interface Common {
  label: string;
  /** Fixed per mount: give the component a new key to change the options. */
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

/** Searchable single select, or grouped searchable multi-select with tags (multiple). */
export function Select(props: Props) {
  const { label, options, error, placeholder } = props;
  const generated = useId();
  const inputId = props.id ?? `${generated}-input`;
  const id = inputId.replace(/-input$/, "");
  const instance = useRef<HSSelect | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;

  usePreline(() => {
    const select = document.createElement("select");
    select.multiple = !!props.multiple;
    select.hidden = true;
    if (!props.multiple) select.append(new Option("", ""));
    const groups = new Map<string, HTMLOptGroupElement>();
    for (const o of options) {
      let group: HTMLElement | undefined = o.group === undefined ? select : groups.get(o.group);
      if (!group) {
        const created = document.createElement("optgroup");
        created.label = o.group!;
        groups.set(o.group!, created);
        select.append(created);
        group = created;
      }
      const option = new Option(o.label, o.value);
      // HSSelect searches the option text and its description, not the group: the group goes into
      // the description so "Key Acc" finds the Key Accounts team, as in variant A.
      const description = [o.group, o.description].filter(Boolean).join(" · ");
      option.dataset.hsSelectOption = JSON.stringify({ description });
      group.append(option);
    }
    const values = props.multiple ? props.value : [props.value];
    for (const option of select.options) option.selected = values.includes(option.value);
    host.current!.append(select);
    const instance = new HSSelect(select, {
      placeholder,
      hasSearch: true,
      searchPlaceholder: placeholder,
      mode: props.multiple ? "tags" : "default",
      toggleTag: "<button type=\"button\" data-hs-select-toggle></button>",
      toggleClasses: "input w-full justify-start",
      // Multi: the tags and the search input share one field box, as in a native input.
      wrapperClasses: props.multiple ? "relative input w-full h-auto min-h-10 flex flex-wrap items-center gap-1 py-1" : "relative",
      tagsInputId: inputId,
      tagsInputClasses: "grow outline-none",
      tagsItemTemplate:
        '<div class="badge badge-primary gap-1"><span data-icon></span><span data-title></span><button type="button" data-remove class="cursor-pointer">✕</button></div>',
      dropdownClasses: "absolute z-50 mt-1 w-full max-h-72 overflow-auto rounded-box bg-base-100 p-2 shadow",
      // The option's description holds its group (for the search, see above): heard, not shown twice.
      optionClasses: "cursor-pointer rounded px-3 py-1.5 hs-selected:bg-primary/10 hs-select-option-highlighted:bg-base-200 [&>div]:sr-only",
      optgroupClasses: "px-3 pt-2 text-xs font-semibold text-base-content/80",
      searchClasses: props.multiple ? "grow min-w-24 bg-transparent outline-none" : "input input-sm w-full mb-1",
      // Single select: the toggle button gets inputId (patchAria), the search field in the popup this one.
      searchId: props.multiple ? inputId : `${inputId}-search`,
      dropdownSpace: 4,
      dropdownPlacement: null,
      dropdownVerticalFixedPlacement: null,
      dropdownScope: "parent",
    });
    return { select, instance, destroy: () => (instance.destroy(), select.remove()) };
  }, ({ select, instance: created }) => {
    instance.current = created;
    const unpatch = patchAria(select, label, inputId, !!props.multiple);
    const unkeys = patchSearchKeys(select);
    const onChange = () => {
      const p = latest.current;
      const chosen = [...select.selectedOptions].map((o) => o.value).filter(Boolean);
      if (p.multiple) p.onChange(chosen);
      else p.onChange(chosen[0] ?? "");
    };
    select.addEventListener("change", onChange);
    return () => {
      instance.current = null;
      unpatch();
      unkeys();
      select.removeEventListener("change", onChange);
    };
  });
  // The plugin owns the DOM after the first render; options and mode are fixed per mount.

  // A value set from outside (form reset, Undo) is pushed into the plugin.
  const value = props.multiple ? props.value.join("\u0000") : props.value;
  useEffect(() => {
    const select = instance.current;
    if (!select) return;
    const current = (select as unknown as { value: string | string[] }).value;
    const now = Array.isArray(current) ? current.join("\u0000") : (current ?? "");
    if (now !== value) select.setValue(props.multiple ? props.value : props.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- value is the joined props.value
  }, [value]);

  // aria-invalid and the error link follow the error prop.
  useEffect(() => {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (error) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", `${id}-error`);
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  }, [error, inputId, id]);

  return (
    <div className="fieldset">
      <label htmlFor={inputId} className="fieldset-legend">
        {label}
      </label>
      <div ref={host} />
      {error && (
        <p id={`${id}-error`} className="label text-error">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * HSSelect renders a listbox <div> with plain <div> options: no option role, no aria-selected,
 * no combobox role on the input, no aria-expanded or aria-controls, and the tags input is taken
 * out of the tab order (tabindex="-1"). Patched here after every change the plugin makes.
 */
function patchAria(select: HTMLSelectElement, label: string, inputId: string, multiple: boolean) {
  const wrapper = select.closest<HTMLElement>(".hs-select")!;
  const dropdown = wrapper.querySelector<HTMLElement>("[data-hs-select-dropdown]")!;
  const toggle = wrapper.querySelector<HTMLElement>("[data-hs-select-toggle]");
  const input = wrapper.querySelector<HTMLInputElement>(`#${CSS.escape(multiple ? inputId : `${inputId}-search`)}`);
  if (toggle && !multiple) toggle.id = inputId;
  dropdown.id = `${inputId}-list`;
  dropdown.setAttribute("aria-label", label);
  if (multiple) dropdown.setAttribute("aria-multiselectable", "true");
  const sync = () => {
    observer.disconnect();
    const open = !dropdown.classList.contains("hidden");
    for (const el of dropdown.querySelectorAll<HTMLElement>(":scope > [data-value]")) {
      el.setAttribute("role", "option");
      el.setAttribute("aria-selected", String(el.classList.contains("selected")));
      // Preline numbers the options' tabindex from 1, which puts them ahead of the page in Tab order.
      el.setAttribute("tabindex", "-1");
    }
    for (const el of dropdown.querySelectorAll<HTMLElement>(":scope > [data-optgroup]")) el.setAttribute("role", "presentation");
    // Preline's default tag has a "X" span that only reacts to clicks; the template above makes it a
    // button, named here.
    for (const remove of wrapper.querySelectorAll<HTMLElement>("[data-remove]")) {
      const title = remove.parentElement?.querySelector("[data-title]")?.textContent ?? "";
      remove.setAttribute("aria-label", `Remove ${title}`);
    }
    if (input) {
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-controls", dropdown.id);
      input.setAttribute("aria-expanded", String(open));
      if (multiple) input.removeAttribute("tabindex");
    }
    if (toggle && !multiple) {
      toggle.setAttribute("role", "combobox");
      toggle.removeAttribute("aria-label");
      toggle.setAttribute("aria-haspopup", "listbox");
      toggle.setAttribute("aria-controls", dropdown.id);
      toggle.setAttribute("aria-expanded", String(open));
      // The search field inside the popup is a separate, named search box.
      input?.setAttribute("role", "searchbox");
      input?.setAttribute("aria-label", label);
      input?.removeAttribute("aria-expanded");
    }
    observer.observe(wrapper, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  };
  const observer = new MutationObserver(sync);
  sync();
  return () => observer.disconnect();
}

/**
 * In the search field, HSSelect's ArrowDown goes to the popup's first child that is not hidden:
 * the search field's own wrapper, so focus stayed in the field and Enter then chose nothing. In the
 * tags input (multi-select), ArrowDown did nothing.
 * Here ArrowDown moves to the first visible option; from there Preline's keys work.
 */
function patchSearchKeys(select: HTMLSelectElement) {
  const wrapper = select.closest<HTMLElement>(".hs-select")!;
  const dropdown = wrapper.querySelector<HTMLElement>("[data-hs-select-dropdown]")!;
  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.key !== "ArrowDown" || target.tagName !== "INPUT" || dropdown.classList.contains("hidden")) return;
    const first = dropdown.querySelector<HTMLElement>(":scope > [data-value]:not([data-value=\"\"]):not(.hidden):not(.disabled)");
    if (!first) return;
    e.preventDefault();
    e.stopPropagation();
    dropdown.querySelector(".hs-select-option-highlighted")?.classList.remove("hs-select-option-highlighted");
    first.classList.add("hs-select-option-highlighted");
    first.focus();
  };
  wrapper.addEventListener("keydown", onKeyDown, true);
  return () => wrapper.removeEventListener("keydown", onKeyDown, true);
}
