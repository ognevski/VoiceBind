import React, { useEffect, useState } from "react";

interface FolderAvatarProps {
  name: string;
  iconUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const PALETTE = [
  "from-[#0A84FF] to-[#5E5CE6]",
  "from-[#BF5AF2] to-[#FF375F]",
  "from-[#30D158] to-[#32ADE6]",
  "from-[#FF9F0A] to-[#FF453A]",
  "from-[#64D2FF] to-[#0A84FF]",
  "from-[#FF6482] to-[#BF5AF2]",
];

function hashColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PALETTE[h % PALETTE.length];
}

export const FolderAvatar: React.FC<FolderAvatarProps> = ({
  name,
  iconUrl,
  size = "sm",
  className = "",
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconUrl]);

  const sizeClass =
    size === "lg"
      ? "h-12 w-12 rounded-2xl text-lg"
      : size === "md"
        ? "h-8 w-8 rounded-xl text-sm"
        : "h-6 w-6 rounded-lg text-[11px]";

  const cleanUrl = iconUrl?.trim() ?? "";
  const initial = (name.trim().charAt(0) || "?").toUpperCase();

  if (cleanUrl && !imgFailed) {
    return (
      <img
        src={cleanUrl}
        alt={name}
        onError={() => setImgFailed(true)}
        className={`${sizeClass} shrink-0 object-cover border border-white/20 bg-black/30 ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} shrink-0 flex items-center justify-center bg-gradient-to-br ${hashColor(
        name
      )} font-bold text-white border border-white/25 shadow-inner ${className}`}
    >
      {initial}
    </div>
  );
};
