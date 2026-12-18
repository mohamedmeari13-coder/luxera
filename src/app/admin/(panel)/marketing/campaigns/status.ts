import type { PillTone } from "@/components/admin/ui";

export const campaignStatus: Record<string, [string, PillTone]> = {
  draft: ["Draft", "neutral"],
  sending: ["Sending", "sapphire"],
  sent: ["Sent", "emerald"],
  cancelled: ["Stopped", "topaz"],
};
