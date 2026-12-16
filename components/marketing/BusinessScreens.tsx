import Image from "next/image";

// Real screenshots of the staff area and the member pages, taken on a made-up sample gym (no real person or business appears in them). The dated folder is because pictures are
// cached for a year: new shots go in a new folder. Each one opens full size when pressed, so it can be read on a phone.
const DIR = "/marketing/business/2026-12";

const STAFF = [
  {
    file: "overview",
    title: "See the whole gym at a glance",
    body: "Open it in the morning and you know where you stand: members, new sign-ups, how full classes are and whose membership renews soon.",
    gain: "No spreadsheets to build, and nothing to add up by hand.",
    alt: "Staff overview page showing members, new sign-ups, attendances and how full classes are",
  },
  {
    file: "attendance",
    title: "Spot who is drifting away",
    body: "See how often each member has trained, and filter to the ones who have not been in for a while. The list exports to a spreadsheet.",
    gain: "You can send a friendly message before they cancel.",
    alt: "Attendance page listing members with their class counts and filters for members who have gone quiet",
  },
  {
    file: "briefings",
    title: "A report that writes itself",
    body: "Every Monday and every month you get a plain-English summary of bookings, attendance and your busiest hours, with anything worth a look picked out.",
    gain: "Decide your timetable on what actually happens, not on a hunch.",
    alt: "Weekly briefing page showing bookings, attendance, fill rate and busiest hours",
  },
  {
    file: "payments",
    title: "Get paid without chasing",
    body: "Set up your memberships and passes, then connect your own Stripe account. Members pay by card and get their membership by themselves, and the money goes straight to you.",
    gain: "Less admin at the desk and fewer awkward reminders.",
    alt: "Memberships and pricing page with a Connect Stripe button and a preview of what members see",
  },
] as const;

const MEMBER = [
  { file: "member-schedule", alt: "Member class schedule on a phone, with a class booked and another open to book" },
  { file: "member-home", alt: "Member home page on a phone, headed with the gym's own name" },
] as const;

function Shot({ file, alt, width, height, sizes }: { file: string; alt: string; width: number; height: number; sizes: string }) {
  return (
    <a href={`${DIR}/${file}.jpg`} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl border border-white/10 outline-offset-4">
      <Image src={`${DIR}/${file}.jpg`} alt={alt} width={width} height={height} sizes={sizes} className="h-auto w-full" />
    </a>
  );
}

export function BusinessScreens() {
  return (
    <>
      <div className="mt-12 flex flex-col gap-16">
        {STAFF.map((s, i) => (
          <article key={s.file} className="grid items-center gap-6 lg:grid-cols-12 lg:gap-10">
            <div className={`lg:col-span-7 ${i % 2 ? "lg:order-2" : ""}`}>
              <Shot file={s.file} alt={s.alt} width={1524} height={1200} sizes="(min-width: 1024px) 660px, 100vw" />
            </div>
            <div className="lg:col-span-5">
              <h3 className="text-headline text-[30px] text-zinc-50">{s.title}</h3>
              <p className="mt-3 text-base leading-relaxed text-zinc-300">{s.body}</p>
              <p className="mt-4 border-t-2 border-primary pt-3 text-base font-semibold text-zinc-50">{s.gain}</p>
            </div>
          </article>
        ))}
        <article className="grid items-center gap-6 lg:grid-cols-12 lg:gap-10">
          <div className="grid grid-cols-2 gap-4 lg:col-span-7">
            {MEMBER.map((m) => (
              <Shot key={m.file} file={m.file} alt={m.alt} width={780} height={1688} sizes="(min-width: 1024px) 320px, 50vw" />
            ))}
          </div>
          <div className="lg:col-span-5">
            <h3 className="text-headline text-[30px] text-zinc-50">What your members get</h3>
            <p className="mt-3 text-base leading-relaxed text-zinc-300">Your gym&apos;s name at the top, your classes to book in a couple of taps, and their training and recovery in the same place.</p>
            <p className="mt-4 border-t-2 border-primary pt-3 text-base font-semibold text-zinc-50">Members book themselves in, so your phone stops being the booking system.</p>
          </div>
        </article>
      </div>
      <p className="mt-10 text-sm text-zinc-400">Screenshots show a made-up sample gym. Press any picture to see it full size.</p>
    </>
  );
}
