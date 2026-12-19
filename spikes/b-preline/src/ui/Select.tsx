// Searchable single and grouped multi-select: Preline's HSSelect behind a typed React wrapper.
// React renders only an empty host; the <select> and everything HSSelect builds around it are
// created here, outside React's tree, because the plugin moves and rewrites that DOM.
import { useId, useRef } from "react";
import { HSSelect, usePreline } from "./preline.ts";
import type { Option } from "@spike/shared";

interface Common {
  label: string;
  options: Option[];
  error?: string;
  placeholder?: string;
  onBlur?: () => void;
}
type Props =
  | (Common & { multiple?: false; value: string; onChange: (value: string) => void })
  | (Common & { multiple: true; value: string[]; onChange: (value: string[]) => void });

export function Combobox(props: Props) {
  const { label, options, error, placeholder } = props;
  const id = useId();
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
      let group = groups.get(o.group);
      if (!group) {
        group = document.createElement("optgroup");
        group.label = o.group;
        groups.set(o.group, group);
        select.append(group);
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
      wrapperClasses: "relative",
      tagsInputId: `${id}-input`,
      tagsInputClasses: "grow outline-none",
      tagsItemTemplate:
        '<div class="badge badge-primary gap-1"><span data-icon></span><span data-title></span><button type="button" data-remove class="cursor-pointer">✕</button></div>',
      dropdownClasses: "absolute z-50 mt-1 w-full max-h-72 overflow-auto rounded-box bg-base-100 p-2 shadow",
      optionClasses: "cursor-pointer rounded px-3 py-1.5 hs-selected:bg-primary/10 hs-select-option-highlighted:bg-base-200",
      optgroupClasses: "px-3 pt-2 text-xs font-semibold text-base-content/80",
      searchClasses: "input input-sm w-full mb-1",
      searchId: `${id}-input`,
      dropdownSpace: 4,
      dropdownPlacement: null,
      dropdownVerticalFixedPlacement: null,
      dropdownScope: "parent",
    });
    return { select, instance, destroy: () => (instance.destroy(), select.remove()) };
  }, ({ select }) => {
    const unpatch = patchAria(select, label, `${id}-input`, !!props.multiple);
    const unkeys = patchSearchKeys(select);
    const onChange = () => {
      const p = latest.current;
      const chosen = [...select.selectedOptions].map((o) => o.value).filter(Boolean);
      if (p.multiple) p.onChange(chosen);
      else p.onChange(chosen[0] ?? "");
    };
    select.addEventListener("change", onChange);
    return () => {
      unpatch();
      unkeys();
      select.removeEventListener("change", onChange);
    };
  });
  // The plugin owns the DOM after the first render; options and mode are fixed per mount.

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-input`} className="text-sm font-medium">
        {label}
      </label>
      <div ref={host} />
      {error && (
        <p id={`${id}-error`} className="text-error text-sm">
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
  const input = wrapper.querySelector<HTMLInputElement>(`#${CSS.escape(inputId)}`);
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
      toggle.setAttribute("aria-label", label);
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
