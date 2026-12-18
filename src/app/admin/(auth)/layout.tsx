import { getBrandName } from "@/lib/store-settings";

/** Sign-in, second step and invitations: one narrow column, the store's name, nothing else. */
export default async function StaffAuthLayout({
  children,
}: LayoutProps<"/admin">) {
  const brand = await getBrandName();
  return (
    <main className="flex flex-1 flex-col items-center px-5 py-16 sm:py-24">
      <div className="flex w-full max-w-md flex-col gap-10">
        <p className="flex flex-col gap-1">
          <span className="font-display text-3xl">{brand}</span>
          <span className="text-sm text-taupe">Staff area</span>
        </p>
        {children}
      </div>
    </main>
  );
}
