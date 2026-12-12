import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { usePlan } from "@/hooks/usePlan";
import { usePlatformFeatures } from "@/hooks/usePlatformFeatures";
import { useToast } from "@/hooks/use-toast";
import { useAiAssistantMobileSettings } from "@/hooks/useAiAssistantMobileSettings";
import { AiAssistantAvatarBadge } from "@/components/ai/AiAssistantAvatarBadge";
import { useNavigate } from "react-router-dom";
import {
  Sparkles,
  Send,
  Loader2,
  BarChart3,
  BookOpen,
  Bot,
  User as UserIcon,
  Trash2,
  Crown,
  Globe,
  Plus,
  MessageSquare,
  X,
  AlertCircle,
  Clock,
  ChevronRight,
  ChevronLeft,
  PanelLeft,
  ShieldAlert,
  RefreshCw,
} from "lucide-react";
import {
  AIMode,
  AIChatMessage,
  AIChatSession,
  ResolvedAgentContext,
  resolveActiveAgentContext,
  sendAgentAssistantMessage,
  fetchLiveBusinessAnalytics,
  loadStoredAISessions,
  saveStoredAISessions,
  createNewAISession,
  deleteStoredAISession,
  getPlanChatLimit,
  detectQueryLanguage,
  BusinessAnalyticsContext,
  isModeAllowedForPlan,
  getRequiredPlanForMode,
  formatToProfessionalBullets,
} from "@/lib/aiAssistantService";

interface LanguageOption {
  id: string;
  label: string;
  flag: string;
  badge: string;
}

const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { id: "english", label: "English (UK) (Default)", flag: "🇬🇧", badge: "English (UK)" },
  { id: "auto", label: "Auto Detect (Global)", flag: "🌐", badge: "Auto" },
  { id: "roman_urdu", label: "Roman Urdu (Urdu in English)", flag: "🇵🇰", badge: "Roman Urdu" },
  { id: "urdu", label: "اردو (Urdu)", flag: "🇵🇰", badge: "اردو" },
  { id: "arabic", label: "العربية (Arabic)", flag: "🇸🇦", badge: "العربية" },
  { id: "spanish", label: "Español (Spanish)", flag: "🇪🇸", badge: "Español" },
  { id: "french", label: "Français (French)", flag: "🇫🇷", badge: "Français" },
  { id: "german", label: "Deutsch (German)", flag: "🇩🇪", badge: "Deutsch" },
  { id: "chinese", label: "中文 (Chinese Simplified)", flag: "🇨🇳", badge: "中文" },
  { id: "chinese_traditional", label: "繁體中文 (Chinese Traditional)", flag: "🇹🇼", badge: "繁體中文" },
  { id: "hindi", label: "हिन्दी (Hindi)", flag: "🇮🇳", badge: "हिन्दी" },
  { id: "hinglish", label: "Hinglish (Hindi in English)", flag: "🇮🇳", badge: "Hinglish" },
  { id: "bengali", label: "বাংলা (Bengali)", flag: "🇧🇩", badge: "বাংলা" },
  { id: "portuguese", label: "Português (Portuguese)", flag: "🇧🇷", badge: "Português" },
  { id: "russian", label: "Русский (Russian)", flag: "🇷🇺", badge: "Русский" },
  { id: "japanese", label: "日本語 (Japanese)", flag: "🇯🇵", badge: "日本語" },
  { id: "korean", label: "한국어 (Korean)", flag: "🇰🇷", badge: "한국어" },
  { id: "turkish", label: "Türkçe (Turkish)", flag: "🇹🇷", badge: "Türkçe" },
  { id: "italian", label: "Italiano (Italian)", flag: "🇮🇹", badge: "Italiano" },
  { id: "vietnamese", label: "Tiếng Việt (Vietnamese)", flag: "🇻🇳", badge: "Tiếng Việt" },
  { id: "indonesian", label: "Bahasa Indonesia", flag: "🇮🇩", badge: "Indonesia" },
  { id: "malay", label: "Bahasa Melayu", flag: "🇲🇾", badge: "Melayu" },
  { id: "persian", label: "فارسی (Persian / Farsi)", flag: "فارسی", badge: "فارسی" },
  { id: "pashto", label: "پښتو (Pashto)", flag: "🇦🇫", badge: "پښتو" },
  { id: "punjabi", label: "پنجابی / ਪੰਜਾਬੀ (Punjabi)", flag: "🇵🇰", badge: "پنجابی" },
  { id: "roman_punjabi", label: "Roman Punjabi (Punjabi in English)", flag: "🇵🇰", badge: "Roman Punjabi" },
  { id: "sindhi", label: "سنڌي (Sindhi)", flag: "🇵🇰", badge: "سنڌي" },
  { id: "tamil", label: "தமிழ் (Tamil)", flag: "🇮🇳", badge: "தமிழ்" },
  { id: "telugu", label: "తెలుగు (Telugu)", flag: "🇮🇳", badge: "తెలుగు" },
  { id: "marathi", label: "मराठी (Marathi)", flag: "🇮🇳", badge: "मराठी" },
  { id: "dutch", label: "Nederlands (Dutch)", flag: "🇳🇱", badge: "Nederlands" },
  { id: "polish", label: "Polski (Polish)", flag: "🇵🇱", badge: "Polski" },
  { id: "swedish", label: "Svenska (Swedish)", flag: "🇸🇪", badge: "Svenska" },
  { id: "greek", label: "Ελληνικά (Greek)", flag: "🇬🇷", badge: "Ελληνικά" },
  { id: "hebrew", label: "עבריت (Hebrew)", flag: "🇮🇱", badge: "עברית" },
  { id: "swahili", label: "Kiswahili (Swahili)", flag: "🇰🇪", badge: "Kiswahili" },
  { id: "tagalog", label: "Filipino (Tagalog)", flag: "🇵🇭", badge: "Filipino" },
  { id: "thai", label: "ไทย (Thai)", flag: "🇹🇭", badge: "ไทย" },
  { id: "czech", label: "Čeština (Czech)", flag: "🇨🇿", badge: "Čeština" },
  { id: "romanian", label: "Română (Romanian)", flag: "🇷🇴", badge: "Română" },
  { id: "hungarian", label: "Magyar (Hungarian)", flag: "🇭🇺", badge: "Magyar" },
  { id: "ukrainian", label: "Українська (Ukrainian)", flag: "🇺🇦", badge: "Українська" },
  { id: "norwegian", label: "Norsk (Norwegian)", flag: "🇳🇴", badge: "Norsk" },
  { id: "danish", label: "Dansk (Danish)", flag: "🇩🇰", badge: "Dansk" },
  { id: "finnish", label: "Suomi (Finnish)", flag: "🇫🇮", badge: "Suomi" },
];

interface ModeMeta {
  id: AIMode;
  moduleCode: string;
  label: string;
  icon: typeof BarChart3;
  desc: string;
  color: string;
  versionBadge: string;
  isDefaultV1: boolean;
}

const MODES: ModeMeta[] = [
  {
    id: "analyst",
    moduleCode: "F-AI-ANALYST",
    label: "Analyst",
    icon: BarChart3,
    desc: "Sales velocity, profits & stock analytics",
    color: "text-sky-500 bg-sky-500/10",
    versionBadge: "Live",
    isDefaultV1: true,
  },
  {
    id: "knowledge",
    moduleCode: "F-AI-KNOWLEDGE",
    label: "Knowledge",
    icon: BookOpen,
    desc: "System policies, POS rules & workflows",
    color: "text-emerald-500 bg-emerald-500/10",
    versionBadge: "Live",
    isDefaultV1: true,
  },
  {
    id: "operator",
    moduleCode: "F-AI-OPERATOR",
    label: "Operator",
    icon: Sparkles,
    desc: "Automated PO drafting & stock reorder actions",
    color: "text-violet-500 bg-violet-500/10",
    versionBadge: "V3",
    isDefaultV1: false,
  },
  {
    id: "advisor",
    moduleCode: "F-AI-ADVISOR",
    label: "Advisor",
    icon: Crown,
    desc: "Strategic margin & elasticity advisor",
    color: "text-amber-500 bg-amber-500/10",
    versionBadge: "V3",
    isDefaultV1: false,
  },
];

const STARTERS: Record<AIMode, string[]> = {
  analyst: [
    "What is my net profit and sales performance this month?",
    "Which products are low in stock or out of stock?",
    "How can I increase my store sales and average order value?",
    "How are live cooking dishes and made-on-order items handled in POS?",
  ],
  operator: [
    "Draft a purchase order for my low-stock items",
    "Summarize today's sales transactions and cashier drawer status",
    "Check inventory levels and generate a vendor reorder list",
    "Highlight slow-moving products to clear with discounts",
  ],
  knowledge: [
    "How does the POS terminal calculate tax and item discounts?",
    "How do product variety price matrices work in inventory and POS?",
    "How do cashier vs manager staff permissions work?",
    "How do I update business currency and tax rates in Settings?",
  ],
  advisor: [
    "Give me 5 practical ways to increase my sales and revenue",
    "Which high-demand items should I purchase in bulk?",
    "What inventory risks or expiry dates should I watch?",
  ],
};

const ROMAN_URDU_STARTERS: Record<AIMode, string[]> = {
  analyst: [
    "Meri dukan ka is mahine ka saaf munafa aur bikri kitni hai?",
    "Konsi cheezon ka stock khatam ya kam ho raha hai?",
    "Dukan ki sale aur bikri barhanay ke liye kya hikmat-e-amli hai?",
    "Restaurant kitchen aur made-on-order dishes ka stock kaise manage hota hai?",
  ],
  operator: [
    "Kam stock walay items ki purchase order list banao",
    "Aaj ki sales transactions ka hisab aur cashier balance dikhao",
    "Stock check karke reorder list banao",
  ],
  knowledge: [
    "POS counter par bill, discount aur variety popup kaise kaam karta hai?",
    "Dukan ki currency aur tax settings kaise badlein?",
    "Cashier aur manager ke staff roles aur permissions kaise set karein?",
  ],
  advisor: [
    "Munafa barhanay ke 5 asaan aur solid tareeqay batao",
    "Konsa samaan wholesale me zyada khareedna chahiye?",
    "Dukan ki bikri barhanay ka asaan tareeqa batao",
  ],
};

const URDU_STARTERS: Record<AIMode, string[]> = {
  analyst: [
    "اس مہینے کا کل خالص منافع اور فروخت کتنی ہے؟",
    "کون سی اشیاء کا اسٹاک کم یا ختم ہو رہا ہے؟",
    "دکان کی فروخت بڑھانے کے لیے تجاویز کیا ہیں؟",
  ],
  operator: [
    "کم اسٹاک والی اشیاء کا خریداری آرڈر تیار کریں",
    "آج کے بلوں کا آسان خلاصہ دکھائیں",
  ],
  knowledge: [
    "پی او ایس کاؤنٹر پر بل اور ڈسکاؤنٹ کیسے دیتے ہیں؟",
    "پراڈکٹ ورائٹیز اور پرائس میٹرکس کیسے کام کرتا ہے؟",
  ],
  advisor: [
    "منافع بڑھانے کے لیے 5 آسان اور مفید مشورے دیں",
    "زیادہ بکنے والا مال کون سا ہے؟",
  ],
};

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const AIAssistant: React.FC<Props> = ({ open, onOpenChange }) => {
  const { activeId, businesses, workspaceMode } = useActiveBusiness();
  const { plan, planId } = usePlan();
  const { rows: featureRows, isCodeEnabled, versionStamp } = usePlatformFeatures(planId);
  const { toast } = useToast();
  const { settings: aiMobileSettings } = useAiAssistantMobileSettings();
  const navigate = useNavigate();
  const [mode, setMode] = useState<AIMode>("analyst");
  const [selectedLanguage, setSelectedLanguage] = useState<string>(() => {
    const saved = localStorage.getItem("geflow_ai_selected_language");
    if (saved && saved !== "roman_urdu" && SUPPORTED_LANGUAGES.some((l) => l.id === saved)) {
      return saved;
    }
    return "english";
  });

  // Multi-chat sessions state
  const [sessions, setSessions] = useState<AIChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 640 : true
  );
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [executionStage, setExecutionStage] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [liveAnalytics, setLiveAnalytics] = useState<BusinessAnalyticsContext | null>(null);

  // Step 19: Controlled backend agent context & error/retry state
  const [agentContext, setAgentContext] = useState<ResolvedAgentContext | null>(null);
  const [agentContextLoading, setAgentContextLoading] = useState<boolean>(false);
  const [requestError, setRequestError] = useState<{
    message: string;
    code?: string;
    retryable?: boolean;
    query: string;
    idempotencyKey: string;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const activeBizIdRef = useRef<string | null>(activeId);
  const contextSeqRef = useRef<number>(0);
  const contextAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const inFlightSubmitRef = useRef<boolean>(false);

  useEffect(() => {
    activeBizIdRef.current = activeId;
  }, [activeId]);

  const activeBiz = businesses.find((b) => b.id === activeId);
  const chatLimit = getPlanChatLimit(planId);
  const isAtChatLimit = Number.isFinite(chatLimit) && sessions.length >= chatLimit;

  // Active session helper
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = useMemo(() => activeSession?.messages || [], [activeSession]);

  const handleLanguageChange = (newLang: string) => {
    setSelectedLanguage(newLang);
    localStorage.setItem("geflow_ai_selected_language", newLang);
    const langObj = SUPPORTED_LANGUAGES.find((l) => l.id === newLang);
    toast({
      title: "Agent Language Updated",
      description: `GeFlow AI Agent will now analyze and respond in ${langObj?.label || newLang}.`,
    });
  };

  const visibleModes = useMemo(() => {
    const hasRow = (code: string) =>
      featureRows.some((r) => String(r.module_code || "").toUpperCase() === code);
    const filtered = MODES.filter((m) => {
      if (hasRow(m.moduleCode)) {
        return isCodeEnabled(m.moduleCode);
      }
      return m.isDefaultV1;
    });
    return filtered.length > 0 ? filtered : MODES.filter((m) => m.isDefaultV1);
  }, [featureRows, isCodeEnabled, versionStamp]);

  // Auto-reset mode if currently selected mode is not allowed or disabled by Feature Control
  useEffect(() => {
    const modeStillVisible = visibleModes.some((m) => m.id === mode);
    if (!modeStillVisible || !isModeAllowedForPlan(mode, planId)) {
      setMode(visibleModes[0]?.id || "analyst");
    }
  }, [planId, mode, visibleModes]);

  // Load user & sessions strictly isolated to active business
  useEffect(() => {
    let cancelled = false;
    const targetBizId = activeId;
    setRequestError(null);
    setExecutionStage(null);
    setLoading(false);
    inFlightSubmitRef.current = false;
    chatAbortRef.current?.abort();

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (cancelled || activeBizIdRef.current !== targetBizId) return;
      if (user) {
        setCurrentUserId(user.id);
        const stored = loadStoredAISessions(targetBizId, user.id);
        const limit = getPlanChatLimit(planId);

        // Check if user came after a fresh login session
        const sessionKey = `geflow_ai_login_chat_${user.id}`;
        const hasSessionStarted = sessionStorage.getItem(sessionKey);

        if (!hasSessionStarted) {
          sessionStorage.setItem(sessionKey, "true");
          if (stored.length < limit) {
            const fresh = createNewAISession("New Chat", "analyst", targetBizId);
            const updated = [fresh, ...stored];
            setSessions(updated);
            setActiveSessionId(fresh.id);
            saveStoredAISessions(updated, targetBizId, user.id);
            return;
          }
        }

        if (stored.length > 0) {
          setSessions(stored);
          setActiveSessionId(stored[0].id);
        } else {
          const initial = createNewAISession("New Chat", "analyst", targetBizId);
          setSessions([initial]);
          setActiveSessionId(initial.id);
          saveStoredAISessions([initial], targetBizId, user.id);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeId, planId]);

  const refreshAgentContext = useCallback(
    async (targetBusinessId: string | null) => {
      const seq = ++contextSeqRef.current;
      contextAbortRef.current?.abort();

      if (!targetBusinessId) {
        setAgentContextLoading(false);
        setAgentContext({
          success: false,
          httpStatus: 400,
          availability_status: "unavailable",
          availability_code: "INVALID_BUSINESS_CONTEXT",
          availability_reason: "Select or register an active store business to connect its specialized AI agent.",
          business: null,
          actor: null,
          agent: null,
          resolved_at: new Date().toISOString(),
        });
        return;
      }

      const controller = new AbortController();
      contextAbortRef.current = controller;
      setAgentContextLoading(true);
      setAgentContext(null);

      try {
        const resolved = await resolveActiveAgentContext(targetBusinessId, controller.signal);
        if (contextSeqRef.current !== seq || activeBizIdRef.current !== targetBusinessId) {
          return;
        }
        setAgentContext(resolved);
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        if (contextSeqRef.current !== seq || activeBizIdRef.current !== targetBusinessId) {
          return;
        }
        setAgentContext({
          success: false,
          httpStatus: 503,
          availability_status: "temporarily_unavailable",
          availability_code: "TEMPORARY_RUNTIME_ERROR",
          availability_reason: err?.message || "Unable to reach agent resolution service.",
          business: null,
          actor: null,
          agent: null,
          resolved_at: new Date().toISOString(),
        });
      } finally {
        if (contextSeqRef.current === seq && activeBizIdRef.current === targetBusinessId) {
          setAgentContextLoading(false);
        }
      }
    },
    []
  );

  // Refresh controlled agent context & live analytics when dialog opens, business switches, or workspace mode changes
  useEffect(() => {
    if (!open) return;
    refreshAgentContext(activeId);

    if (activeId) {
      const targetBiz = activeId;
      fetchLiveBusinessAnalytics(targetBiz).then((ctx) => {
        if (activeBizIdRef.current === targetBiz) {
          setLiveAnalytics(ctx);
        }
      });
    } else {
      setLiveAnalytics(null);
    }

    const handleBusinessSwitch = () => {
      setRequestError(null);
      refreshAgentContext(activeBizIdRef.current);
    };
    window.addEventListener("geflow:business-changed", handleBusinessSwitch);
    return () => {
      window.removeEventListener("geflow:business-changed", handleBusinessSwitch);
      contextAbortRef.current?.abort();
    };
  }, [open, activeId, workspaceMode, refreshAgentContext]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  useEffect(() => {
    if (open) {
      if (typeof window !== "undefined" && window.innerWidth < 640) {
        setShowHistory(false);
      }
      const timer = setTimeout(() => inputRef.current?.focus(), 150);
      return () => clearTimeout(timer);
    }
  }, [open, mode, activeSessionId]);

  // Start a new chat session with plan limit enforcement
  const handleCreateNewChat = () => {
    if (isAtChatLimit) {
      toast({
        title: "Chat History Limit Reached",
        description: `Your ${plan?.label || planId.toUpperCase()} plan allows a maximum of ${chatLimit} saved chats. Please delete an older chat or upgrade your plan to start a new chat.`,
        variant: "destructive",
      });
      return;
    }

    const fresh = createNewAISession("New Chat", mode, activeId);
    const updated = [fresh, ...sessions];
    setSessions(updated);
    setActiveSessionId(fresh.id);
    saveStoredAISessions(updated, activeId, currentUserId);
    toast({
      title: "New Chat Opened",
      description: "Started a fresh business inquiry session.",
    });
  };

  // Delete a specific chat session (like ChatGPT / Gemini)
  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const remaining = deleteStoredAISession(sessionId, activeId, currentUserId);
    setSessions(remaining);
    setDeleteConfirmId(null);

    if (activeSessionId === sessionId) {
      if (remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
      } else {
        const fresh = createNewAISession("New Chat", mode, activeId);
        setSessions([fresh]);
        setActiveSessionId(fresh.id);
        saveStoredAISessions([fresh], activeId, currentUserId);
      }
    }

    toast({
      title: "Chat Deleted",
      description: "Conversation removed from your history.",
    });
  };

  const handleSelectMode = (selectedMode: AIMode) => {
    const meta = MODES.find((m) => m.id === selectedMode);
    if (meta && !isCodeEnabled(meta.moduleCode)) {
      toast({
        title: `${meta.label} Model Disabled`,
        description: "This AI capability is currently turned off in Admin Feature Control.",
      });
      return;
    }
    const isAllowed = isModeAllowedForPlan(selectedMode, planId);
    if (!isAllowed) {
      const { label } = getRequiredPlanForMode(selectedMode);
      toast({
        title: `${selectedMode.toUpperCase()} Model Locked`,
        description: `This AI model is available on the ${label} plan. Upgrade your subscription to unlock it.`,
      });
      return;
    }
    setMode(selectedMode);
  };

  const isAgentBlocked =
    !agentContextLoading &&
    agentContext !== null &&
    (agentContext.availability_status === "unavailable" ||
      agentContext.availability_status === "access_restricted");

  const send = useCallback(
    async (text: string, retryIdempotencyKey?: string) => {
      const content = text.trim();
      if (!content || loading || inFlightSubmitRef.current) return;

      const requestBusinessId = activeId;
      if (!requestBusinessId) {
        setRequestError({
          message: "No active business selected. Switch to an active store before messaging GeFlow AI.",
          code: "INVALID_BUSINESS_CONTEXT",
          retryable: false,
          query: content,
          idempotencyKey: retryIdempotencyKey || `ui_${Date.now()}`,
        });
        return;
      }

      if (agentContextLoading || isAgentBlocked) {
        return;
      }

      inFlightSubmitRef.current = true;
      const isRetry = Boolean(retryIdempotencyKey);
      const idempotencyKey =
        retryIdempotencyKey || `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const currentMsgs = activeSession?.messages || [];
      let nextMessages = currentMsgs;
      let newTitle = activeSession?.title || "Business Inquiry";
      const targetSessionId = activeSession?.id || `chat_${Date.now()}`;

      if (!isRetry) {
        const userMsg: AIChatMessage = {
          role: "user",
          content,
          timestamp: new Date().toISOString(),
        };
        nextMessages = [...currentMsgs, userMsg];
        if (currentMsgs.length === 0 || newTitle === "New Chat" || newTitle === "New Business Query") {
          newTitle = content.length > 32 ? `${content.substring(0, 32)}…` : content;
        }

        setSessions((prev) => {
          const updated = prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  title: newTitle,
                  updatedAt: new Date().toISOString(),
                  messages: nextMessages,
                }
              : s
          );
          saveStoredAISessions(updated, requestBusinessId, currentUserId);
          return updated;
        });
        setInput("");
      }

      setRequestError(null);
      setLoading(true);
      setExecutionStage(
        agentContext?.agent?.agent_name
          ? `Validating authorization & routing to ${agentContext.agent.agent_name}…`
          : "Validating organization access & resolving category agent…"
      );

      chatAbortRef.current?.abort();
      const chatController = new AbortController();
      chatAbortRef.current = chatController;

      try {
        let effectiveLanguage = "english";
        const isExplicitDropdown =
          selectedLanguage && selectedLanguage !== "english" && selectedLanguage !== "auto";

        if (isExplicitDropdown) {
          effectiveLanguage = selectedLanguage;
        } else {
          const detectedMsgLang = detectQueryLanguage(content, nextMessages);
          if (detectedMsgLang && detectedMsgLang !== "english" && detectedMsgLang !== "other") {
            effectiveLanguage = detectedMsgLang;
          }
        }

        const result = await sendAgentAssistantMessage({
          businessId: requestBusinessId,
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          mode,
          selectedLanguage: effectiveLanguage,
          idempotencyKey,
          requestedAgentId: agentContext?.agent?.agent_id,
          signal: chatController.signal,
        });

        // Guard against race conditions if user switched active business mid-flight
        if (activeBizIdRef.current !== requestBusinessId) {
          return;
        }

        if (result.context) {
          setAgentContext(result.context);
        }

        if (!result.success || !result.reply) {
          setRequestError({
            message: result.error || "Unable to complete agent request.",
            code: result.code,
            retryable: Boolean(result.retryable),
            query: content,
            idempotencyKey,
          });
          return;
        }

        const formattedReply = formatToProfessionalBullets(result.reply) || result.reply.trim();
        const assistantMsg: AIChatMessage = {
          role: "assistant",
          content: formattedReply,
          timestamp: new Date().toISOString(),
          meta: {
            language: effectiveLanguage,
            model: result.agentName
              ? `${result.agentName} (${result.agentId || "Agent"})`
              : `GeFlow AI Agent (${planId.toUpperCase()})`,
            agentId: result.agentId,
            agentName: result.agentName,
            categoryId: result.categoryId,
            correlationId: result.correlation_id,
          },
        };

        setSessions((prev) => {
          const updated = prev.map((s) => {
            if (s.id === targetSessionId) {
              const baseMsgs = s.messages.length >= nextMessages.length ? s.messages : nextMessages;
              return {
                ...s,
                title: newTitle,
                updatedAt: new Date().toISOString(),
                messages: [...baseMsgs, assistantMsg],
              };
            }
            return s;
          });
          saveStoredAISessions(updated, requestBusinessId, currentUserId);
          return updated;
        });
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return;
        }
        if (activeBizIdRef.current !== requestBusinessId) {
          return;
        }
        setRequestError({
          message: err?.message || "A temporary error occurred while contacting the GeFlow AI agent.",
          code: "TEMPORARY_RUNTIME_ERROR",
          retryable: true,
          query: content,
          idempotencyKey,
        });
      } finally {
        inFlightSubmitRef.current = false;
        if (activeBizIdRef.current === requestBusinessId) {
          setLoading(false);
          setExecutionStage(null);
          setTimeout(() => inputRef.current?.focus(), 100);
        }
      }
    },
    [
      loading,
      activeId,
      agentContextLoading,
      isAgentBlocked,
      activeSession,
      selectedLanguage,
      mode,
      agentContext,
      currentUserId,
      planId,
    ]
  );

  const activeMode = MODES.find((m) => m.id === mode) || MODES[0];

  const currentStarters =
    selectedLanguage === "roman_urdu"
      ? ROMAN_URDU_STARTERS[mode] || ROMAN_URDU_STARTERS.analyst
      : selectedLanguage === "urdu"
      ? URDU_STARTERS[mode] || URDU_STARTERS.analyst
      : STARTERS[mode] || STARTERS.analyst;

  const currentPlaceholder =
    selectedLanguage === "roman_urdu"
      ? "Apni dukan ke munafa, bikri, stock ya operations ke baray me poochiye..."
      : selectedLanguage === "urdu"
      ? "دکان کے منافع، اسٹاک، فروخت یا پالیسی کے بارے میں سوال پوچھیں..."
      : "Ask anything about store sales, net profit, low stock, or POS rules...";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-ai-demo="true"
        data-testid="ai-assistant-dialog"
        className="max-sm:inset-0 max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:w-screen max-sm:!max-w-none max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:rounded-none max-sm:border-0 sm:w-full sm:max-w-4xl sm:h-[88vh] p-0 overflow-hidden flex flex-col gap-0 border-border bg-card shadow-2xl sm:rounded-3xl min-w-0"
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle className="sr-only">GeFlow Business AI Agent</DialogTitle>
        <DialogDescription className="sr-only">
          Autonomous business intelligence and operations agent for retail, restaurant, and inventory management.
        </DialogDescription>

        {/* Hidden screen-reader agent status for accessibility & integration verification */}
        <span data-testid="agent-status-badge" className="sr-only">
          {agentContextLoading
            ? "Checking Agent…"
            : agentContext?.availability_status === "available" && agentContext.agent
            ? `${agentContext.agent.agent_id} • Available`
            : agentContext?.availability_status === "access_restricted"
            ? "Access Restricted"
            : agentContext?.availability_status === "temporarily_unavailable"
            ? "Temporarily Unavailable"
            : agentContext?.agent?.agent_id
            ? `${agentContext.agent.agent_id} • Unavailable`
            : "Unavailable"}
        </span>

        {/* Top Header Bar (ChatGPT Mobile Clean Single Row: History Toggle, New Chat, Language) */}
        <div className="flex items-center justify-between gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 pr-11 sm:px-4 sm:py-3 sm:pr-12 border-b border-border bg-card shrink-0 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {/* Sidebar toggle icon button */}
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className={`h-9 w-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                showHistory
                  ? "bg-primary/10 border-primary/30 text-sky-600 dark:text-sky-400"
                  : "bg-background border-border text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
              title={showHistory ? "Hide chat history" : "Show chat history"}
              aria-label={showHistory ? "Hide chat history" : "Expand chat history sidebar"}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            {/* New Chat CTA Button */}
            <button
              type="button"
              onClick={handleCreateNewChat}
              disabled={isAtChatLimit}
              className="h-9 px-3 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold disabled:opacity-40 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0"
              title={isAtChatLimit ? "Chat limit reached for plan" : "Start a new conversation"}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Chat</span>
            </button>
          </div>

          {/* Language Selector Dropdown */}
          <div className="flex items-center gap-1.5 h-9 bg-background border border-border rounded-xl px-2.5 text-xs shadow-xs hover:border-primary/50 transition-colors min-w-0 shrink-0">
            <Globe className="h-3.5 w-3.5 text-primary flex-shrink-0" />
            <select
              value={selectedLanguage}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="bg-transparent font-semibold text-foreground text-xs focus:outline-none cursor-pointer max-w-[115px] sm:max-w-[175px] truncate border-0"
              aria-label="Select AI Assistant Language"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.id} value={lang.id} className="bg-card text-foreground">
                  {lang.flag} {lang.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Main Body with Split View (Sidebar History + Chat Panel) */}
        <div className="flex-1 flex overflow-hidden relative min-h-0 min-w-0 bg-background">
          {/* Mobile History Scrim Backdrop */}
          {showHistory && (
            <div
              onClick={() => setShowHistory(false)}
              className="sm:hidden absolute inset-0 z-20 bg-black/60 backdrop-blur-[1px]"
              aria-hidden="true"
            />
          )}

          {/* History Sidebar (ChatGPT / Gemini style - strictly opaque on mobile overlay) */}
          {showHistory && (
            <div
              data-testid="ai-history-sidebar"
              className="w-72 max-w-[85vw] sm:w-72 border-r border-border bg-card flex flex-col shrink-0 overflow-hidden z-30 absolute sm:relative inset-y-0 left-0 shadow-2xl sm:shadow-none"
            >
              {/* Sidebar Header */}
              <div className="p-3 border-b border-border flex items-center justify-between bg-card">
                <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                  <MessageSquare className="h-4 w-4 text-sky-500" />
                  <span>Chat Sessions</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-muted-foreground font-mono">
                    {sessions.length} / {Number.isFinite(chatLimit) ? chatLimit : "∞"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowHistory(false)}
                    className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                    title="Collapse history sidebar"
                    aria-label="Collapse history sidebar"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span className="hidden sm:inline text-[10px]">Collapse</span>
                  </button>
                </div>
              </div>

              {/* Chat Limit Notification / Upgrade Banner */}
              {isAtChatLimit && (
                <div className="p-2.5 bg-amber-500/10 border-b border-amber-500/20 text-xs flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-amber-800 dark:text-amber-200 leading-tight">
                    <p className="font-bold">Limit Reached ({chatLimit} Chats)</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      Delete older chats to create new ones, or upgrade plan.
                    </p>
                  </div>
                </div>
              )}

              {/* Sessions List */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {sessions.map((s) => {
                  const isActive = s.id === activeSession?.id;
                  const isConfirmingDelete = deleteConfirmId === s.id;

                  return (
                    <div
                      key={s.id}
                      onClick={() => {
                        setActiveSessionId(s.id);
                        if (window.innerWidth < 640) setShowHistory(false);
                      }}
                      className={`group relative rounded-xl p-2.5 text-left text-xs cursor-pointer transition flex items-center justify-between gap-2 border ${
                        isActive
                          ? "bg-primary/10 border-primary/30 text-foreground font-bold shadow-xs"
                          : "bg-transparent border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs leading-snug">{s.title || "Business Inquiry"}</p>
                        <p className="text-[10px] text-muted-foreground/75 flex items-center gap-1 mt-0.5">
                          <Clock className="h-2.5 w-2.5" />
                          <span>{new Date(s.updatedAt || s.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                          <span>&bull;</span>
                          <span>{s.messages.length} msg</span>
                        </p>
                      </div>

                      {/* Delete Option with Confirmation (ChatGPT style) */}
                      <div className="shrink-0 flex items-center">
                        {isConfirmingDelete ? (
                          <div
                            className="flex items-center gap-1 bg-destructive/10 p-1 rounded-md border border-destructive/20"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={(e) => handleDeleteSession(s.id, e)}
                              className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 transition"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteConfirmId(null);
                              }}
                              className="px-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDeleteConfirmId(s.id);
                            }}
                            className="p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                            title="Delete chat from history"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Sidebar Footer with Plan Limit Indicator */}
              <div className="p-3 border-t border-border bg-card text-[11px] text-muted-foreground space-y-2">
                <div className="flex items-center justify-between">
                  <span>Chat Storage:</span>
                  <span className="font-bold text-foreground">
                    {sessions.length} / {Number.isFinite(chatLimit) ? `${chatLimit} chats` : "Unlimited"}
                  </span>
                </div>
                {planId === "free" && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      navigate("/dashboard/subscription?plan=standard");
                    }}
                    className="w-full py-1.5 px-2 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 font-bold text-[10px] transition text-center flex items-center justify-center gap-1 border border-sky-500/20"
                  >
                    <Crown className="h-3 w-3" />
                    <span>Upgrade for 10+ Chats</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Right Area: Messages + Role Switcher + Composer */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-background overflow-hidden relative">
            {/* Clean Segmented Assistant Role Switcher */}
            <div className="px-3 py-2 border-b border-border/70 bg-card/60 shrink-0 min-w-0">
              <div
                className={`grid gap-1 p-1 rounded-xl bg-muted/60 border border-border/60 mx-auto w-full ${
                  visibleModes.length > 2 ? "max-w-lg grid-cols-2 sm:grid-cols-4" : "max-w-sm grid-cols-2"
                }`}
              >
                {visibleModes.map((m) => {
                  const Icon = m.icon;
                  const on = m.id === mode;

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleSelectMode(m.id);
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 px-2.5 text-xs font-semibold transition-all min-w-0 cursor-pointer ${
                        on
                          ? "bg-card text-foreground shadow-xs border border-border/70"
                          : "text-muted-foreground hover:text-foreground border border-transparent"
                      }`}
                    >
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${on ? "text-sky-500" : "text-muted-foreground"}`} />
                      <span className="truncate">{m.label}</span>
                      {!m.isDefaultV1 && (
                        <span className="text-[9px] px-1 py-0.2 rounded bg-violet-500/15 text-violet-600 dark:text-violet-400 font-bold shrink-0">
                          {m.versionBadge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Agent Availability / Access Restriction Banner */}
            {!agentContextLoading &&
              agentContext &&
              agentContext.availability_status !== "available" && (
                <div
                  data-testid="agent-availability-banner"
                  className={`mx-3 mt-2.5 rounded-xl border px-3 py-2.5 text-xs flex items-start justify-between gap-2 ${
                    agentContext.availability_status === "access_restricted"
                      ? "bg-destructive/10 border-destructive/25 text-destructive"
                      : "bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-200"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {agentContext.availability_status === "access_restricted" ? (
                      <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="font-bold">
                        {agentContext.availability_status === "access_restricted"
                          ? "Agent Access Restricted"
                          : agentContext.availability_status === "temporarily_unavailable"
                          ? "Agent Temporarily Unavailable"
                          : `${agentContext.agent?.agent_name || "Category AI Agent"} Unavailable`}
                      </p>
                      <p className="text-[11px] opacity-90 mt-0.5 break-words">
                        {agentContext.availability_reason}
                      </p>
                    </div>
                  </div>
                  {agentContext.availability_status === "temporarily_unavailable" && (
                    <button
                      type="button"
                      onClick={() => refreshAgentContext(activeId)}
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-background/80 border border-border text-[11px] font-bold hover:bg-background transition cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Recheck
                    </button>
                  )}
                </div>
              )}

            {/* Messages list */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 sm:p-5 space-y-4 bg-background min-h-0">
              {messages.length === 0 ? (
                <div className="min-h-full flex flex-col items-center justify-center text-center px-2 sm:px-4 py-4 max-w-xl mx-auto">
                  <AiAssistantAvatarBadge
                    avatarUrl={aiMobileSettings.avatar_url}
                    displayName={aiMobileSettings.display_name}
                    sizeClassName="h-12 w-12 rounded-2xl mb-3"
                    iconClassName="h-5 w-5"
                  />
                  <p className="font-semibold text-base sm:text-lg text-foreground">
                    How can I help today?
                  </p>

                  <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-2 w-full">
                    {currentStarters.map((s) => (
                      <button
                        key={s}
                        type="button"
                        disabled={loading || agentContextLoading || isAgentBlocked}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          send(s);
                        }}
                        className="text-left text-xs px-3.5 py-3 rounded-2xl border border-border/80 bg-card hover:border-primary/60 hover:bg-muted/40 disabled:opacity-50 disabled:cursor-not-allowed transition-all text-foreground font-medium flex items-center justify-between gap-2 group cursor-pointer"
                      >
                        <span className="line-clamp-2 leading-relaxed">{s}</span>
                        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, i) => (
                  <div
                    key={m.id || i}
                    className={`flex gap-3 ${m.role === "user" ? "flex-row-reverse" : ""}`}
                  >
                    {m.role === "user" ? (
                      <div className="h-8 w-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-primary text-primary-foreground">
                        <UserIcon className="h-4 w-4" />
                      </div>
                    ) : (
                      <AiAssistantAvatarBadge
                        avatarUrl={aiMobileSettings.avatar_url}
                        displayName={aiMobileSettings.display_name}
                        sizeClassName="h-8 w-8 rounded-lg"
                        iconClassName="h-4 w-4"
                      />
                    )}
                    <div
                      className={`rounded-2xl px-4 py-3 max-w-[85%] text-sm shadow-xs ${
                        m.role === "user"
                          ? "bg-primary text-primary-foreground font-medium rounded-tr-none"
                          : "bg-card border border-border text-foreground rounded-tl-none"
                      }`}
                    >
                      {m.role === "assistant" ? (
                        <div className="prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-headings:mt-2.5 prose-headings:mb-1.5 prose-headings:font-bold prose-ul:my-1.5 prose-li:my-0.5 text-foreground leading-relaxed">
                          <ReactMarkdown>{m.content}</ReactMarkdown>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                      )}
                    </div>
                  </div>
                ))
              )}

              {loading && (
                <div className="flex gap-3" data-testid="agent-loading-indicator">
                  <div className="h-8 w-8 rounded-lg flex items-center justify-center bg-gradient-to-br from-violet-500 to-sky-400 text-white flex-shrink-0">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="rounded-2xl px-4 py-3 bg-card border border-border flex items-center gap-2.5 text-sm text-muted-foreground shadow-xs">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                    <span>
                      {executionStage ||
                        (selectedLanguage === "roman_urdu"
                          ? "Dukan ka live hisab aur rules analyze kar raha hoon…"
                          : selectedLanguage === "urdu"
                          ? "دکان کے قواعد اور لائیو حساب کتاب کا تجزیہ ہو رہا ہے…"
                          : "Analyzing store ledger and formulating executive business directives…")}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Request Error Banner with Safe Idempotent Retry */}
            {requestError && (
              <div
                data-testid="agent-request-error"
                className="mx-3 mb-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span className="truncate font-medium">{requestError.message}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {requestError.retryable && !loading && (
                    <button
                      type="button"
                      onClick={() => send(requestError.query, requestError.idempotencyKey)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-destructive text-destructive-foreground text-[11px] font-bold hover:opacity-90 transition cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRequestError(null)}
                    className="p-1 rounded hover:bg-destructive/15 cursor-pointer"
                    aria-label="Dismiss error"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Composer (ChatGPT Mobile Clean Pill) */}
            <div className="px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 sm:py-3 bg-background shrink-0">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  send(input);
                }}
                className="flex items-end gap-2 bg-card rounded-3xl border border-border p-1.5 pl-3.5 focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/20 transition-all shadow-xs"
              >
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      send(input);
                    }
                  }}
                  disabled={agentContextLoading || isAgentBlocked}
                  rows={1}
                  placeholder={
                    isAgentBlocked
                      ? agentContext?.availability_reason || "Agent unavailable for this business."
                      : currentPlaceholder
                  }
                  className="flex-1 bg-transparent resize-none max-h-32 py-2 text-sm text-foreground focus:outline-none placeholder:text-muted-foreground disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={loading || agentContextLoading || isAgentBlocked || !input.trim()}
                  className="h-9 w-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-40 hover:opacity-90 active:scale-95 transition-all flex-shrink-0 cursor-pointer shadow-xs"
                  title="Send query to Business AI Agent"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </button>
              </form>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AIAssistant;
