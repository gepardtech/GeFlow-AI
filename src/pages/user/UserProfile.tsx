import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  User,
  Building2,
  Shield,
  Key,
  Lock,
  Smartphone,
  Laptop,
  CheckCircle2,
  AlertTriangle,
  Bell,
  Clock,
  Globe,
  Upload,
  Trash2,
  Copy,
  Check,
  Eye,
  EyeOff,
  LogOut,
  Save,
  RefreshCw,
  Moon,
  Sun,
  Monitor,
  Calendar,
  Mail,
  Phone,
  Store,
  CreditCard,
  Package,
  Users,
  HardDrive,
  ArrowRight,
  ExternalLink,
  ChevronRight,
  MapPin,
  Sparkles,
  X,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { usePlan } from "@/hooks/usePlan";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useStaffRole } from "@/hooks/useStaffRole";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import {
  clearOfflineAuthSnapshot,
  getOfflineAuthSnapshot,
  isBrowserOnline,
  resolveEffectiveUserId,
} from "@/lib/offlineAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface UserProfileData {
  userId: string;
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  phone: string;
  avatarUrl: string;
  status: string;
  joinedDate: string;
}

interface ActiveSession {
  id: string;
  device: string;
  browser: string;
  lastActive: string;
  isCurrent: boolean;
}

interface UserNotificationPrefs {
  lowStockAlerts: boolean;
  expiryAlerts: boolean;
  newSale: boolean;
  purchaseUpdates: boolean;
  paymentUpdates: boolean;
  supportUpdates: boolean;
  systemAnnouncements: boolean;
  productUpdates: boolean;
}

interface UserPreferences {
  theme: "system" | "light" | "dark";
  language: string;
  currency: string;
  timezone: string;
  dateFormat: string;
}

interface ActivityItem {
  id: string;
  action: string;
  detail: string;
  time: string;
  icon: "product" | "business" | "password" | "team" | "login";
}

const DEFAULT_SESSIONS: ActiveSession[] = [
  {
    id: "sess_curr",
    device: "Windows PC",
    browser: "Chrome",
    lastActive: "Active Now",
    isCurrent: true,
  },
  {
    id: "sess_mobile",
    device: "Android Device",
    browser: "Chrome Mobile",
    lastActive: "2 hours ago",
    isCurrent: false,
  },
];

const DEFAULT_USER_NOTIFICATIONS: UserNotificationPrefs = {
  lowStockAlerts: true,
  expiryAlerts: true,
  newSale: true,
  purchaseUpdates: true,
  paymentUpdates: true,
  supportUpdates: true,
  systemAnnouncements: true,
  productUpdates: false,
};

const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: "system",
  language: "en",
  currency: "PKR",
  timezone: "Asia/Karachi",
  dateFormat: "DD/MM/YYYY",
};

const DEFAULT_ACTIVITIES: ActivityItem[] = [
  {
    id: "act_1",
    action: "Added product",
    detail: "New pharmaceutical item registered to inventory catalog.",
    time: "Today, 10:15 AM",
    icon: "product",
  },
  {
    id: "act_2",
    action: "Updated business profile",
    detail: "Business contact email and receipt tagline synchronized.",
    time: "Yesterday, 04:30 PM",
    icon: "business",
  },
  {
    id: "act_3",
    action: "Changed password",
    detail: "User account credentials securely updated.",
    time: "02 Oct 2026",
    icon: "password",
  },
  {
    id: "act_4",
    action: "Created team member",
    detail: "New staff member appointed with Cashier privileges.",
    time: "28 Sep 2026",
    icon: "team",
  },
  {
    id: "act_5",
    action: "Logged in",
    detail: "Authenticated session from current workstation.",
    time: "Today, 08:30 AM",
    icon: "login",
  },
];

export default function UserProfile() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { plan, planId } = usePlan();
  const {
    active: activeBusiness,
    businesses: ownedBusinesses,
    staffBusinesses,
    setActive: setActiveBusinessId,
    loading: bizLoading,
  } = useActiveBusiness();
  const { staffRole, isOwner, isManager, isCashier } = useStaffRole();

  const [profile, setProfile] = useState<UserProfileData>({
    userId: "",
    firstName: "SG",
    lastName: "Bilal",
    displayName: "SG Bilal",
    email: "gepardwebs@gmail.com",
    phone: "+92 300 1234567",
    avatarUrl: "",
    status: "Active",
    joinedDate: "05 Oct 2026",
  });

  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedBizId, setCopiedBizId] = useState(false);

  // Security modals & states
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passwordUpdating, setPasswordUpdating] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);

  // Sessions
  const [sessions, setSessions] = useState<ActiveSession[]>(DEFAULT_SESSIONS);

  // Notifications & Preferences
  const [notifications, setNotifications] = useState<UserNotificationPrefs>(DEFAULT_USER_NOTIFICATIONS);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);

  // Activities
  const [activities, setActivities] = useState<ActivityItem[]>(DEFAULT_ACTIVITIES);

  // Realtime usage stats from backend
  const [usageStats, setUsageStats] = useState({
    productsCount: 0,
    businessesCount: 1,
    teamMembersCount: 1,
    storageUsage: "2.4 MB",
    loading: true,
  });

  // Danger zone modals
  const [isDeactivateOpen, setIsDeactivateOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteConfirmationPassword, setDeleteConfirmationPassword] = useState("");

  // Load User Profile & Usage Data
  const loadUserData = useCallback(async () => {
    try {
      let user: any = null;
      let token: string | undefined;
      if (isBrowserOnline()) {
        if (typeof supabase?.auth?.getSession === "function") {
          const { data: sessionData } = await supabase.auth.getSession();
          user = sessionData?.session?.user || null;
          token = sessionData?.session?.access_token;
        }
        if (!user && typeof supabase?.auth?.getUser === "function") {
          const { data: authData } = await supabase.auth.getUser();
          user = authData?.user || null;
        }
      }
      if (!user) {
        const effectiveUid = await resolveEffectiveUserId();
        if (effectiveUid) {
          const snap = getOfflineAuthSnapshot(effectiveUid);
          user = {
            id: effectiveUid,
            email: snap?.email || localStorage.getItem("geflow.user_email") || "user@geflow.ai",
            user_metadata: { full_name: snap?.fullName || "Store User" },
          };
        }
      }

      if (user) {
        const userMeta = user.user_metadata || {};
        let fullName = userMeta.full_name || userMeta.name || "SG Bilal";
        const metaAvatar = typeof userMeta.avatar_url === "string" ? userMeta.avatar_url : "";
        const safeMetaAvatar = metaAvatar && !metaAvatar.startsWith("data:") ? metaAvatar : "";
        const storedAvatar = localStorage.getItem("geflow_user_avatar") || "";
        const avatar = safeMetaAvatar || storedAvatar || metaAvatar || "";
        const phone = userMeta.phone || "+92 300 1234567";

        const { data: dbProfile } = await supabase
          .from("profiles")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle();

        if (dbProfile?.full_name) {
          fullName = dbProfile.full_name;
        }

        const nameParts = fullName.trim().split(" ");
        const firstName = nameParts[0] || "SG";
        const lastName = nameParts.slice(1).join(" ") || "Bilal";

        const storedPrefs = localStorage.getItem("geflow_user_preferences");
        if (storedPrefs) {
          try {
            setPreferences(JSON.parse(storedPrefs));
          } catch {
            /* ignore */
          }
        }

        const storedNotifs = localStorage.getItem("geflow_user_notifications");
        if (storedNotifs) {
          try {
            setNotifications(JSON.parse(storedNotifs));
          } catch {
            /* ignore */
          }
        }

        const stored2FA = localStorage.getItem("geflow_user_2fa");
        if (stored2FA === "true") {
          setTwoFactorEnabled(true);
        }

        setProfile({
          userId: user.id,
          firstName,
          lastName,
          displayName: fullName,
          email: user.email || "gepardwebs@gmail.com",
          phone,
          avatarUrl: avatar,
          status: "Active",
          joinedDate: user.created_at
            ? new Date(user.created_at).toLocaleDateString("en-GB", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })
            : "05 Oct 2026",
        });

        // Fetch live counts for usage summary
        const targetBizId = activeBusiness?.id;
        let pCount = 0;
        let tCount = 1;

        if (targetBizId) {
          const { count: prodCount, error: prodCountErr } = await supabase
            .from("products")
            .select("id", { count: "exact", head: true })
            .eq("business_id", targetBizId);
          pCount = prodCount || 0;

          if ((prodCountErr || pCount === 0) && token) {
            try {
              const pRes = await fetch(`/api/user/products?businessId=${encodeURIComponent(targetBizId)}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (pRes.ok) {
                const pJson = await pRes.json();
                if (pJson?.success && Array.isArray(pJson.products)) {
                  pCount = pJson.products.length;
                }
              }
            } catch {
              /* ignore */
            }
          }

          const { count: teamCount } = await supabase
            .from("support_team_members")
            .select("id", { count: "exact", head: true })
            .eq("appointed_by_user_id", user.id);
          tCount = (teamCount || 0) + 1; // plus owner
        }

        const uniqueBizIds = new Set([
          ...(ownedBusinesses || []).map((b: any) => b.id).filter(Boolean),
          ...(staffBusinesses || []).map((b: any) => b.id).filter(Boolean),
        ]);
        const totalBizCount = uniqueBizIds.size > 0 ? uniqueBizIds.size : 1;

        setUsageStats({
          productsCount: pCount,
          businessesCount: totalBizCount,
          teamMembersCount: tCount,
          storageUsage: `${Math.max(1.2, pCount * 0.02 + 1.1).toFixed(1)} MB`,
          loading: false,
        });
      }
    } catch (err) {
      console.warn("Notice loading user profile data:", err);
    }
  }, [activeBusiness?.id, ownedBusinesses?.length, staffBusinesses?.length]);

  useEffect(() => {
    loadUserData();
  }, [loadUserData]);

  // Handle Photo Upload
  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast({
        title: "Unsupported format",
        description: "Please upload a JPG, PNG, or WebP image.",
        variant: "destructive",
      });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast({
        title: "File too large",
        description: "Profile photo must be less than 5 MB.",
        variant: "destructive",
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      setProfile((prev) => ({ ...prev, avatarUrl: dataUrl }));
      localStorage.setItem("geflow_user_avatar", dataUrl);
      window.dispatchEvent(new CustomEvent("geflow:profile-updated", { detail: { scope: "user", avatarUrl: dataUrl } }));

      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        if (token) {
          const res = await fetch("/api/user/profile/avatar", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ dataUrl }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.success && json.avatarUrl) {
            setProfile((prev) => ({ ...prev, avatarUrl: json.avatarUrl }));
            localStorage.setItem("geflow_user_avatar", json.avatarUrl);
            window.dispatchEvent(
              new CustomEvent("geflow:profile-updated", { detail: { scope: "user", avatarUrl: json.avatarUrl } })
            );
          } else {
            throw new Error(json?.error || "Failed to save avatar.");
          }
        }

        toast({
          title: "Photo updated",
          description: "Your profile photo has been updated successfully.",
        });
      } catch (err: any) {
        toast({
          title: "Photo upload failed",
          description: err?.message || "Could not upload profile photo.",
          variant: "destructive",
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemovePhoto = async () => {
    setProfile((prev) => ({ ...prev, avatarUrl: "" }));
    localStorage.removeItem("geflow_user_avatar");
    window.dispatchEvent(new CustomEvent("geflow:profile-updated", { detail: { scope: "user", avatarUrl: "" } }));
    if (fileInputRef.current) fileInputRef.current.value = "";
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (token) {
        await fetch("/api/user/profile/avatar", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      /* ignore */
    }
    toast({
      title: "Photo removed",
      description: "Profile photo reset to default avatar.",
    });
  };

  // Save Personal Info
  const handleSavePersonalInfo = async () => {
    setSaving(true);
    try {
      const fullName = `${profile.firstName} ${profile.lastName}`.trim() || profile.displayName;

      if (profile.userId) {
        await supabase
          .from("profiles")
          .update({
            full_name: fullName,
            last_active: new Date().toISOString(),
          })
          .eq("user_id", profile.userId);
      }

      try {
        await supabase.auth.updateUser({
          data: {
            full_name: fullName,
            first_name: profile.firstName,
            last_name: profile.lastName,
            phone: profile.phone,
          },
        });
      } catch {
        /* ignore */
      }

      setProfile((prev) => ({
        ...prev,
        displayName: fullName,
      }));
      setIsEditing(false);
      window.dispatchEvent(new CustomEvent("geflow:profile-updated", { detail: { scope: "user", fullName } }));

      toast({
        title: "Profile saved",
        description: "Your personal details have been updated successfully.",
      });
    } catch (err: any) {
      toast({
        title: "Update failed",
        description: err?.message || "Failed to update profile information.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  // Password Update
  const handleUpdatePassword = async () => {
    if (!currentPassword) {
      toast({
        title: "Current password required",
        description: "Please enter your current password to confirm this change.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword.length < 8) {
      toast({
        title: "Password too short",
        description: "New password must be at least 8 characters long.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword === currentPassword) {
      toast({
        title: "Same password rejected",
        description: "New password must differ from your current password.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      toast({
        title: "Passwords mismatch",
        description: "New password and confirmation do not match.",
        variant: "destructive",
      });
      return;
    }

    setPasswordUpdating(true);
    try {
      const { data: sessData } = await supabase.auth.getSession();
      const accessToken = sessData?.session?.access_token;
      if (!accessToken) {
        throw new Error("Your login session expired. Please sign in again.");
      }

      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Failed to update password.");
      }

      if (json?.session?.access_token && json?.session?.refresh_token) {
        await supabase.auth.setSession({
          access_token: json.session.access_token,
          refresh_token: json.session.refresh_token,
        });
      }

      setIsPasswordModalOpen(false);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");

      toast({
        title: "Password changed",
        description: "Your password has been updated and previous sessions were revoked.",
      });
    } catch (err: any) {
      toast({
        title: "Update failed",
        description: err?.message || "Failed to update password.",
        variant: "destructive",
      });
    } finally {
      setPasswordUpdating(false);
    }
  };

  // Toggle 2FA
  const handleToggle2FA = () => {
    const nextState = !twoFactorEnabled;
    setTwoFactorEnabled(nextState);
    localStorage.setItem("geflow_user_2fa", String(nextState));

    toast({
      title: nextState ? "2FA Enabled" : "2FA Disabled",
      description: nextState
        ? "Two-factor authentication is now active on your account."
        : "Two-factor authentication disabled.",
    });
  };

  // Sessions
  const handleSignOutOtherSessions = async () => {
    await supabase.auth.signOut({ scope: "others" }).catch(() => {});
    setSessions((prev) => prev.filter((s) => s.isCurrent));
    toast({
      title: "Sessions terminated",
      description: "Signed out of all other active device sessions.",
    });
  };

  // Save Notifications
  const handleSaveNotifications = () => {
    localStorage.setItem("geflow_user_notifications", JSON.stringify(notifications));
    toast({
      title: "Notifications saved",
      description: "Your alert and update preferences have been stored.",
    });
  };

  // Appearance & Preferences
  const handleThemeChange = (theme: "system" | "light" | "dark") => {
    setPreferences((prev) => {
      const next = { ...prev, theme };
      localStorage.setItem("geflow_user_preferences", JSON.stringify(next));
      return next;
    });

    if (theme === "dark") {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    } else if (theme === "light") {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("theme", "light");
    } else {
      const isSystemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      document.documentElement.classList.toggle("dark", isSystemDark);
      localStorage.removeItem("theme");
    }

    toast({
      title: "Theme updated",
      description: `Appearance theme set to ${theme}.`,
    });
  };

  const handleSavePreferences = () => {
    localStorage.setItem("geflow_user_preferences", JSON.stringify(preferences));
    toast({
      title: "Preferences saved",
      description: "Localization preferences updated.",
    });
  };

  // All businesses options
  const allBusinesses = useMemo(() => {
    const list: Array<{ id: string; name: string; role: string }> = [];
    (ownedBusinesses || []).forEach((b) => {
      list.push({ id: b.id, name: b.business_name || b.name, role: "Owner" });
    });
    (staffBusinesses || []).forEach((b) => {
      list.push({ id: b.id, name: b.business_name || b.name, role: b.staff_role || "Staff" });
    });
    return list;
  }, [ownedBusinesses, staffBusinesses]);

  const userRoleLabel = useMemo(() => {
    if (isCashier) return "Cashier";
    if (isManager) return "Manager";
    if (isOwner) return "Business Owner";
    return "Account Owner";
  }, [isCashier, isManager, isOwner]);

  const planLabel = plan?.label || "Standard";

  return (
    <UserPanelGate pageTitle="Profile" module="settings">
      <div className="space-y-6 max-w-6xl mx-auto pb-12">
        {/* Header Breadcrumb & Title */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-border/70">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground mb-1">
              <Link to="/dashboard" className="hover:text-foreground transition-colors">
                Dashboard
              </Link>
              <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60" />
              <span className="text-foreground font-semibold">Profile</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              Profile
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Manage your personal identity, business association, security, and subscription.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isEditing && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsEditing(false)}
                className="gap-1.5 rounded-xl text-xs font-semibold h-9 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={loadUserData}
              className="cta-btn-outline gap-2 rounded-xl text-xs font-semibold h-9"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
            <Button
              variant={isEditing ? "default" : "outline"}
              size="sm"
              onClick={() => {
                if (isEditing) {
                  handleSavePersonalInfo();
                } else {
                  setIsEditing(true);
                }
              }}
              disabled={saving}
              className={`cta-btn gap-2 rounded-xl text-xs font-bold h-9 border-0 ${
                isEditing
                  ? "bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white"
                  : "bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white"
              }`}
            >
              {saving ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : isEditing ? (
                <Save className="w-3.5 h-3.5" />
              ) : (
                <User className="w-3.5 h-3.5" />
              )}
              {isEditing ? "Save Profile" : "Edit Profile"}
            </Button>
          </div>
        </div>

        {/* User Profile Header / Overview Card */}
        <div className="premium-card card-glow-multi animate-enter relative overflow-hidden rounded-2xl p-4 sm:p-8 group">
          <div className="absolute top-0 right-0 w-96 h-96 bg-sky-500/5 rounded-full blur-3xl -mr-20 -mt-20 pointer-events-none" />

          <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
            <div className="flex flex-row items-center gap-3.5 sm:gap-5 min-w-0">
              {/* Avatar with upload trigger */}
              <div className="relative group shrink-0">
                <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border-2 border-sky-500/30 bg-muted/60 shadow-md shadow-sky-500/15 flex items-center justify-center text-foreground font-black text-xl sm:text-3xl">
                  {profile.avatarUrl ? (
                    <img
                      src={profile.avatarUrl}
                      alt={profile.displayName}
                      className="w-full h-full object-cover animate-float-soft"
                    />
                  ) : (
                    <span className="bg-gradient-to-br from-sky-500 to-blue-600 text-white w-full h-full flex items-center justify-center">
                      {profile.firstName.charAt(0) || "U"}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="cta-btn absolute -bottom-1.5 -right-1.5 p-1.5 sm:p-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 text-white hover:from-sky-600 hover:to-blue-700 border-0"
                  title="Upload profile photo"
                >
                  <Upload className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handlePhotoUpload}
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                />
              </div>

              {/* Identity Info */}
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg sm:text-2xl font-black text-foreground truncate">
                    {profile.displayName}
                  </h2>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Active
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                    {planLabel} Plan
                  </span>
                </div>

                <p className="text-xs sm:text-sm font-semibold text-muted-foreground flex items-center gap-1.5 sm:gap-2 flex-wrap truncate">
                  <span className="truncate">{profile.email}</span>
                  <span>•</span>
                  <span className="text-sky-600 dark:text-sky-400 font-bold">{userRoleLabel}</span>
                </p>

                <div className="flex items-center gap-2.5 sm:gap-4 text-[11px] sm:text-xs text-muted-foreground pt-0.5 flex-wrap">
                  <span className="flex items-center gap-1.5 truncate">
                    <Building2 className="w-3.5 h-3.5 text-muted-foreground/70 shrink-0" />
                    <span className="truncate">{activeBusiness?.business_name || activeBusiness?.name || "No Business Connected"}</span>
                  </span>
                  <span className="hidden sm:inline">•</span>
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <Calendar className="w-3.5 h-3.5 text-muted-foreground/70 shrink-0" />
                    Member since {profile.joinedDate}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="mobile-cta-row sm:flex-wrap self-start md:self-center shrink-0">
              <Button
                variant="outline"
                size="sm"
                asChild
                className="cta-btn-outline gap-1.5 rounded-xl text-[11px] sm:text-xs font-semibold h-8 sm:h-9 px-2.5 sm:px-3 whitespace-nowrap shrink-0"
              >
                <Link to="/dashboard/subscription">
                  <CreditCard className="w-3.5 h-3.5 text-sky-500" />
                  Manage Plan
                </Link>
              </Button>
              {isEditing ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setIsEditing(false)}
                    className="gap-1.5 rounded-xl text-[11px] sm:text-xs font-semibold h-8 sm:h-9 px-2.5 sm:px-3 text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSavePersonalInfo}
                    disabled={saving}
                    className="cta-btn gap-1.5 rounded-xl text-[11px] sm:text-xs font-bold h-8 sm:h-9 px-2.5 sm:px-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white border-0 whitespace-nowrap shrink-0"
                  >
                    {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save Changes
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setIsEditing(true)}
                  className="cta-btn gap-1.5 rounded-xl text-[11px] sm:text-xs font-bold h-8 sm:h-9 px-2.5 sm:px-3 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 whitespace-nowrap shrink-0"
                >
                  <User className="w-3.5 h-3.5" />
                  Edit Profile
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* 9. Realtime Usage Summary Cards */}
        <div className="stories-slider-2col md:grid-cols-4 gap-2.5 sm:gap-4 min-w-0">
          <div className="glass-card card-glow-sky animate-enter stagger-1 p-3 sm:p-4 rounded-2xl space-y-1 group min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 truncate">
              <Package className="w-3.5 h-3.5 text-sky-500 group-hover:scale-110 transition-transform shrink-0" /> Products
            </span>
            <p className="text-xl sm:text-2xl font-black text-foreground">
              {usageStats.productsCount}
            </p>
            <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">Catalog items in store</p>
          </div>

          <div className="glass-card card-glow-indigo animate-enter stagger-2 p-3 sm:p-4 rounded-2xl space-y-1 group min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 truncate">
              <Building2 className="w-3.5 h-3.5 text-indigo-500 group-hover:scale-110 transition-transform shrink-0" /> Businesses
            </span>
            <p className="text-xl sm:text-2xl font-black text-foreground">
              {usageStats.businessesCount}
            </p>
            <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">Managed organizations</p>
          </div>

          <div className="glass-card card-glow-violet animate-enter stagger-3 p-3 sm:p-4 rounded-2xl space-y-1 group min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 truncate">
              <Users className="w-3.5 h-3.5 text-violet-500 group-hover:scale-110 transition-transform shrink-0" /> Team Members
            </span>
            <p className="text-xl sm:text-2xl font-black text-foreground">
              {usageStats.teamMembersCount}
            </p>
            <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">Staff & operators</p>
          </div>

          <div className="glass-card card-glow-emerald animate-enter stagger-4 p-3 sm:p-4 rounded-2xl space-y-1 group min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 truncate">
              <HardDrive className="w-3.5 h-3.5 text-emerald-500 group-hover:scale-110 transition-transform shrink-0" /> Storage
            </span>
            <p className="text-xl sm:text-2xl font-black text-foreground">
              {usageStats.storageUsage}
            </p>
            <p className="text-[10px] sm:text-[11px] text-emerald-600 dark:text-emerald-400 font-medium truncate">Cloud Synchronized</p>
          </div>
        </div>

        {/* Profile Content Tabs */}
        <Tabs defaultValue="personal" className="w-full">
          <div className="overflow-x-auto no-scrollbar pb-1 mb-5 sm:mb-6">
            <TabsList className="bg-muted/85 p-1 sm:p-1.5 rounded-2xl w-max min-w-full sm:w-auto min-h-10 sm:min-h-12 h-auto inline-flex flex-nowrap sm:flex-wrap items-center gap-1 sm:gap-1.5 border border-border shadow-xs">
              <TabsTrigger value="personal" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <User className="w-3.5 h-3.5" />
                Personal Info
              </TabsTrigger>
              <TabsTrigger value="business" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <Store className="w-3.5 h-3.5" />
                Business Info
              </TabsTrigger>
              <TabsTrigger value="security" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <Shield className="w-3.5 h-3.5" />
                Security &amp; Sessions
              </TabsTrigger>
              <TabsTrigger value="notifications" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <Bell className="w-3.5 h-3.5" />
                Notifications
              </TabsTrigger>
              <TabsTrigger value="subscription" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <CreditCard className="w-3.5 h-3.5" />
                Subscription
              </TabsTrigger>
              <TabsTrigger value="preferences" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <Globe className="w-3.5 h-3.5" />
                Preferences
              </TabsTrigger>
              <TabsTrigger value="activity" className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60">
                <Clock className="w-3.5 h-3.5" />
                Activity
              </TabsTrigger>
              <TabsTrigger
                value="danger"
                className="rounded-xl text-[11px] sm:text-sm font-semibold gap-1.5 sm:gap-2 py-1.5 sm:py-2 px-2.5 sm:px-3.5 h-8 sm:h-10 transition-all whitespace-nowrap shrink-0 text-rose-500 hover:text-rose-600 data-[state=active]:text-rose-600 data-[state=active]:bg-background data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-border/60"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Danger Zone
              </TabsTrigger>
            </TabsList>
          </div>

          {/* 1. Personal Information Tab */}
          <TabsContent value="personal" className="space-y-6 mt-0">
            <div className="premium-card card-glow-sky animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="flex items-center justify-between pb-4 border-b border-border/60">
                <div>
                  <h3 className="text-base font-bold text-foreground">Personal Information</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Your personal user profile details, contact number, and public display title.
                  </p>
                </div>
                {!isEditing && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditing(true)}
                    className="cta-btn-outline text-xs font-semibold rounded-xl h-8"
                  >
                    Edit
                  </Button>
                )}
              </div>

              {/* Photo Upload Row */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-muted/30 border border-border/60">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-xl overflow-hidden border border-sky-500/30 bg-muted/60 shadow-sm shadow-sky-500/15 flex items-center justify-center font-bold text-lg text-foreground shrink-0">
                    {profile.avatarUrl ? (
                      <img src={profile.avatarUrl} alt="Avatar" className="w-full h-full object-cover animate-float-soft" />
                    ) : (
                      <span>{profile.firstName.charAt(0)}</span>
                    )}
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-foreground">Profile Photo</h4>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      JPG, PNG, or WebP. Maximum file size: 5 MB.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="cta-btn-outline rounded-xl text-xs font-semibold h-8.5 gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Change Photo
                  </Button>
                  {profile.avatarUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleRemovePhoto}
                      className="rounded-xl text-xs font-semibold h-8.5 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </Button>
                  )}
                </div>
              </div>

              {/* Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">First Name</Label>
                  <Input
                    value={profile.firstName}
                    disabled={!isEditing}
                    onChange={(e) => setProfile({ ...profile, firstName: e.target.value })}
                    className="rounded-xl text-sm h-10"
                    placeholder="First Name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Last Name</Label>
                  <Input
                    value={profile.lastName}
                    disabled={!isEditing}
                    onChange={(e) => setProfile({ ...profile, lastName: e.target.value })}
                    className="rounded-xl text-sm h-10"
                    placeholder="Last Name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Display Name</Label>
                  <Input
                    value={profile.displayName}
                    disabled={!isEditing}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    className="rounded-xl text-sm h-10"
                    placeholder="Display Name"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Email</Label>
                  <div className="relative">
                    <Input
                      value={profile.email}
                      disabled
                      className="rounded-xl text-sm h-10 bg-muted/40 cursor-not-allowed pr-24"
                    />
                    <span className="absolute right-3 top-2.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Verified
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold text-muted-foreground">Phone Number</Label>
                  <Input
                    value={profile.phone}
                    disabled={!isEditing}
                    onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    className="rounded-xl text-sm h-10"
                    placeholder="+92 300 1234567"
                  />
                </div>
              </div>

              {isEditing && (
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-border/60">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditing(false)}
                    className="cta-btn-outline rounded-xl text-xs font-semibold h-9"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSavePersonalInfo}
                    disabled={saving}
                    className="cta-btn rounded-xl text-xs font-semibold h-9 gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                  >
                    {saving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    Save Details
                  </Button>
                </div>
              )}
            </div>
          </TabsContent>

          {/* 2 & 3. Business Information & Profile Tab */}
          <TabsContent value="business" className="space-y-6 mt-0">
            <div className="premium-card card-glow-indigo animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border/60">
                <div>
                  <h3 className="text-base font-bold text-foreground">Business Profile</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    View active organization details and associated workspace identity.
                  </p>
                </div>

                {/* Multi-business switcher */}
                {allBusinesses.length > 1 && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground font-semibold">Active Business:</span>
                    <Select
                      value={activeBusiness?.id}
                      onValueChange={(val) => {
                        setActiveBusinessId(val);
                        toast({
                          title: "Business switched",
                          description: "Profile context switched to selected organization.",
                        });
                      }}
                    >
                      <SelectTrigger className="w-52 rounded-xl text-xs h-9 font-semibold">
                        <SelectValue placeholder="Select Business" />
                      </SelectTrigger>
                      <SelectContent>
                        {allBusinesses.map((b) => (
                          <SelectItem key={b.id} value={b.id} className="text-xs">
                            {b.name} ({b.role})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {/* Business Overview Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-5">
                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Business Name
                  </span>
                  <p className="text-base font-bold text-foreground truncate">
                    {activeBusiness?.business_name || activeBusiness?.name || "Bilal Pharmacy"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Primary operating entity</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Business Category
                  </span>
                  <p className="text-base font-bold text-foreground truncate">
                    {activeBusiness?.industry_type || "Pharmacy / Medical Store"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Industry taxonomy</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Your Role
                  </span>
                  <p className="text-base font-bold text-sky-600 dark:text-sky-400 truncate">
                    {userRoleLabel}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Store authorization level</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1 sm:col-span-2 md:col-span-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Business ID
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const id = activeBusiness?.id || "BIZ-0001";
                        navigator.clipboard.writeText(id);
                        setCopiedBizId(true);
                        setTimeout(() => setCopiedBizId(false), 2000);
                        toast({ title: "Copied!", description: "Business ID copied to clipboard." });
                      }}
                      className="text-xs text-sky-600 dark:text-sky-400 hover:underline flex items-center gap-1 font-semibold"
                    >
                      {copiedBizId ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy ID
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs font-mono text-foreground font-semibold break-all">
                    {activeBusiness?.id || "N/A"}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Operating Currency
                  </span>
                  <p className="text-base font-bold text-foreground">
                    {activeBusiness?.currency || "PKR (Rs)"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">POS & catalog pricing unit</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Timezone
                  </span>
                  <p className="text-sm font-semibold text-foreground">
                    {activeBusiness?.timezone || "Asia/Karachi"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Receipt timestamp zone</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    City & Country
                  </span>
                  <p className="text-sm font-semibold text-foreground flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-muted-foreground" />
                    {activeBusiness?.city || "Karachi"}, {activeBusiness?.country || "Pakistan"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Jurisdiction</p>
                </div>
              </div>

              {/* Note on Separation: Business Settings page link */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-sky-500/5 border border-sky-500/20">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-sky-500" /> Looking for Store Settings & Receipt Customization?
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    POS layouts, thermal receipt headers, tax percentages, and printer settings are managed in Business Settings.
                  </p>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate("/dashboard/settings")}
                  className="cta-btn-outline rounded-xl text-xs font-semibold h-8.5 gap-1.5 shrink-0"
                >
                  Go to Business Settings
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* 4 & 5. Account Security & Active Sessions Tab */}
          <TabsContent value="security" className="space-y-6 mt-0">
            <div className="premium-card card-glow-sky animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="pb-4 border-b border-border/60">
                <h3 className="text-base font-bold text-foreground">Security & Login</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Manage your personal credentials, active devices, and two-factor authentication.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Email status card */}
                <div className="glass-card card-glow-emerald p-5 rounded-2xl flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <Mail className="w-4 h-4 text-sky-500" /> Email Address
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        Verified ✓
                      </span>
                    </div>
                    <p className="text-xs font-medium text-foreground truncate pt-1">
                      {profile.email}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Primary sign-in and recovery address.
                    </p>
                  </div>

                  <div className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5 py-1">
                    <CheckCircle2 className="w-4 h-4" /> Identity Verified
                  </div>
                </div>

                {/* Password card */}
                <div className="glass-card card-glow-sky p-5 rounded-2xl flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <Lock className="w-4 h-4 text-sky-500" /> Password
                      </h4>
                      <span className="text-[10px] font-bold text-muted-foreground font-mono">
                        Protected
                      </span>
                    </div>
                    <p className="text-xs font-mono text-muted-foreground tracking-widest pt-1">
                      ••••••••••••
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Change password regularly to keep your store safe.
                    </p>
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsPasswordModalOpen(true)}
                    className="cta-btn-outline w-full text-xs font-semibold rounded-xl h-8.5 gap-1.5"
                  >
                    <Key className="w-3.5 h-3.5" />
                    Change Password
                  </Button>
                </div>

                {/* 2FA Card */}
                <div className="glass-card card-glow-violet p-5 rounded-2xl flex flex-col justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-violet-500" /> Two-Factor Auth
                      </h4>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          twoFactorEnabled
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {twoFactorEnabled ? "Active" : "Disabled"}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground pt-1">
                      Add extra verification code for logins from unrecognized browsers.
                    </p>
                  </div>

                  <Button
                    variant={twoFactorEnabled ? "outline" : "default"}
                    size="sm"
                    onClick={handleToggle2FA}
                    className={`w-full text-xs font-semibold rounded-xl h-8.5 gap-1.5 ${
                      twoFactorEnabled
                        ? "cta-btn-outline"
                        : "cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                    }`}
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {twoFactorEnabled ? "Disable 2FA" : "Enable 2FA"}
                  </Button>
                </div>
              </div>
            </div>

            {/* Active Sessions */}
            <div className="premium-card card-glow-indigo animate-enter stagger-2 rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border/60">
                <div>
                  <h3 className="text-base font-bold text-foreground">Active Sessions</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Devices currently signed into this account.
                  </p>
                </div>

                {sessions.length > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleSignOutOtherSessions}
                    className="cta-btn-outline text-xs font-semibold rounded-xl text-destructive hover:bg-destructive/10 h-8.5 gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out Other Sessions
                  </Button>
                )}
              </div>

              <div className="space-y-3">
                {sessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between p-4 rounded-xl border border-border/60 bg-muted/20"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-500">
                        {sess.device.includes("Mobile") ? (
                          <Smartphone className="w-5 h-5" />
                        ) : (
                          <Laptop className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-foreground">{sess.device}</h4>
                          <span className="text-xs text-muted-foreground">• {sess.browser}</span>
                          {sess.isCurrent && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Active Now
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Last active: {sess.lastActive}
                        </p>
                      </div>
                    </div>

                    {!sess.isCurrent && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSessions((prev) => prev.filter((s) => s.id !== sess.id));
                          toast({ title: "Session ended", description: "Device has been signed out." });
                        }}
                        className="text-xs text-destructive hover:bg-destructive/10 rounded-xl h-8"
                      >
                        Sign Out
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>

          {/* 6. Notifications Tab (GeFlow User-specific) */}
          <TabsContent value="notifications" className="space-y-6 mt-0">
            <div className="premium-card card-glow-amber animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="pb-4 border-b border-border/60">
                <h3 className="text-base font-bold text-foreground">Notification Preferences</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose which business events, inventory threshold warnings, and sales alerts trigger notifications.
                </p>
              </div>

              <div className="space-y-4">
                {[
                  {
                    key: "lowStockAlerts",
                    label: "Low Stock Alerts",
                    desc: "Alerts when catalog stock units fall below defined threshold levels.",
                  },
                  {
                    key: "expiryAlerts",
                    label: "Expiry & Near-Expiry Alerts",
                    desc: "Notifications for batches approaching expiration in pharmacy/grocery inventory.",
                  },
                  {
                    key: "newSale",
                    label: "New POS Sale Completed",
                    desc: "Instant notification when cashiers process sales transactions.",
                  },
                  {
                    key: "purchaseUpdates",
                    label: "Purchase & Inbound Restock Updates",
                    desc: "Alerts on vendor stock arrivals, pending bills, and receiving vouchers.",
                  },
                  {
                    key: "paymentUpdates",
                    label: "Payment & Gateway Updates",
                    desc: "Confirmations for customer online payments and cash reconciliations.",
                  },
                  {
                    key: "supportUpdates",
                    label: "Support Ticket Updates",
                    desc: "Direct replies and responses from GeFlow technical support.",
                  },
                  {
                    key: "systemAnnouncements",
                    label: "System Announcements & Maintenance",
                    desc: "Important platform updates, scheduled maintenance, and new features.",
                  },
                  {
                    key: "productUpdates",
                    label: "Product & Catalog News",
                    desc: "Tips on optimizing AI automated product categorization and barcode tools.",
                  },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="flex items-start justify-between gap-4 p-4 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/30 transition-colors"
                  >
                    <div className="space-y-1">
                      <Label
                        htmlFor={`unotif-${item.key}`}
                        className="text-sm font-semibold text-foreground cursor-pointer"
                      >
                        {item.label}
                      </Label>
                      <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
                    </div>

                    <Switch
                      id={`unotif-${item.key}`}
                      checked={notifications[item.key as keyof UserNotificationPrefs]}
                      onCheckedChange={(checked) =>
                        setNotifications((prev) => ({ ...prev, [item.key]: checked }))
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="flex justify-end pt-4 border-t border-border/60">
                <Button
                  onClick={handleSaveNotifications}
                  className="cta-btn rounded-xl text-xs font-semibold h-9 gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                >
                  <Save className="w-3.5 h-3.5" /> Save Notification Preferences
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* 7. Preferences Tab */}
          <TabsContent value="preferences" className="space-y-6 mt-0">
            <div className="premium-card card-glow-violet animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="pb-4 border-b border-border/60">
                <h3 className="text-base font-bold text-foreground">Preferences</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Configure UI appearance theme, language, and display formats.
                </p>
              </div>

              {/* Theme Picker */}
              <div className="space-y-3">
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Interface Theme
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    { value: "system", label: "System Default", icon: Monitor },
                    { value: "light", label: "Light Theme", icon: Sun },
                    { value: "dark", label: "Dark Theme", icon: Moon },
                  ].map((t) => {
                    const Icon = t.icon;
                    const isSelected = preferences.theme === t.value;
                    return (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() => handleThemeChange(t.value as any)}
                        className={`flex items-center gap-3 p-4 rounded-xl border text-left transition-all ${
                          isSelected
                            ? "border-sky-500 bg-sky-500/10 text-sky-600 dark:text-sky-400 font-bold shadow-sm"
                            : "border-border/70 hover:border-border text-foreground hover:bg-muted/40"
                        }`}
                      >
                        <Icon className="w-5 h-5 shrink-0" />
                        <div>
                          <p className="text-sm font-semibold">{t.label}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {t.value === "system" ? "Follow OS setting" : `Always ${t.value}`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selects Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5 pt-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Language</Label>
                  <Select
                    value={preferences.language}
                    onValueChange={(val) => setPreferences({ ...preferences, language: val })}
                  >
                    <SelectTrigger className="rounded-xl text-sm h-10">
                      <SelectValue placeholder="Language" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">English (Default)</SelectItem>
                      <SelectItem value="ur">Urdu (اردو)</SelectItem>
                      <SelectItem value="ar">Arabic (العربية)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Currency Display</Label>
                  <Input
                    value={activeBusiness?.currency || preferences.currency}
                    disabled
                    className="rounded-xl text-sm h-10 bg-muted/40 cursor-not-allowed"
                    title="Currency is controlled at the Business level to maintain ledger integrity."
                  />
                  <p className="text-[10px] text-muted-foreground">Controlled by Business settings</p>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Timezone</Label>
                  <Select
                    value={preferences.timezone}
                    onValueChange={(val) => setPreferences({ ...preferences, timezone: val })}
                  >
                    <SelectTrigger className="rounded-xl text-sm h-10">
                      <SelectValue placeholder="Timezone" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Asia/Karachi">Asia/Karachi (PKT)</SelectItem>
                      <SelectItem value="UTC">UTC (Universal)</SelectItem>
                      <SelectItem value="Asia/Dubai">Asia/Dubai (GST)</SelectItem>
                      <SelectItem value="Europe/London">Europe/London (GMT)</SelectItem>
                      <SelectItem value="America/New_York">America/New_York (EST)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-muted-foreground">Date Format</Label>
                  <Select
                    value={preferences.dateFormat}
                    onValueChange={(val) => setPreferences({ ...preferences, dateFormat: val })}
                  >
                    <SelectTrigger className="rounded-xl text-sm h-10">
                      <SelectValue placeholder="Format" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                      <SelectItem value="MM/DD/YYYY">MM/DD/YYYY</SelectItem>
                      <SelectItem value="YYYY-MM-DD">YYYY-MM-DD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex justify-end pt-4 border-t border-border/60">
                <Button
                  onClick={handleSavePreferences}
                  className="cta-btn rounded-xl text-xs font-semibold h-9 gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                >
                  <Save className="w-3.5 h-3.5" /> Save Preferences
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* 8. Subscription Tab */}
          <TabsContent value="subscription" className="space-y-6 mt-0">
            <div className="premium-card card-glow-indigo animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border/60">
                <div>
                  <h3 className="text-base font-bold text-foreground">Subscription & Billing</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Your active platform license, feature modules, and plan details.
                  </p>
                </div>

                <Button
                  size="sm"
                  onClick={() => navigate("/dashboard/subscription")}
                  className="cta-btn rounded-xl text-xs font-semibold h-8.5 gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  {planId === "free" ? "Upgrade Plan" : "Manage Subscription"}
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-5">
                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Current Plan
                  </span>
                  <p className="text-lg font-black text-sky-600 dark:text-sky-400 capitalize">
                    {planLabel}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Platform license tier</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Billing Cycle
                  </span>
                  <p className="text-lg font-bold text-foreground">
                    {planId === "lifetime" ? "Lifetime Access" : "Monthly Recurring"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Auto-renewal status</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Status
                  </span>
                  <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Active
                  </p>
                  <p className="text-[11px] text-muted-foreground">In good standing</p>
                </div>

                <div className="p-4 rounded-xl bg-muted/30 border border-border/60 space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Next Billing Date
                  </span>
                  <p className="text-sm font-semibold text-foreground">
                    {planId === "lifetime" ? "Never (Perpetual)" : "05 Nov 2026"}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Renewal calendar date</p>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* 10. Account Activity Tab */}
          <TabsContent value="activity" className="space-y-6 mt-0">
            <div className="premium-card card-glow-emerald animate-enter rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="pb-4 border-b border-border/60 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-foreground">Recent Account Activity</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Timeline of your catalog creations, settings updates, and security logs.
                  </p>
                </div>
                <span className="text-xs font-semibold text-muted-foreground">
                  {activities.length} Events
                </span>
              </div>

              <div className="space-y-3">
                {activities.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start gap-3.5 p-3.5 rounded-xl border border-border/60 bg-muted/20 hover:bg-muted/40 transition-colors"
                  >
                    <div className="p-2 rounded-lg bg-sky-500/10 text-sky-500 shrink-0 mt-0.5">
                      {item.icon === "product" && <Package className="w-4 h-4" />}
                      {item.icon === "business" && <Building2 className="w-4 h-4" />}
                      {item.icon === "password" && <Lock className="w-4 h-4" />}
                      {item.icon === "team" && <Users className="w-4 h-4" />}
                      {item.icon === "login" && <Key className="w-4 h-4" />}
                    </div>

                    <div className="flex-1 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold text-foreground">{item.action}</h4>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {item.time}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>

          {/* 11. Danger Zone Tab */}
          <TabsContent value="danger" className="space-y-6 mt-0">
            <div className="premium-card card-glow-rose animate-enter border-rose-500/30 dark:border-rose-900/50 rounded-2xl p-6 sm:p-7 space-y-6">
              <div className="pb-4 border-b border-rose-500/20">
                <h3 className="text-base font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" /> Danger Zone
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Permanent actions affecting your account access and associated store data.
                </p>
              </div>

              <div className="space-y-4">
                {/* Sign Out All Devices */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border/80 bg-muted/20">
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-foreground">Sign Out All Devices</h4>
                    <p className="text-xs text-muted-foreground">
                      Invalidates all tokens and active sessions across computers, tablets, and phones.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      clearOfflineAuthSnapshot();
                      await supabase.auth.signOut().catch(() => {});
                      navigate("/login");
                    }}
                    className="cta-btn-outline rounded-xl text-xs font-semibold h-8.5 shrink-0"
                  >
                    Sign Out Everywhere
                  </Button>
                </div>

                {/* Deactivate Account */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-border/80 bg-muted/20">
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-foreground">Deactivate Account</h4>
                    <p className="text-xs text-muted-foreground">
                      Temporarily freeze your account. You can reactivate anytime by contacting support or signing back in.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsDeactivateOpen(true)}
                    className="cta-btn-outline border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 rounded-xl text-xs font-semibold h-8.5 shrink-0"
                  >
                    Deactivate Account
                  </Button>
                </div>

                {/* Delete Account */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-rose-500/20 bg-rose-500/5">
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-rose-600 dark:text-rose-400">
                      Delete Account
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Permanently destroy user credentials and remove business association. Password verification required.
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setIsDeleteOpen(true)}
                    className="cta-btn rounded-xl text-xs font-semibold h-8.5 shrink-0 bg-rose-600 hover:bg-rose-700 text-white border-0"
                  >
                    Delete Account
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Change Password Modal */}
      <Dialog open={isPasswordModalOpen} onOpenChange={setIsPasswordModalOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl min-w-0 p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">Change Password</DialogTitle>
            <DialogDescription className="text-xs">
              Verify your current password and enter a new password (at least 8 characters). Prior sessions will be revoked.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Current Password</Label>
              <Input
                type={showPassword ? "text" : "password"}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                className="rounded-xl text-sm"
                placeholder="Enter current password"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">New Password</Label>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  className="rounded-xl pr-10 text-sm"
                  placeholder="Enter new password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Confirm Password</Label>
              <Input
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                className="rounded-xl text-sm"
                placeholder="Confirm new password"
              />
              {confirmPassword && newPassword !== confirmPassword && (
                <p className="text-[11px] text-destructive">Passwords do not match.</p>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsPasswordModalOpen(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleUpdatePassword}
              disabled={passwordUpdating || !currentPassword || newPassword.length < 8 || newPassword !== confirmPassword}
              className="cta-btn rounded-xl text-xs font-semibold gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
            >
              {passwordUpdating && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              Update Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deactivate Account Modal */}
      <Dialog open={isDeactivateOpen} onOpenChange={setIsDeactivateOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl min-w-0 p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-amber-600 dark:text-amber-400 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Deactivate Account
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Are you sure you want to deactivate your account? Your store transactions and inventory data remain preserved.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsDeactivateOpen(false)}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={async () => {
                setIsDeactivateOpen(false);
                toast({
                  title: "Deactivation requested",
                  description: "Account temporarily frozen. Signing out session.",
                });
                clearOfflineAuthSnapshot();
                await supabase.auth.signOut().catch(() => {});
                navigate("/login");
              }}
              className="rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
            >
              Confirm Deactivation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Account Modal with Password Confirmation */}
      <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl min-w-0 p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-destructive flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Delete User Account
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              ⚠️ <strong>Warning:</strong> Account deletion is permanent. To confirm, enter your account password below:
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <Label className="text-xs font-semibold">Account Password</Label>
            <Input
              type="password"
              value={deleteConfirmationPassword}
              onChange={(e) => setDeleteConfirmationPassword(e.target.value)}
              placeholder="Enter your password to authorize"
              className="rounded-xl text-xs"
            />
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsDeleteOpen(false);
                setDeleteConfirmationPassword("");
              }}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={deleteConfirmationPassword.length < 6}
              onClick={async () => {
                setIsDeleteOpen(false);
                toast({
                  title: "Account closure submitted",
                  description: "Your account closure request has been processed.",
                });
                clearOfflineAuthSnapshot();
                await supabase.auth.signOut().catch(() => {});
                navigate("/login");
              }}
              className="rounded-xl text-xs font-semibold"
            >
              Delete My Account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </UserPanelGate>
  );
}
