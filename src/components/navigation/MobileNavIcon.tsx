import {
  Activity,
  AlertCircle,
  BarChart3,
  Bell,
  Bot,
  Building2,
  CreditCard,
  Eye,
  FileText,
  Gift,
  Home,
  LayoutDashboard,
  LifeBuoy,
  LucideIcon,
  Megaphone,
  Menu,
  Package,
  Plus,
  ScanLine,
  ScrollText,
  Settings,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Tag,
  TriangleAlert,
  Undo2,
  User,
  Users,
  Wallet,
} from "lucide-react";
import type { ApprovedMobileNavIcon } from "@/shared/mobileNavigationRegistry";

const ICON_MAP: Record<ApprovedMobileNavIcon, LucideIcon> = {
  Home,
  LayoutDashboard,
  Package,
  Plus,
  ShoppingCart,
  ScanLine,
  ShoppingBag,
  BarChart3,
  FileText,
  Sparkles,
  Bot,
  Users,
  Building2,
  CreditCard,
  Gift,
  Settings,
  SlidersHorizontal,
  Bell,
  Menu,
  LifeBuoy,
  Wallet,
  TriangleAlert,
  AlertCircle,
  Undo2,
  Megaphone,
  Tag,
  ScrollText,
  Eye,
  Activity,
  User,
};

export function getMobileNavIcon(key: string): LucideIcon {
  return ICON_MAP[key as ApprovedMobileNavIcon] || LayoutDashboard;
}

export function MobileNavIcon({
  icon,
  className = "h-5 w-5",
}: {
  icon: string;
  className?: string;
}) {
  const Icon = getMobileNavIcon(icon);
  return <Icon className={className} aria-hidden="true" />;
}
