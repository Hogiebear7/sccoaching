import Link from "next/link";

import { aiTopUpEnabled } from "@/lib/ai-topup";
import { stripeConnectEnabled } from "@/lib/gym-stripe";
import { requireStaffPage } from "@/lib/staff-auth";

// The instruction manual for a gym running on the platform. Plain, in the order a new gym owner needs it. It describes only what the platform does today.
export const metadata = { title: "Gym guide" };

const BASE_SECTIONS: { id: string; title: string; body: string[] }[] = [
  {
    id: "start",
    title: "Getting started",
    body: [
      "When you sign up, your gym is created in a waiting state and you are signed in as its owner. First add your gym's details (and your logo if you have it), then subscribe. Everything else opens as soon as the payment is confirmed, and your gym is listed in the directory members search.",
      "Open Gym setup in the Admin menu. It shows a checklist worked out from your real data, so a tick means the step is actually done. Every step is a button: press it and you go straight to the place where that step is done (a section further down the same page, or the page for classes, staff or members). A step that is already done says Edit, so you can change it later. The one step you cannot press is approval for the directory, because the platform team does that.",
    ],
  },
  {
    id: "branding",
    title: "Your logo and colour",
    body: [
      "In Gym setup, upload your logo (a .png, .jpg or .webp picture up to 1 MB) or paste a link to one that is already online, and pick one accent colour. Your members see both on the member website and in the S&C app the next time they open it.",
      "In the app, your colour replaces the S&C gold for your members: the tab bar, links, progress bars, badges and small highlights. On the app's light theme the colour is darkened a little if needed so it stays readable. The colour has to be readable on the dark background, so very dark colours are refused with a message. If you set nothing, members see the S&C look.",
      "Replace or remove your logo any time from the same place. The preview shows how it will look before you save.",
    ],
  },
  {
    id: "details",
    title: "Your gym's details",
    body: [
      "In Gym setup, under Your gym's details, write your tagline (one short line) and a description of who you train and what a first visit is like. These are shown in the gym directory once you are approved.",
      "Enter your gym's address and press Save details. We find it on the map for you, so members nearby can find you. If it says the address was not found, add the town or county and save again. You can also add your Eircode, which helps place your gym exactly.",
      "Your gym code is shown in the same section, and every member of your staff sees it at the bottom of the left-hand menu with a Copy button: eight characters like 1a2b-3c4d. Anyone can type it into the app (Find a gym) to find your gym straight away, so put it on your posters and social media. It is yours for good and never changes.",
      "Send member replies to is the email address that receives replies from your members. It starts as the email you signed up with, and you can change it to any address you like, including a free one such as Gmail. You can change it again at any time.",
      "Your email and phone number are shown to members in the gym search so they can get in touch. You can hide one of them, either your email or your phone number, but not both, because members always need a way to reach you. Hiding your email does not change where replies go.",
    ],
  },
  {
    id: "classes",
    title: "Classes and the timetable",
    body: [
      "Staff area, Classes. Create a class once, or as a repeating series, with its coach, time, capacity and place. Members book from the app and the website. You can see who is booked and mark attendance.",
      "Class types (Strength, Over 50s, Parent and Baby and so on) are your own. You start with none: in the Create a class form press + Add a new class type, type the name, and it is selected straight away. Another gym having a class type with the same name does not matter.",
      "Class workouts: when you build the workout for a class in the app, press Save as template to keep it, and Use a template to fill in another class from a saved one.",
    ],
  },
  {
    id: "exercises",
    title: "Exercises",
    body: [
      "Every gym and every member can see and use every exercise, so there is a big shared library to build workouts from. The Exercises page in the staff area is where you add your own exercises, with a short description and coaching cues.",
      "Each exercise shows who added it: S&C, your gym or another gym. You can edit or delete only the exercises your gym added. The exercises other gyms added, and S&C's own library, can be used but not changed. If one is not quite right, add your own version.",
    ],
  },
  {
    id: "people",
    title: "Coaches and members",
    body: [
      "Staff, in the Admin menu, is where you add coaches and choose each one's role. A coach sees the members they coach; an admin sees more. Give people the lowest role that lets them do their job.",
      "Invite members from the Members page, under Invite by email. Choose Many people to paste a list of emails or upload a file (a spreadsheet saved as CSV works), up to 100 at a time: you see what will happen to each address before anything is sent. They get a link, create their account and land in your gym. For your own website or social media, press Copy sign-up link in Gym setup: anyone who signs up through it joins your gym. Your members can never see another gym's members, classes or messages, and other gyms can never see yours.",
    ],
  },
  {
    id: "emails",
    title: "Emails to your members",
    body: [
      "The platform sends your members emails for you: invites, booking confirmations and reminders. They arrive in your gym's name, so a member sees \"Your Gym Name\" as the sender, not S&C. Gym setup shows an example of exactly what a member sees: who it is from, who it is to, where a reply goes and a sample message.",
      "When a member replies, the reply goes to the address in Send member replies to (see Your gym's details). The member sends that reply from their own email straight to your inbox, so any address works, Gmail included.",
      "Emails are sent from one shared sending address, with your gym's name on it. A free address such as Gmail cannot be used to send from. When an email arrives, the receiving mail service checks that the sender's domain approved whoever sent it. Gmail only approves Google's own computers, so an email sent as you@gmail.com by our system would be rejected or land in spam. That is a different thing from replies, which are not checked.",
      "If you own a website domain (for example yourgym.ie) you can have emails sent from your own address, such as hello@yourgym.ie. In Gym setup, type your domain and the part before the @, then add the few records shown to your domain where you bought it (copy and paste each value; send the page to whoever manages your website if you are not sure). We check them by ourselves and switch over once they are found, which can take up to a day.",
    ],
  },
  {
    id: "memberships",
    title: "Memberships and pricing",
    body: ["Memberships & Pricing is where you set your plans, packs and prices. Members choose a plan in the app or on the website. The money for your memberships goes to you through your own payment provider; the platform never receives it or holds it.",
      "Getting paid: in your own Stripe, Revolut or SumUp, create a payment link for a price (for example 50 euro for one class, or 500 euro every month). Copy the link. In Memberships & Pricing press Edit on that price, paste it into Your payment link and save. Members then see a Pay now button that takes them to your page. A price with no link shows Pay at the gym instead.",
      "Recording a payment: the platform cannot see into your payment account, so when money arrives (or someone pays cash), open that member under Members, find Record a payment, choose what they paid for and press Record payment. A pass pack adds the passes. A monthly or yearly price makes the membership active until the end of that period, and it stops by itself if you do not record the next payment. If a member cancels a repeating payment, cancel it in your own payment account as well.",
      "Passes: a pass lets a member book without a membership, but only the class types you ticked on that package. Tick none and it covers every class.",
      "It works in three steps: Add category (a heading), Add a package inside it (what the member gets), then set its prices. Every button sits where the new thing will appear. The What members see box beside the list shows the members' Membership page and updates after each change.",
      "Trial pass: when you add or edit a package you can tick Trial pass, for a one-off \"try the gym\" offer such as 3 classes for a single payment. Each member can buy it once, and only before they have paid for a membership. Once they have a membership it is hidden from their account. Set it to a one-off payment, then make it visible.",],
  },
  {
    id: "community",
    title: "Community",
    body: ["Your members have a community space inside your gym, plus private groups. Staff, Gym community shows anything members report so you can review and remove it."],
  },
  {
    id: "platform",
    title: "Your platform subscription",
    body: [
      "Your gym pays S&C a subscription to use the platform. In Gym setup, open Your subscription, choose Monthly or Yearly and press Subscribe. You pay on a secure payment page; your card details never touch the platform. After that, Pay or renew starts a renewal, and Manage card, invoices or cancel opens a page where you can update your card, download invoices and cancel. A yearly plan costs eleven months of the monthly price, so you get about one month free.",
      "Your price depends on your gym's size: up to 50 members, 51 to 100, 101 to 150, 151 to 300, 301 to 500, or more than 500 (members who have not been archived). Your plan follows the most members you had on two days in a row during your billing period, not the number on the day you pay. A single busy day does not move you up, but removing members before the end of the period does not lower it either. It only comes down when a whole period stayed lower. You are told by notification and email when you reach about 90% of the top of your plan and when you go over it, so a change is never a surprise.",
      "When you subscribe you are asked how many members your gym has. Give a rough number and include the people you are about to add: your price follows it (or your real member count, if that is higher). In your first week we read your real member count on day 6, day 7 and day 8 after your first payment. If you are more than 25% above what you told us and that puts you in a bigger plan on day 7 (or on day 8 after being over on day 6), you get a warning with 7 days to move up. If you have not by then, access to your gym is paused until you do. Nothing is deleted, and everything comes back as soon as you move up. If you think there has been a mistake, contact info@sandccoaching.com.",
      "If you pay yearly, we check once a month, on the day of the month you first paid. If the most members you have had on two days in a row this year is in a bigger plan than yours, you get the same warning, and moving up charges only the difference for the rest of the year. Taking members off does not clear it; moving up does.",
      "To move up a plan, open Gym setup, Platform subscription, and press Move up. You pay only the difference for the rest of this billing month, and your renewal date does not change. If the card cannot pay it, nothing changes and you can try again.",
      "Your renewal date is the day you first pay. If you pay on the 1st, you renew on the 1st of every month (on a yearly plan, once a year on that date).",
      "Money-back guarantee: if the platform is not right for you, ask the platform team within 14 days of your first payment (7 days for 151 to 300 members, 3 days for more than 300) and your latest payment is refunded and your subscription ended. After that you can still cancel at any time and keep access to the end of the period you paid for.",
      "If a payment is overdue you get a grace period of 14 days first. During grace, your admins see a banner with a Pay link for the whole period, and your coaches see it too in the second half. Members notice nothing. If it is still unpaid after the grace period, access is paused: members see that the gym is temporarily unavailable and staff see a Pay now button.",
      "Nothing is ever deleted. The moment the payment is made, everything comes back exactly as it was.",
    ],
  },
  {
    id: "ai",
    title: "AI features and fair use",
    body: [
      "Your members can use the app's AI features, such as the AI coach, food photo and description logging, meal ideas, programme generation and workout reviews. Each member has a fair-use allowance, and your gym has its own monthly allowance that depends on your plan size and covers everyone in the gym together.",
      "If your gym uses up its allowance, AI features pause for your members until it frees up. Everything else in the app keeps working, and other gyms are not affected. If this happens often, a bigger plan gives you a bigger allowance.",
    ],
  },
  {
    id: "app",
    title: "What your members get in the app",
    body: [
      "Members download the free S&C app and sign up to your gym using your invite link. Once their account is in your gym, whenever they open the app they see your gym's logo and colour, your class timetable and booking, your gym community and private groups, and messaging with your coaches.",
      "Training and wellbeing tools in the app include workouts and programmes, food and water logging, and a daily recovery check-in. Members can add today's check-in and edit yesterday's, but not older ones. On the community leaderboard members appear under an alias they choose instead of their name, and can filter the alias choices by male or female names.",
      "An account belongs to one gym at a time. A member who wants to join a different gym needs to use a different account for now.",
    ],
  },
  {
    id: "privacy",
    title: "Member privacy",
    body: [
      "Health and training information belongs to the member. Only the coaches and admins in your gym can see it, and only for members of your gym. Members can delete their own account at any time.",
      "Do not share staff logins. Create an account for each person so changes can be traced to who made them.",
    ],
  },
  {
    id: "help",
    title: "Getting help",
    body: ["If something is wrong or you are unsure, contact the platform team at the address you were given when you signed up. Say which gym you are and what you were doing, and include a screenshot if you can."],
  },
];

// Shown in the AI section only when top-ups are switched on for the platform (TENANT_AI_TOPUP_ENABLED), so the guide never describes something a gym cannot use yet.
const TOPUP_PARAGRAPHS = [
  "Top up your gym's AI allowance: once your gym is live and paid, Gym setup has a Want to top up your usage? card. Choose 10, 20 or 50 euros, or type another whole amount from 5 to 500 euros, and pay on a secure payment page. Your usage bar fills back up as soon as the payment is confirmed, usually within a minute.",
  "Gym setup shows your top-up credit as a percentage left, with the date it is valid until. Credit is only used once your normal monthly allowance has run out, and the credit that expires soonest is used first.",
  "A top-up is valid until the end of the following 30-day cycle: the cycles are counted in 30-day blocks from the day your gym first paid. So credit bought part-way through a cycle lasts the rest of that cycle and the whole of the next one. Anything left after that is lost, so top up for what you expect to use. Top-ups are not refunded. You are told this before you pay.",
  "You also get a Want to top up your usage? link in the emails and notifications that tell you your gym has used 80% of its allowance, or all of it.",
];

// Replace the two "how you get paid" paragraphs when automatic card payments are switched on (lib/gym-stripe.ts).
const CONNECT_PARAGRAPHS = [
  "Getting paid: open Memberships & Pricing and press Connect Stripe. Stripe's own pages ask for your details and your bank account, which takes a few minutes. If you stop part-way, press Continue with Stripe later. When the page says Card payments are on, members can pay in the app or on the website. There are no payment links to make. The money goes straight into your own Stripe account and Stripe's fees come out of it; the platform never receives or holds it.",
  "After a payment: the member gets their membership or passes by themselves, and monthly or yearly memberships renew by themselves. Sign in at stripe.com to see payments, make refunds and see when money reaches your bank. Only use Record a payment (under Members) when someone pays you outside the app, such as cash or a bank transfer.",
];

export default async function StaffGymGuidePage() {
  await requireStaffPage("staff.access");
  const SECTIONS = BASE_SECTIONS.map((section) => {
    if (section.id === "ai" && aiTopUpEnabled()) return { ...section, body: [...section.body, ...TOPUP_PARAGRAPHS] };
    if (section.id !== "memberships" || !stripeConnectEnabled()) return section;
    const body = section.body.filter((p) => !p.startsWith("Getting paid:") && !p.startsWith("Recording a payment:"));
    return { ...section, body: [body[0], ...CONNECT_PARAGRAPHS, ...body.slice(1)] };
  });
  return (
    <article className="max-w-2xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-zinc-50">Gym guide</h1>
        <p className="mt-1 text-sm text-zinc-400">How to run your gym on the platform. Start with the <Link href="/staff/gym-setup" className="underline underline-offset-2 hover:text-zinc-100">setup checklist</Link>.</p>
      </header>
      <nav aria-label="Guide contents">
        <ul className="flex flex-wrap gap-2 text-xs">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="rounded-full border border-white/15 px-3 py-1 text-zinc-300 hover:text-white">{s.title}</a>
            </li>
          ))}
        </ul>
      </nav>
      {SECTIONS.map((s) => (
        <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-24 space-y-2">
          <h2 id={`${s.id}-h`} className="text-lg font-semibold text-zinc-50">{s.title}</h2>
          {s.body.map((p) => (
            <p key={p.slice(0, 40)} className="text-sm leading-relaxed text-zinc-300">{p}</p>
          ))}
        </section>
      ))}
    </article>
  );
}
