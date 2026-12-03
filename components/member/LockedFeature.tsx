import Link from "next/link";

// Shown in place of a feature this member's plan doesn't include, so nothing looks switched on that the server would refuse (lib/member-access.ts).
export function LockedFeature({ title, body, membershipLink = false }: { title: string; body: string; membershipLink?: boolean }) {
  return (
    <div className="panel p-6 text-center">
      <div aria-hidden="true" className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/[0.1] bg-white/[0.04] text-zinc-300">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="h-5 w-5">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
      </div>
      <p className="text-sm font-semibold text-zinc-100">{title}</p>
      <p className="mx-auto mt-1.5 max-w-[340px] text-[13px] leading-relaxed text-zinc-400">{body}</p>
      {membershipLink ? (
        <Link href="/dashboard/membership" className="btn-primary mt-4 inline-block px-5 py-2.5 text-sm">
          See memberships
        </Link>
      ) : null}
    </div>
  );
}
