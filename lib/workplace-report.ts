// The starter spreadsheet for a workplace gym and the email that tells the gym who has started and who has left. SERVER-ONLY.
//   All sign-ups   everyone who has attended their induction and paid, by start date
//   one tab a month ("Dec 2026"), each year's tabs in their own colour
//   Leavers        whose membership has ended, so their door access can be removed
import { findWorkplaceMembersByGym, hasEmailSend, isEmailSuppressed, saveGym, findGymById, updateWorkplaceMember, deleteWorkplaceMember } from "./db";
import { currentHourInGymTimeZone, gymLocalDateString } from "./class-time";
import { sendEmail } from "./email";
import type { GymRecord } from "./gyms-schema";
import { memberName, refreshStarters } from "./workplace";
import type { WorkplaceMemberRecord, WorkplaceSettings } from "./workplace-shared";

type Gym = GymRecord & { workplace: WorkplaceSettings };

export interface ListedPerson {
  userId: string;
  name: string;
  answers: string[];
  startDate: string;
  leftDate: string | null;
  record: WorkplaceMemberRecord;
}

/** Everyone who has ever been on the starter list and is still held. */
export function listedPeople(gym: Gym): ListedPerson[] {
  return findWorkplaceMembersByGym(gym.id)
    .filter((r) => !!r.startDate)
    .map((r) => ({
      userId: r.userId,
      name: r.removedName ?? memberName(r.userId),
      answers: gym.workplace.questions.map((q) => r.answers[q.id] ?? ""),
      startDate: r.startDate!,
      leftDate: r.leftDate ?? null,
      record: r,
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.name.localeCompare(b.name));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthTabName = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const YEAR_COLOURS = ["FF1F4E79", "FF2E7D32", "FFB26A00", "FF6A1B9A", "FFC62828", "FF00838F"];
export const yearTabColour = (year: number) => YEAR_COLOURS[(((year - 2026) % YEAR_COLOURS.length) + YEAR_COLOURS.length) % YEAR_COLOURS.length];

interface Tab {
  name: string;
  people: ListedPerson[];
  left?: boolean;
  colour?: string;
}

async function workbook(gym: Gym, tabs: Tab[]): Promise<Buffer> {
  // Loaded only when a spreadsheet is written: exceljs is large and the job registry reaches this module.
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.creator = gym.name;
  book.created = new Date();
  for (const tab of tabs) {
    const sheet = book.addWorksheet(tab.name, { views: [{ state: "frozen", ySplit: 1 }], properties: tab.colour ? { tabColor: { argb: tab.colour } } : {} });
    const headers = ["Full name", ...gym.workplace.questions.map((q) => q.label), "Start date", ...(tab.left ? ["Left date"] : [])];
    sheet.columns = headers.map((header, i) => ({ header, key: `c${i}`, width: header.endsWith("date") ? 14 : 26 }));
    // Every cell is written as a plain value, never a formula, so nothing a member types can run in the spreadsheet.
    for (const p of tab.people) sheet.addRow([p.name, ...p.answers, asDate(p.startDate), ...(tab.left ? [p.leftDate ? asDate(p.leftDate) : null] : [])]);
    headers.forEach((header, i) => {
      if (header.endsWith("date")) sheet.getColumn(i + 1).numFmt = "dd/mm/yyyy";
    });
    const row = sheet.getRow(1);
    row.font = { bold: true, color: { argb: "FFFFFFFF" } };
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0A1526" } };
  }
  return Buffer.from((await book.xlsx.writeBuffer()) as ArrayBuffer);
}

const asDate = (date: string) => new Date(`${date}T00:00:00Z`);

/** The master spreadsheet. */
export function buildStarterWorkbook(gym: Gym): Promise<Buffer> {
  const people = listedPeople(gym);
  const months = new Map<string, ListedPerson[]>();
  for (const p of people) {
    const key = p.startDate.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), p]);
  }
  return workbook(gym, [
    { name: "All sign-ups", people },
    ...[...months.keys()].sort().map((key) => ({ name: monthTabName(`${key}-01`), people: months.get(key)!, colour: yearTabColour(Number(key.slice(0, 4))) })),
    { name: "Leavers", left: true, people: people.filter((p) => p.leftDate).sort((a, b) => b.leftDate!.localeCompare(a.leftDate!)) },
  ]);
}

/** The latest of today's send times that has arrived, "YYYY-MM-DDTHH:00" Irish time, or null. */
export function dueReportSlot(settings: WorkplaceSettings, now: Date): string | null {
  const today = gymLocalDateString(now);
  if (!settings.report.days.includes(new Date(`${today}T00:00:00Z`).getUTCDay())) return null;
  const hour = currentHourInGymTimeZone(now);
  const time = settings.report.times.filter((t) => Number(t.slice(0, 2)) <= hour).sort().pop();
  return time ? `${today}T${time}` : null;
}

export function pendingReport(gym: Gym) {
  const people = listedPeople(gym);
  return { starters: people.filter((p) => !p.record.startReportedAt), leavers: people.filter((p) => p.leftDate && !p.record.leftReportedAt) };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const shown = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

function rememberSlot(gymId: string, slot: string) {
  const gym = findGymById(gymId);
  if (gym?.workplace) saveGym({ ...gym, workplace: { ...gym.workplace, lastReportSlot: slot } });
}

/** Emails new starters and leavers when a send time has arrived. Nothing new, nothing sent. A failed send is tried again on the next run. */
export async function sendDueStarterReport(gym: Gym, now = new Date()): Promise<"not_due" | "nothing_new" | "sent" | "failed"> {
  if (gym.workplace.report.emails.length === 0) return "not_due";
  const slot = dueReportSlot(gym.workplace, now);
  if (!slot || (gym.workplace.lastReportSlot ?? "") >= slot) return "not_due";
  refreshStarters(gym, now);
  const { starters, leavers } = pendingReport(gym);
  if (starters.length === 0 && leavers.length === 0) {
    rememberSlot(gym.id, slot);
    return "nothing_new";
  }

  const file = await workbook(gym, [
    { name: "New starters", people: starters },
    { name: "Leavers", people: leavers, left: true },
  ]);
  const section = (title: string, rows: string[]) => ({
    text: `${title} (${rows.length})\n${rows.length ? rows.join("\n") : "None"}`,
    html: `<h3>${title} (${rows.length})</h3>${rows.length ? `<ul>${rows.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>` : "<p>None</p>"}`,
  });
  const a = section("New starters", starters.map((p) => `${p.name}, ${p.answers.join(", ")}, started ${shown(p.startDate)}`));
  const b = section("Leavers: remove their access", leavers.map((p) => `${p.name}, ${p.answers.join(", ")}, left ${shown(p.leftDate!)}`));

  // One key for each address and list, so a retry after a partial failure doesn't send the same list to anyone twice.
  const listKey = [...starters.map((p) => `s${p.userId}`), ...leavers.map((p) => `l${p.userId}`)].join(",");
  let failed = false;
  for (const to of gym.workplace.report.emails) {
    const dedupeKey = `workplace-report:${gym.id}:${slot}:${to}:${listKey.length}:${hash(listKey)}`;
    await sendEmail({
      to,
      gymId: gym.id,
      subject: `${gym.name}: ${starters.length} new starter${starters.length === 1 ? "" : "s"}, ${leavers.length} leaver${leavers.length === 1 ? "" : "s"}`,
      text: `${a.text}\n\n${b.text}\n\nThe spreadsheet is attached.`,
      html: `${a.html}${b.html}<p>The spreadsheet is attached.</p>`,
      attachments: [{ filename: `starters-and-leavers-${slot.slice(0, 10)}.xlsx`, content: file.toString("base64") }],
      kind: "workplace-report",
      dedupeKey,
    });
    if (!hasEmailSend(dedupeKey) && !isEmailSuppressed(to)) failed = true;
  }
  if (failed) return "failed";

  const at = now.toISOString();
  for (const p of starters) updateWorkplaceMember(p.userId, () => ({ startReportedAt: at }));
  for (const p of leavers) updateWorkplaceMember(p.userId, () => ({ leftReportedAt: at }));
  // A deleted account was kept only so the gym could be told.
  for (const p of leavers) if (p.record.removedName) deleteWorkplaceMember(p.userId);
  rememberSlot(gym.id, slot);
  return "sent";
}

function hash(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const KEEP_REMOVED_MS = 30 * 24 * 3_600_000;

/** A deleted account's leaver entry is not kept for ever when the gym takes no email. */
export function purgeOldRemoved(gym: Gym, now = Date.now()) {
  for (const r of findWorkplaceMembersByGym(gym.id)) {
    if (r.removedName && now - new Date(`${r.leftDate ?? r.startDate}T00:00:00Z`).getTime() > KEEP_REMOVED_MS) deleteWorkplaceMember(r.userId);
  }
}
