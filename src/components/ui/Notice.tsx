import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./Icon";

/* Status colours are named after stones: garnet (error), emerald (done), topaz (attention), sapphire (information). */
export type NoticeTone = "garnet" | "emerald" | "topaz" | "sapphire";

const tones: Record<NoticeTone, { box: string; icon: IconName }> = {
  garnet: { box: "bg-garnet-wash text-garnet border-garnet/30", icon: "alert" },
  emerald: {
    box: "bg-emerald-wash text-emerald border-emerald/30",
    icon: "check",
  },
  topaz: { box: "bg-topaz-wash text-topaz border-topaz/30", icon: "alert" },
  sapphire: {
    box: "bg-sapphire-wash text-sapphire border-sapphire/30",
    icon: "info",
  },
};

type Props = {
  tone: NoticeTone;
  title?: string;
  children: ReactNode;
  className?: string;
};

/** A message in the page. Errors are announced at once (role="alert"); the others politely. */
export function Notice({ tone, title, children, className }: Props) {
  const style = tones[tone];
  return (
    <div
      role={tone === "garnet" ? "alert" : "status"}
      className={cn(
        "flex gap-3 border-s-2 px-4 py-3.5 text-[0.9375rem]",
        style.box,
        className,
      )}
    >
      <Icon name={style.icon} size={20} className="mt-0.5" />
      <div className="flex flex-col gap-0.5 text-onyx">
        {title && <p className="font-medium">{title}</p>}
        <div className="text-onyx/85">{children}</div>
      </div>
    </div>
  );
}
