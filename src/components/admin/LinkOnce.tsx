import type { FormState } from "@/lib/forms";

/** An invitation link returned by a form, shown once to be copied and sent by hand. */
export function LinkOnce({ state }: { state: FormState }) {
  const link = state.values?.link;
  if (!link) return null;
  return (
    <label className="flex w-full flex-col gap-1 text-sm font-medium">
      Invitation link
      <input
        readOnly
        value={link}
        dir="ltr"
        className="h-10 w-full rounded-[var(--radius-control)] border border-onyx bg-pearl px-3 text-[0.9375rem]"
      />
    </label>
  );
}
