// The fixed choices of the grouped selects. The same file is Spring's validation source
// (Catalogue.kt), so the two sides cannot drift apart.
import data from "../../backend/src/main/resources/catalogue.json";
import type { SelectOption } from "@saas/ui";

type Groups = { group: string; options: { value: string; label: string }[] }[];

const flatten = (groups: Groups): SelectOption[] => groups.flatMap((g) => g.options.map((o) => ({ ...o, group: g.group })));

export const industryOptions = flatten(data.industries);
export const labelOptions = flatten(data.labels);

const labels = new Map([...industryOptions, ...labelOptions].map((o) => [o.value, o.label]));
/** The shown label of a stored value; the value itself if the catalogue no longer has it. */
export const labelOf = (value: string | null | undefined) => (value ? (labels.get(value) ?? value) : "");
