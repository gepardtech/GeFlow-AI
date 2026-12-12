import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import UserPanelGate from "@/components/UserPanelGate";
import { usePlan } from "@/hooks/usePlan";
import { usePlatformFeatures } from "@/hooks/usePlatformFeatures";
import {
  FEATURE_GROUPS,
  VERSION_ROADMAP_META,
  ROADMAP_BY_CODE,
  resolveVersionTargetForModule,
} from "@/lib/featureCatalog";
import {
  Sparkles,
  CheckCircle2,
  ArrowRight,
  Layers,
  Shield,
  ShoppingCart,
  Package,
  Brain,
  Users,
  DollarSign,
  Truck,
  BarChart3,
  Globe,
  Cpu,
  Code2,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const GROUP_ICON: Record<string, any> = {
  pos: ShoppingCart,
  inventory: Package,
  ai: Brain,
  crm: Users,
  finance: DollarSign,
  purchases: Truck,
  reports: BarChart3,
  team: Shield,
  ecommerce: Globe,
  enterprise: Layers,
  hardware: Cpu,
  developer: Code2,
};

const VERSION_BADGE_CLASS: Record<string, string> = {
  v1: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  v2: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
  v3: "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30",
  v4: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  v5: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
};

const GROUP_TARGET_ROUTE: Record<string, string> = {
  pos: "/dashboard/pos",
  inventory: "/dashboard/inventory",
  crm: "/dashboard/customer-credits",
  finance: "/dashboard/reports",
  purchases: "/dashboard/purchases",
  reports: "/dashboard/reports",
  team: "/dashboard/team",
  enterprise: "/dashboard/businesses",
};

export const UserActiveFeatures = () => {
  const navigate = useNavigate();
  const { plan, planId } = usePlan();
  const { enabledModules, expansionModules, loading } = usePlatformFeatures(planId);

  const groupedByVersion = useMemo(() => {
    const order = ["v3", "v4", "v5", "v2", "v1"] as const;
    return order
      .map((ver) => {
        const meta = VERSION_ROADMAP_META.find((v) => v.version === ver)!;
        const items = enabledModules.filter((m) => {
          const resolved =
            m.version_target || resolveVersionTargetForModule(m.module_code, m.function_group);
          return resolved === ver;
        });
        return { meta, items };
      })
      .filter((section) => section.items.length > 0);
  }, [enabledModules]);

  return (
    <UserPanelGate pageTitle="Active Capabilities" module="capabilities">
      <div className="w-full space-y-6 min-w-0 pb-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                Active Capabilities
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">
                <CheckCircle2 className="h-3 w-3" /> {enabledModules.length} Live Modules
              </span>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Real-time modules and roadmap features enabled for your{" "}
              <span className="font-semibold text-foreground">{plan?.label || "Current"}</span> workspace.
            </p>
          </div>

          <div className="mobile-cta-row shrink-0">
            <Button
              onClick={() => navigate("/dashboard/pos")}
              className="cta-btn h-9 sm:h-10 px-3.5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold"
            >
              Open POS <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          </div>
        </div>

        {/* Summary Highlight Card */}
        <div className="premium-card card-glow-violet p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-sm text-foreground">
                {expansionModules.length} Future / Expansion Capabilities Unlocked
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Any feature toggled on or off in Admin Feature Control updates your workspace tools here immediately.
              </p>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <div key={idx} className="h-36 rounded-2xl bg-muted/40 animate-pulse" />
            ))}
          </div>
        ) : groupedByVersion.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center space-y-2">
            <p className="text-sm font-bold text-foreground">No additional capabilities active yet</p>
            <p className="text-xs text-muted-foreground">
              Contact your platform administrator to activate V2 Growth, V3 Automation, V4 Omnichannel, or V5 Enterprise modules.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {groupedByVersion.map(({ meta, items }) => (
              <section key={meta.version} className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold uppercase border ${
                        VERSION_BADGE_CLASS[meta.version] || VERSION_BADGE_CLASS.v1
                      }`}
                    >
                      {meta.badge}
                    </span>
                    <h2 className="text-sm sm:text-base font-bold text-foreground">{meta.title}</h2>
                  </div>
                  <span className="text-xs text-muted-foreground font-semibold">
                    {items.length} active
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {items.map((mod) => {
                    const Icon = GROUP_ICON[mod.function_group] || Layers;
                    const groupMeta = FEATURE_GROUPS.find((g) => g.key === mod.function_group);
                    const seedMeta = ROADMAP_BY_CODE.get(String(mod.module_code || "").toUpperCase());
                    const launchRoute =
                      (seedMeta?.user_route && seedMeta.user_route !== "/dashboard/features"
                        ? seedMeta.user_route
                        : GROUP_TARGET_ROUTE[mod.function_group]) || null;

                    return (
                      <div
                        key={mod.id || mod.module_code}
                        className="glass-card card-glow-sky p-4 rounded-2xl flex flex-col justify-between gap-3 min-w-0"
                      >
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="h-9 w-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                              <Icon className="h-4 w-4" />
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold uppercase shrink-0">
                              Active
                            </span>
                          </div>
                          <div>
                            <h3 className="font-bold text-sm text-foreground leading-snug">
                              {mod.name}
                            </h3>
                            <p className="text-[10px] font-mono text-muted-foreground mt-0.5">
                              {mod.module_code} • {groupMeta?.title || mod.function_group}
                            </p>
                          </div>
                          {mod.description && (
                            <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                              {mod.description}
                            </p>
                          )}
                        </div>

                        {launchRoute && (
                          <button
                            type="button"
                            onClick={() => navigate(launchRoute)}
                            className="w-full h-8 rounded-xl border border-border bg-card hover:bg-muted/60 text-xs font-bold text-foreground inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                          >
                            Open Workspace <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </UserPanelGate>
  );
};

export default UserActiveFeatures;
