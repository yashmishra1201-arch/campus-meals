import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bike,
  Calendar,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ClipboardList,
  Clock,
  Compass,
  Copy,
  createElement,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Package,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Truck,
  Users,
  Utensils,
  Wallet,
  X,
  type IconNode,
} from 'lucide';

export interface IconOptions {
  size?: number;
  strokeWidth?: number;
  className?: string;
  label?: string;
}

export const CM_ICONS = {
  menu: Menu,
  'arrow-left': ArrowLeft,
  'arrow-right': ArrowRight,
  star: Star,
  check: Check,
  'check-circle': CheckCircle2,
  x: X,
  utensils: Utensils,
  'qr-code': QrCode,
  clock: Clock,
  bike: Bike,
  'chef-hat': ChefHat,
  'shield-check': ShieldCheck,
  dashboard: LayoutDashboard,
  calendar: Calendar,
  history: History,
  package: Package,
  'map-pin': MapPin,
  users: Users,
  settings: Settings,
  activity: Activity,
  'log-out': LogOut,
  search: Search,
  refresh: RefreshCw,
  sparkles: Sparkles,
  'alert-circle': AlertCircle,
  'alert-triangle': AlertTriangle,
  truck: Truck,
  clipboard: ClipboardList,
  sliders: SlidersHorizontal,
  key: KeyRound,
  compass: Compass,
  store: Store,
  wallet: Wallet,
  copy: Copy,
  'chevron-down': ChevronDown,
} as const satisfies Record<string, IconNode>;

export type CmIconName = keyof typeof CM_ICONS;

export function createLucideIcon(iconNode: IconNode, options: IconOptions = {}): SVGElement {
  const size = options.size ?? 16;
  const strokeWidth = options.strokeWidth ?? 2;
  const svg = createElement(iconNode, {
    width: size,
    height: size,
    'stroke-width': strokeWidth,
    class: options.className ? `cm-lucide-icon ${options.className}` : 'cm-lucide-icon',
  });

  if (options.label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', options.label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }

  return svg;
}

export function iconHtml(iconNode: IconNode, options: IconOptions = {}): string {
  return createLucideIcon(iconNode, options).outerHTML;
}

export function iconByNameHtml(name: CmIconName, options: IconOptions = {}): string {
  return iconHtml(CM_ICONS[name], options);
}

/**
 * Hydrates `[data-cm-icon]` placeholders inside `root` with Lucide SVG elements.
 */
export function mountIcons(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-cm-icon]').forEach((el) => {
    const name = el.getAttribute('data-cm-icon') as CmIconName | null;
    if (!name || !(name in CM_ICONS)) return;
    const sizeAttr = el.getAttribute('data-cm-icon-size');
    const size = sizeAttr ? Number(sizeAttr) : 16;
    const className = el.getAttribute('data-cm-icon-class') || undefined;
    const svg = createLucideIcon(CM_ICONS[name], {
      size: Number.isFinite(size) && size > 0 ? size : 16,
      className,
    });
    el.replaceWith(svg);
  });
}

export {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bike,
  Calendar,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ClipboardList,
  Clock,
  Compass,
  Copy,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Package,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Truck,
  Users,
  Utensils,
  Wallet,
  X,
};
