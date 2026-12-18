import Link from "next/link";

export default function AdminNotFound() {
  return (
    <main className="flex flex-1 flex-col items-start gap-4 px-8 py-24">
      <h1 className="text-3xl">There is nothing at this address</h1>
      <p className="text-taupe">
        The page may have moved, or the link was mistyped.
      </p>
      <Link
        href="/admin"
        className="underline decoration-line underline-offset-4"
      >
        Go to the admin overview
      </Link>
    </main>
  );
}
