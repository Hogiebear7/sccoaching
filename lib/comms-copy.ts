// The wording and layout of the getting-started, payment and owner emails (DRAFT wording: the owner approves it before COMMS_ENABLED is switched on). One
// place for every word, so changing a sentence is a one-line edit. Plain on purpose: one column, one link per email, no hard selling.
// Voice: app-only emails are from "The S&C Team" and use "we"; gym-member emails are from Conor, in the first person.
import { getConfiguredAppUrl } from "@/lib/app-config";
import type { EmailAudience } from "@/lib/email-audience";

export const BUSINESS_NAME = "S&C Performance Coaching";
export const BUSINESS_ADDRESS = "The Willows, Liscarton, Navan, Co. Meath, Ireland";
export const BUSINESS_EMAIL = "info@sandccoaching.com";
const SIGN_OFF_CONOR = "Conor\nS&C Performance Coaching";
const SIGN_OFF_TEAM = "The S&C Team";

// Brand colours (navy and gold, matching the app and website).
const NAVY = "#16294a";
const GOLD = "#e3b341";
const BLUE = "#1d4e9e";

export interface BuiltEmail {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const appUrl = () => (getConfiguredAppUrl() || "http://localhost:3000").replace(/\/$/, "");

interface Block {
  /** Paragraph text, or a list when an array. */
  p?: string;
  list?: string[];
  heading?: string;
  link?: { label: string; href: string };
}

function render(subject: string, blocks: Block[], footer: { reason: string; unsubscribeUrl?: string; unsubscribeLabel?: string }): BuiltEmail {
  const textParts: string[] = [];
  const htmlParts: string[] = [];
  for (const b of blocks) {
    if (b.heading) {
      textParts.push(b.heading.toUpperCase());
      htmlParts.push(`<h2 style="font-size:17px;margin:24px 0 6px;color:${NAVY};">${esc(b.heading)}</h2>`);
    }
    if (b.p) {
      textParts.push(b.p);
      htmlParts.push(`<p style="margin:0 0 14px;">${esc(b.p).replace(/\n/g, "<br>")}</p>`);
    }
    if (b.list) {
      textParts.push(b.list.map((l, i) => `${i + 1}. ${l}`).join("\n"));
      htmlParts.push(`<ol style="margin:0 0 14px;padding-left:20px;">${b.list.map((l) => `<li style="margin-bottom:6px;">${esc(l)}</li>`).join("")}</ol>`);
    }
    if (b.link) {
      textParts.push(`${b.link.label}: ${b.link.href}`);
      htmlParts.push(
        `<p style="margin:6px 0 18px;"><a href="${esc(b.link.href)}" style="display:inline-block;background:${GOLD};color:${NAVY};font-weight:700;text-decoration:none;padding:11px 20px;border-radius:8px;">${esc(b.link.label)}</a></p>`
      );
    }
  }
  const footerText = [
    footer.reason,
    `${BUSINESS_NAME}, ${BUSINESS_ADDRESS}`,
    footer.unsubscribeUrl ? `${footer.unsubscribeLabel ?? "Unsubscribe"}: ${footer.unsubscribeUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const logo = `${appUrl()}/brand/email-logo.png`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1f2937;">
<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 12px;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td align="center" style="background:${NAVY};border-bottom:4px solid ${GOLD};border-radius:10px 10px 0 0;padding:20px;"><table cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#ffffff;border-radius:10px;padding:10px 18px;"><img src="${esc(logo)}" width="180" alt="${esc(BUSINESS_NAME)}" style="display:block;border:0;height:auto;"></td></tr></table></td></tr>
<tr><td style="background:#fff;padding:24px;border-radius:0 0 10px 10px;font-size:15px;line-height:1.6;">${htmlParts.join("")}</td></tr>
<tr><td style="padding:14px 8px;font-size:12px;color:#6b7280;line-height:1.5;text-align:center;">${esc(footer.reason)}<br>${esc(BUSINESS_NAME)}, ${esc(BUSINESS_ADDRESS)}${
    footer.unsubscribeUrl ? `<br><a href="${esc(footer.unsubscribeUrl)}" style="color:${BLUE};">${esc(footer.unsubscribeLabel ?? "Unsubscribe")}</a>` : ""
  }</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text: `${textParts.join("\n\n")}\n\n--\n${footerText}`, html };
}

export interface JourneyContext {
  name: string;
  /** Signed link that stops getting-started emails. */
  unsubscribeUrl: string;
  /** True when the PAR-Q health check is switched on (lib/parq.ts parqRequired). */
  parqOn: boolean;
  /** Who this is, for the extra paragraphs in the welcome emails (lib/email-audience.ts). Optional: without it the email is the standard one. */
  audience?: EmailAudience;
}

const hi = (name: string) => `Hi ${name.split(" ")[0] || "there"},`;
const tipsFooter = (c: JourneyContext) => ({
  reason: "You're getting this because you joined S&C Performance Coaching.",
  unsubscribeUrl: c.unsubscribeUrl,
  unsubscribeLabel: "Stop these getting-started emails",
});

const GENERAL_GUIDANCE = "General guidance only, not medical advice.";

/** The extra paragraphs for one person: a goal line, then at most one health line. Empty for the standard email. */
export function tailoredBlocks(a: EmailAudience | undefined): Block[] {
  if (!a) return [];
  const out: Block[] = [];
  const sport = a.sport ? a.sport.slice(0, 60) : null;
  switch (a.goal) {
    case "Weight Loss":
      out.push({ p: "You chose weight loss as your goal. The steady way is two to three sessions a week, enough protein, and logging your meals in the app so your targets adjust to you. Small and regular beats big and occasional." });
      break;
    case "Build Muscle":
      out.push({ p: "You chose building muscle as your goal. Aim for two to three strength sessions a week, add a little weight or a rep when it feels easy, and eat enough protein. The app tracks your lifts so you can see it building." });
      break;
    case "Sports Performance":
      out.push({ p: sport ? `You told us you play ${sport}. Tell me where you want to take it and what your season looks like, and we'll build your training around it. Play like an athlete means train like one.` : "You chose sports performance as your goal. Tell me which sport and where you want to take it, and we'll build your training around it. Play like an athlete means train like one." });
      break;
    case "Injury Recovery":
      out.push({ p: "You chose injury recovery as your goal. Tell me what happened and what your physio or doctor has cleared you to do, and we'll train around it. There's no rush back." });
      break;
    case "General Health":
      out.push({ p: "You chose general health as your goal. Two to three sessions a week, a walk on the days between, and a regular daily check-in will do more than you'd expect." });
      break;
    case "Improve Fitness":
      out.push({ p: "You chose improving your fitness as your goal. Start lighter than you think and build up. Two to three sessions a week, week after week, is what makes the difference." });
      break;
    case "Improve Mobility":
      out.push({ p: "You chose improving mobility as your goal. We'll look at how you move in your warm-up and work from there. Strength through a full range of movement is a big part of it." });
      break;
    case "Maintenance":
      out.push({ p: "You chose maintenance as your goal. Two sessions a week, done consistently, is enough to hold on to what you've built, and we can push on from there whenever you like." });
      break;
    default:
      if (sport) out.push({ p: `You told us you play ${sport}. Tell me where you want to take it and we'll build your training around it.` });
  }
  switch (a.health) {
    case "pregnancy":
      out.push({ p: `Pregnant, or had a baby in the last year? There is a pregnancy and postnatal section in the app, and I can adapt any session for you. ${GENERAL_GUIDANCE} Check with your GP or midwife before you start, and tell me anything I should know.` });
      break;
    case "menopause":
      out.push({ p: `Going through perimenopause or menopause? Strength training can help, and the app has menopause support you can switch on. I can adapt sessions to how you're feeling. ${GENERAL_GUIDANCE} Check with your GP if you have any concerns.` });
      break;
    case "cycle":
      out.push({ p: `If you'd like to see how your energy and training change through the month, the app has an optional cycle tracker. It's private, and you can switch it on from your profile settings whenever you want. ${GENERAL_GUIDANCE}` });
      break;
  }
  return out;
}

export function journeyEmail(stepId: string, c: JourneyContext): BuiltEmail | null {
  const open: Block = { link: { label: "Open your dashboard", href: `${appUrl()}/dashboard` } };
  switch (stepId) {
    case "app-welcome":
      return render(
        "Welcome to S&C Performance Coaching",
        [
          { p: hi(c.name) },
          { p: "Thanks for joining. S&C is a training, nutrition and recovery app, built by a real coach and grounded in sports and health science, to help you train well and keep going." },
          { heading: "Three steps to get started" },
          {
            list: [
              "Open the app and fill in your profile: your goal, how many days you can train, and your weight.",
              "Log your first workout or your first meal. Both are quick, and you can come back to edit them.",
              "Do a daily check-in (sleep, soreness, how you feel). It takes about 30 seconds and tells you how ready you are to train.",
            ],
          },
          { heading: "What to expect" },
          { p: "The more you log, the more useful the app gets. Your readiness score, training load and calorie targets are all built from what you record, so give it a couple of weeks of honest logging and you'll start to see patterns." },
          { p: "You don't need to be perfect. An estimate is better than an empty log." },
          { heading: "Your data is yours" },
          { p: "We never sell your data or share it with advertisers." },
          { p: "Over the next few days we'll send a few short tips. If you have a question at any point, just reply to this email and one of the team will get back to you." },
          ...tailoredBlocks(c.audience),
          open,
          { p: SIGN_OFF_TEAM },
        ],
        tipsFooter(c)
      );
    case "app-how-it-works":
      return render(
        "How S&C works, in a minute",
        [
          { p: hi(c.name) },
          { p: "The app does three things, and they work best together." },
          { heading: "Log" },
          { p: "Record your workouts: weights, reps and sets, with supersets and a rest timer to keep you moving. Record your food too: you can search, scan a barcode, or take a photo of a label or meal, and you check what the app read before it's saved." },
          { heading: "Check in" },
          { p: "A daily check-in on sleep, soreness and how you feel gives you a readiness score and a seven-day view of your training load, so you know when to push and when to ease off." },
          { heading: "Adjust" },
          { p: "Your calorie and protein targets and your training can change as your data builds up, so what you see this month fits you better than what you saw on day one." },
          { heading: "A good first day" },
          { p: "Log one meal, log one workout, and do today's check-in. That's enough to get the app working for you." },
          open,
          { p: SIGN_OFF_TEAM },
        ],
        tipsFooter(c)
      );
    case "app-check-in":
      return render(
        "How are you getting on?",
        [
          { p: hi(c.name) },
          { p: "A quick check-in from us. You've had the app for a few days, and we wanted to see how you're settling in." },
          { p: "Starting a new routine brings up questions. If you've hit a snag, or just want to check you're set up properly, reply to this email and we'll get back to you." },
          { heading: "If you're not sure where to start" },
          { p: "Pick one thing. Log what you eat for a day, or do a daily check-in for a week. Small and regular beats big and occasional." },
          { p: "Don't worry about being perfect. Logging honestly and often is what makes it work." },
          open,
          { p: SIGN_OFF_TEAM },
        ],
        tipsFooter(c)
      );
    case "app-tip":
      return render(
        "One habit that makes the biggest difference",
        [
          { p: hi(c.name) },
          { p: "If you only build one habit, make it the daily check-in. It takes about 30 seconds, and over a week or two it shows you patterns in your sleep, soreness and energy that are hard to spot otherwise." },
          { p: "Then let it guide your sessions: push on the days you feel ready, and keep it lighter on the days you don't." },
          { heading: "A second small habit" },
          { p: "Log your weight regularly. Once a week is plenty. Your calorie targets are adjusted from your weight trend, so the more consistent the weigh-ins, the better the targets fit you." },
          open,
          { p: SIGN_OFF_TEAM },
        ],
        tipsFooter(c)
      );
    case "gym-welcome":
      return render(
        "Welcome to the gym",
        [
          { p: hi(c.name) },
          { p: "Welcome to S&C Performance Coaching. Your gym membership is active, and it includes the full app." },
          { heading: "Get set up" },
          {
            list: [
              "Open the app and check your profile, including your emergency contact. We need it before you can book a class.",
              ...(c.parqOn ? ["Complete the quick health check (it takes about two minutes) before your first session."] : []),
              "Go to Schedule and book your first class.",
            ],
          },
          { p: "Your first class is simple: we talk, I look at how you move during your warm-up, then you train at your level." },
          { p: "If you play a sport, tell me which one and where you want to take it, and I will build your training around it. If you have any injuries, health conditions or anything else I should know about before you train, reply to this email, message me in the app, or tell me in person." },
          ...tailoredBlocks(c.audience),
          open,
          { p: SIGN_OFF_CONOR },
        ],
        tipsFooter(c)
      );
    case "gym-booking":
      return render(
        "Booking and managing your classes",
        [
          { p: hi(c.name) },
          { p: "A few notes on using the app alongside the gym." },
          { p: "Book and cancel classes in the Schedule tab. You'll get a confirmation by email when you book." },
          { p: "On the day of a class, the app may ask you to do a quick check-in beforehand, so your coach can see how you're feeling." },
          { p: "Your workouts, food and recovery all sit in the same app, so your coach can see how you're doing." },
          open,
          { p: SIGN_OFF_CONOR },
        ],
        tipsFooter(c)
      );
    case "gym-anything-we-should-know":
      return render(
        "Anything I should know?",
        [
          { p: hi(c.name) },
          { p: "You've been with us for a few days now. Is there anything I should know about how you're getting on, or anything about your training, injuries or health that would help me coach you better?" },
          { p: "Just reply to this email or message me in the app. Both come straight to me." },
          { p: SIGN_OFF_CONOR },
        ],
        tipsFooter(c)
      );
    default:
      return null;
  }
}

// ── Payment emails (a service message: no unsubscribe, they're about the member's own payment). From the team, since they can reach any member. ──
export function paymentFailedEmail(name: string): BuiltEmail {
  return render(
    "Your membership payment didn't go through",
    [
      { p: hi(name) },
      { p: "We couldn't take your latest membership payment. This is usually an expired card or a bank block, and it's quick to fix." },
      { p: "Please check your payment details so your membership stays active. If you need a hand, reply to this email." },
      { link: { label: "Manage your membership", href: `${appUrl()}/dashboard/membership` } },
      { p: SIGN_OFF_TEAM },
    ],
    { reason: "You're getting this because it's about your S&C Performance Coaching membership payment." }
  );
}

export function membershipEndedEmail(name: string): BuiltEmail {
  return render(
    "Your membership has ended",
    [
      { p: hi(name) },
      { p: "Your S&C Performance Coaching membership has ended. Your account and your history are still there, and you can keep using the app on the free plan." },
      { p: "If this wasn't expected, or you'd like to come back, reply to this email and we'll sort it." },
      { link: { label: "Manage your membership", href: `${appUrl()}/dashboard/membership` } },
      { p: SIGN_OFF_TEAM },
    ],
    { reason: "You're getting this because it's about your S&C Performance Coaching membership." }
  );
}

// ── The New Year pass follow-up emails (owner-approved drafts 2026-12-07, signed by Conor). Timed from the first class, see lib/new-year-emails.ts. ──
export interface NewYearContext {
  name: string;
  /** Signed link that stops these emails. */
  unsubscribeUrl: string;
  parqOn: boolean;
  audience?: EmailAudience;
  /** Real numbers for the halfway and one-week-left emails. */
  used: number;
  left: number;
  total: number;
  endDate: string;
}

export const NEW_YEAR_STEP_IDS = ["ny-welcome", "ny-ready-to-book", "ny-first-week", "ny-halfway", "ny-one-week-left", "ny-last-day", "ny-follow-up"] as const;

export function newYearEmail(stepId: string, c: NewYearContext): BuiltEmail | null {
  const footer = { reason: "You're getting this because you bought the New Year pass at S&C Performance Coaching.", unsubscribeUrl: c.unsubscribeUrl, unsubscribeLabel: "Stop these emails" };
  const options: Block = { link: { label: "See your membership options", href: `${appUrl()}/dashboard/membership` } };
  switch (stepId) {
    case "ny-welcome":
      return render(
        "Your New Year 16 pass is ready",
        [
          { p: hi(c.name) },
          { p: "Thanks for joining the New Year special. You have 16 sessions to use over 6 weeks, and your 6 weeks start when you book your first class, or 10 days from today, whichever comes first." },
          { heading: "To get started" },
          {
            list: [
              "Open the app and check your profile, including your emergency contact. We need it before you can book.",
              ...(c.parqOn ? ["Complete the quick health check (about two minutes) before your first session."] : []),
              "Go to Schedule and book your first session.",
            ],
          },
          { p: "Your first session is simple: we talk, I look at how you move during your warm-up, then you train at your level." },
          { p: "If you play a sport, tell me which one and where you want to take it, and I will build your training around it. If you have any injuries, health conditions or anything else I should know about, reply to this email or message me in the app." },
          ...tailoredBlocks(c.audience),
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-ready-to-book":
      return render(
        "Ready to book your first session?",
        [
          { p: hi(c.name) },
          { p: "Your 16 sessions are waiting. Your 6 weeks start when you book your first one, or 10 days after you joined if you haven't booked by then, so now is a good time to pick one." },
          { p: "Open Schedule in the app and pick a time that suits you. If you are not sure which session to start with, reply and I will help you choose." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-first-week":
      return render(
        "How is your first week going?",
        [
          { p: hi(c.name) },
          { p: "You are a week in. How are you finding it? Is there anything about the sessions, the times or the app that I can make easier?" },
          { p: "A quick tip: if you can fit a second or third session into each week, the 16 fit comfortably into the 6 weeks and the results come faster. Just reply to this email or message me in the app. Both come straight to me." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-halfway":
      return render(
        "Halfway through your New Year pass",
        [
          { p: hi(c.name) },
          { p: "You are halfway through your 6 weeks. Here is where you are:" },
          { list: [`Sessions used: ${c.used} of ${c.total}`, `Sessions left: ${c.left}`, `Your pass ends on ${c.endDate}`] },
          { p: "If you are behind, that is fine. Book a couple of extra sessions this week and you will catch up. If you are ahead, keep going, you are building a real habit." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-one-week-left":
      return render(
        "One week left on your pass",
        [
          { p: hi(c.name) },
          { p: `Your 6 weeks end on ${c.endDate}, and you have ${c.left} session${c.left === 1 ? "" : "s"} to use before then. Book them now so none go to waste.` },
          { p: "If you want to keep going after that, there are semi-private membership options that carry on from where this finishes. You can see them here and choose what suits you." },
          options,
          { p: "If you have any questions about which one fits, reply and ask me." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-last-day":
      return render(
        "You did it",
        [
          { p: hi(c.name) },
          { p: "Today is the last day of your New Year pass. Six weeks of showing up is not easy, and you did it." },
          { p: "If you would like to carry on, you can join a semi-private membership today and keep your routine going with no gap." },
          options,
          { p: "Thank you for trusting me with your first weeks of the year." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "ny-follow-up":
      return render(
        "Still thinking about it?",
        [
          { p: hi(c.name) },
          { p: "Your pass finished last week. If you are still deciding what to do next, that is completely fine. If it helps, reply and tell me what you would like to get from your training, and I will tell you which option fits." },
          options,
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    default:
      return null;
  }
}

// ── The first-month pass follow-up emails (owner decision 2026-12-30: EUR 60 for the first month of Semi-Private, new people only). DRAFT wording from Conor; the owner
// approves it before COMMS_ENABLED is switched on. Timed from the first class, see lib/first-month-emails.ts. ──
export const FIRST_MONTH_STEP_IDS = ["fm-welcome", "fm-ready-to-book", "fm-first-week", "fm-halfway", "fm-one-week-left", "fm-last-day", "fm-follow-up"] as const;

export function firstMonthEmail(stepId: string, c: NewYearContext): BuiltEmail | null {
  const footer = { reason: "You're getting this because you bought the first-month offer at S&C Performance Coaching.", unsubscribeUrl: c.unsubscribeUrl, unsubscribeLabel: "Stop these emails" };
  const options: Block = { link: { label: "See your membership options", href: `${appUrl()}/dashboard/membership` } };
  const sessions = (n: number) => `${n} session${n === 1 ? "" : "s"}`;
  switch (stepId) {
    case "fm-welcome":
      return render(
        "Your first month is ready",
        [
          { p: hi(c.name) },
          { p: "Thanks for joining. You can train as often as you like for a month, and your month starts when you book your first class, or 10 days from today, whichever comes first." },
          { heading: "To get started" },
          {
            list: [
              "Open the app and check your profile, including your emergency contact. We need it before you can book.",
              ...(c.parqOn ? ["Complete the quick health check (about two minutes) before your first session."] : []),
              "Go to Schedule and book your first session.",
            ],
          },
          { p: "Your first session is simple: we talk, I look at how you move during your warm-up, then you train at your level." },
          { p: "If you play a sport, tell me which one and where you want to take it, and I will build your training around it. If you have any injuries, health conditions or anything else I should know about, reply to this email or message me in the app." },
          ...tailoredBlocks(c.audience),
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-ready-to-book":
      return render(
        "Ready to book your first session?",
        [
          { p: hi(c.name) },
          { p: "Your first month is waiting. It starts when you book your first session, or 10 days after you joined if you haven't booked by then, so now is a good time to pick one." },
          { p: "Open Schedule in the app and choose a time that suits you. If you are not sure which session to start with, reply and I will help you choose." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-first-week":
      return render(
        "How is your first week going?",
        [
          { p: hi(c.name) },
          { p: "You are a week in. How are you finding it? Is there anything about the sessions, the times or the app that I can make easier?" },
          { p: "A tip: two to three sessions a week, week after week, is what builds lasting results. Pick the days you know you can keep, and put them in your diary like appointments. Reply to this email or message me in the app. Both come straight to me." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-halfway":
      return render(
        "Halfway through your first month",
        [
          { p: hi(c.name) },
          { p: "You are halfway through your month. Here is where you are:" },
          { list: [`Sessions so far: ${c.used}`, `Your month ends on ${c.endDate}`] },
          { p: "If you have been fewer times than you hoped, there is plenty of time. Book this week's sessions now. If you are on a roll, keep it going, you are building a real habit." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-one-week-left":
      return render(
        "One week left of your first month",
        [
          { p: hi(c.name) },
          { p: `Your month ends on ${c.endDate}. You have been to ${sessions(c.used)} so far, and there is still time to fit more in.` },
          { p: "If you want to keep what you have built, semi-private memberships start from €160 a month and carry on from where this finishes. Two to three sessions a week is what builds lasting results, and there is a plan to match. You can see them here and choose what suits you." },
          options,
          { p: "If you have any questions about which one fits, reply and ask me." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-last-day":
      return render(
        "Your first month ends tomorrow",
        [
          { p: hi(c.name) },
          { p: `Your first month finishes on ${c.endDate}. You have been to ${sessions(c.used)}, and that is a good start.` },
          { p: "If you would like to carry on, you can join a semi-private membership today and keep your routine going with no gap." },
          options,
          { p: "Thank you for trusting me with your first weeks of the year." },
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    case "fm-follow-up":
      return render(
        "Still thinking about it?",
        [
          { p: hi(c.name) },
          { p: "Your first month finished last week. If you are still deciding what to do next, that is completely fine. If it helps, reply and tell me what you would like to get from your training, and I will tell you which option fits." },
          options,
          { p: SIGN_OFF_CONOR },
        ],
        footer
      );
    default:
      return null;
  }
}
