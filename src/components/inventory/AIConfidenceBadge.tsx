import React from "react";
import { CheckCircle2, AlertTriangle, AlertCircle, UserCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ConfidenceLevel, FieldSource, FieldConfidenceDetail } from "@/types/aiProductIntelligence";
import { getConfidenceDisplay, getConfidenceLevel } from "@/lib/ai/confidenceThresholds";

function hasNonEmptyFieldValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number") return !Number.isNaN(value);
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some((v) => hasNonEmptyFieldValue(v));
  }
  return Boolean(value);
}

function isValidConfidenceLevel(value: unknown): value is ConfidenceLevel {
  return value === "high" || value === "medium" || value === "low";
}

function isValidScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

interface AIConfidenceBadgeProps {
  id?: string;
  level?: ConfidenceLevel;
  score?: number;
  source?: FieldSource;
  reason?: string;
  detail?: FieldConfidenceDetail;
  value?: unknown;
  size?: "sm" | "md";
  showScore?: boolean;
  showPercentage?: boolean;
  showIcon?: boolean;
  compact?: boolean;
  className?: string;
}

export const AIConfidenceBadge: React.FC<AIConfidenceBadgeProps> = ({
  id,
  level,
  score,
  source,
  reason,
  detail,
  value,
  size = "sm",
  showScore = false,
  showPercentage = false,
  showIcon = true,
  compact = false,
  className = "",
}) => {
  const effSource = detail?.source || source || "ai";
  const effReason = detail?.reason || reason;

  // Empty fields must NEVER render a confidence badge
  if (value !== undefined && !hasNonEmptyFieldValue(value)) {
    return null;
  }
  if (
    value === undefined &&
    detail !== undefined &&
    detail.value !== undefined &&
    !hasNonEmptyFieldValue(detail.value) &&
    effSource !== "user"
  ) {
    return null;
  }

  if (effSource === "user") {
    return (
      <Badge
        id={id}
        variant="outline"
        className={`h-5 px-1.5 gap-1 text-[10px] font-semibold whitespace-nowrap shrink-0 max-w-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30 ${className}`}
        title={effReason || "User Provided Value (Authoritative)"}
      >
        {showIcon && <UserCheck className="w-2.5 h-2.5 shrink-0" />}
        <span>User Defined</span>
      </Badge>
    );
  }

  // Reject explicitly invalid confidence metadata instead of fabricating a fallback
  const rawDetailLevel = detail?.confidence_level;
  if (rawDetailLevel !== undefined && !isValidConfidenceLevel(rawDetailLevel)) {
    return null;
  }
  if (level !== undefined && !isValidConfidenceLevel(level)) {
    return null;
  }

  const rawScore = detail?.confidence_score ?? score;
  if (rawScore !== undefined && !isValidScore(rawScore) && !isValidConfidenceLevel(rawDetailLevel) && !isValidConfidenceLevel(level)) {
    return null;
  }

  let effLevel: ConfidenceLevel | null = null;
  if (isValidConfidenceLevel(rawDetailLevel)) {
    effLevel = rawDetailLevel;
  } else if (isValidConfidenceLevel(level)) {
    effLevel = level;
  } else if (isValidScore(rawScore)) {
    effLevel = getConfidenceLevel(rawScore);
  }

  // Missing confidence metadata must NOT become a default badge
  if (!effLevel) {
    return null;
  }

  const effScore = isValidScore(rawScore) ? rawScore : undefined;
  const display = getConfidenceDisplay(effLevel);

  const getStyleAndIcon = () => {
    switch (effLevel) {
      case "high":
        return {
          bg: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
          icon: <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />,
          label: compact ? "High" : "✓ High Confidence",
        };
      case "medium":
        return {
          bg: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30",
          icon: <AlertTriangle className="w-2.5 h-2.5 shrink-0" />,
          label: compact ? "Review" : "⚠ Review Recommended",
        };
      case "low":
        return {
          bg: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30",
          icon: <AlertCircle className="w-2.5 h-2.5 shrink-0" />,
          label: compact ? "Low" : "⚠ Low Confidence",
        };
    }
  };

  const style = getStyleAndIcon();
  const scoreText = (showScore || showPercentage) && effScore !== undefined ? ` (${Math.round(effScore * 100)}%)` : "";
  const sizeClass = size === "md" ? "h-6 px-2 text-[11px]" : "h-5 px-1.5 text-[10px]";

  return (
    <Badge
      id={id}
      variant="outline"
      className={`${sizeClass} gap-1 font-semibold whitespace-nowrap shrink-0 max-w-full ${style.bg} ${className}`}
      title={effReason ? `Reliability Signal: ${effReason}` : display.description}
    >
      {showIcon && style.icon}
      <span>{style.label}{scoreText}</span>
    </Badge>
  );
};
