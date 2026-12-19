// The per-plugin packages ship types in index.d.ts but no "exports" map, so the manual-init
// entry points get their types here.
declare module "@preline/select/non-auto.mjs" {
  export { default } from "@preline/select";
}
declare module "@preline/overlay/non-auto.mjs" {
  export { default } from "@preline/overlay";
}
declare module "@preline/dropdown/non-auto.mjs" {
  export { default } from "@preline/dropdown";
}
declare module "@preline/tabs/non-auto.mjs" {
  export { default } from "@preline/tabs";
}
declare module "@preline/tooltip/non-auto.mjs" {
  export { default } from "@preline/tooltip";
}
