import { useState, useEffect } from "react";
import { Sparkles } from "lucide-react";

interface AiAssistantAvatarBadgeProps {
  avatarUrl?: string | null;
  displayName?: string;
  sizeClassName?: string;
  iconClassName?: string;
  className?: string;
}

export function AiAssistantAvatarBadge({
  avatarUrl,
  displayName = "Maryam AI",
  sizeClassName = "h-10 w-10",
  iconClassName = "h-4 w-4",
  className = "",
}: AiAssistantAvatarBadgeProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const trimmed = typeof avatarUrl === "string" ? avatarUrl.trim() : "";

  if (trimmed && !imgError) {
    return (
      <span
        className={`relative inline-flex items-center justify-center rounded-full overflow-hidden border border-sky-400/50 bg-gradient-to-br from-violet-600 to-sky-500 shadow-md shrink-0 ${sizeClassName} ${className}`}
      >
        <img
          src={trimmed}
          alt={displayName}
          className="h-full w-full object-cover"
          onError={() => setImgError(true)}
        />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full bg-gradient-to-br from-violet-600 via-indigo-500 to-sky-500 text-white shadow-md shrink-0 border border-white/25 ${sizeClassName} ${className}`}
    >
      <Sparkles className={iconClassName} />
    </span>
  );
}
