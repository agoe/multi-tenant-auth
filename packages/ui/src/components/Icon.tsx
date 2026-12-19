// Icons by meaning, not by picture: screens ask for "add" or "delete", and this file decides which
// Lucide icon that is. A different icon set (e.g. for the final design) changes only this map.
// Icons are decorative next to a text label (aria-hidden); an icon-only button gets `label`.
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronsUpDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  FolderKanban,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Undo2,
  UserCog,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

const ICONS = {
  add: Plus,
  edit: Pencil,
  delete: Trash2,
  close: X,
  search: Search,
  save: Check,
  undo: Undo2,
  back: ArrowLeft,
  up: ArrowUp,
  down: ArrowDown,
  sortAscending: ChevronUp,
  sortDescending: ChevronDown,
  sortNone: ChevronsUpDown,
  signOut: LogOut,
  invite: Mail,
  member: UserCog,
  members: Users,
  roles: ShieldCheck,
  organization: Building2,
  overview: LayoutDashboard,
  customers: Briefcase,
  projects: FolderKanban,
  info: Info,
  warning: TriangleAlert,
  error: CircleAlert,
  success: CircleCheck,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/** Sized to the surrounding text (1.15em) and coloured with it (currentColor). */
export function Icon({ name, label, className = "" }: { name: IconName; label?: string; className?: string }) {
  const Svg = ICONS[name];
  return (
    <Svg
      className={`inline-block size-[1.15em] shrink-0 ${className}`}
      strokeWidth={2}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      focusable="false"
    />
  );
}
