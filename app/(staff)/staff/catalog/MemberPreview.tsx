"use client";

// "What members see": the real member Membership page in a small phone-sized box beside the list (app/(preview)/catalog-preview), reloaded after every change.
import { useState } from "react";

export type PreviewFocus = { categoryId: string | null; packageId: string | null; version: number };

export function MemberPreview({ focus, ownPublicSite }: { focus: PreviewFocus; ownPublicSite: boolean }) {
  // On narrower screens the box is closed until asked for; on wide screens it is always there.
  const [open, setOpen] = useState(false);
  const [restarts, setRestarts] = useState(0);
  const query = new URLSearchParams({ v: `${focus.version}-${restarts}` });
  if (focus.categoryId) query.set("c", focus.categoryId);
  if (focus.packageId) query.set("p", focus.packageId);

  return (
    <aside aria-label="What members see" className="order-first min-w-0 xl:order-none xl:sticky xl:top-4">
      <div className="panel p-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-base font-semibold">What members see</h3>
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-9 rounded-lg border border-border px-3 py-1.5 text-sm font-medium xl:hidden">
            {open ? "Close preview" : "Show preview"}
          </button>
          <button type="button" onClick={() => setRestarts((n) => n + 1)} className="hidden min-h-9 rounded-lg border border-border px-3 py-1.5 text-sm font-medium xl:block">
            Back to start
          </button>
        </div>
        <div className={`${open ? "block" : "hidden"} xl:block`}>
          <p className="px-1 pb-2 pt-1 text-xs leading-snug text-muted-foreground">
            The Membership page a new member gets when signed in on the website. Click through it. Nothing can be bought here.
          </p>
          <iframe
            key={query.toString()}
            title="Preview of the members' Membership page"
            src={`/catalog-preview?${query.toString()}`}
            className="mx-auto block h-[min(640px,calc(100vh-230px))] min-h-[420px] w-full max-w-[420px] rounded-xl border border-border bg-[#0a1526]"
          />
          {ownPublicSite ? (
            <p className="px-1 pt-2 text-xs leading-snug text-muted-foreground">
              The prices on your public home page and Classes page are written into those pages and do not change from here.
            </p>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
