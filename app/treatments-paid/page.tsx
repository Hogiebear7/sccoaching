import type { Metadata } from "next";

export const metadata: Metadata = { title: "Treatment payment", robots: { index: false } };

// Where Stripe sends someone who paid (or gave up) from the phone app, which isn't signed in on this browser. The app shows the booking.
export default async function TreatmentsPaidPage({ searchParams }: { searchParams: Promise<{ paid?: string }> }) {
  const cancelled = (await searchParams).paid === "cancelled";
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center gap-3 px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">{cancelled ? "Nothing was booked" : "Thanks, payment received"}</h1>
      <p>{cancelled ? "You didn't finish paying. Close this page and pick a time again in the app." : "Close this page to go back to the app. Your appointment appears there as soon as the payment is confirmed, usually within a minute."}</p>
    </main>
  );
}
