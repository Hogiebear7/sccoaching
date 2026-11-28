import { gymRecordForUser } from "@/lib/gym-checkin-setting";
import { MAX_API_KEYS_PER_GYM, publicApiKey } from "@/lib/gym-api-keys";
import { MAX_WEBHOOKS_PER_GYM, WEBHOOK_EVENTS } from "@/lib/gym-webhooks";
import { publicWebhook } from "@/lib/gym-webhooks-admin";
import { getSiteUrl } from "@/lib/site-url";
import { requireStaffPage } from "@/lib/staff-auth";

import { ApiKeysPanel } from "./ApiKeysPanel";
import { IntegrationsPanel } from "./IntegrationsPanel";

// Connect the gym to other tools (Zapier, Make, n8n ...) by sending them a message when something happens. See lib/gym-webhooks.ts.
export const metadata = { title: "Integrations" };

export default async function IntegrationsPage() {
  const staff = await requireStaffPage("gym.manageBranding");
  const gym = gymRecordForUser(staff);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h2 className="text-display text-[28px] leading-tight">Integrations</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Connect your gym to Zapier or similar tools. For example, add each new member to your mailing list, or log every booking in a spreadsheet, automatically.
        </p>
      </div>
      <details className="rounded-xl border border-white/10 bg-white/[0.03] p-4" open>
        <summary className="cursor-pointer text-sm font-semibold text-zinc-100">New to Zapier? What it is and how it can help your gym</summary>
        <div className="mt-3 space-y-3 text-sm leading-relaxed text-zinc-300">
          <p>
            <strong>Zapier</strong> is a free-to-start website that connects the apps you already use, so they pass information to each other without anyone typing it in twice. You set up a short rule once, called a <strong>Zap</strong>, such as &quot;when
            this happens in one app, do that in another&quot;, and it runs by itself from then on. It connects to thousands of apps, including Gmail, Google Sheets, Mailchimp, WhatsApp, Slack, Xero and Notion. You do not need to write any code.
          </p>
          <p>Here is how it can save your gym time:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>A new member joins:</strong> add them to your Mailchimp or Brevo list, send a welcome message, or add a row to your members spreadsheet.
            </li>
            <li>
              <strong>A class is booked:</strong> add it to a Google Sheet, or send the coach a message so they know who is coming.
            </li>
            <li>
              <strong>A booking is cancelled:</strong> alert your team so the space can be offered to someone else quickly.
            </li>
            <li>
              <strong>A member is checked in:</strong> keep an attendance record, or spot who has stopped coming and send them a friendly nudge.
            </li>
          </ul>
          <p>
            <strong>How to start:</strong> create a free account at zapier.com, make a new Zap, and choose <strong>Webhooks by Zapier</strong> then <strong>Catch Hook</strong> to begin it. Zapier gives you an address. Paste that address below, choose what
            to send, and press Send a test. Then tell Zapier what to do next, for example &quot;add a row to Google Sheets&quot;.
          </p>
          <p className="text-xs text-zinc-400">
            Zapier&apos;s free plan covers a small number of automations each month; busier gyms may need a paid plan, which Zapier charges you directly. Zapier is optional. Make and n8n work the same way, and nothing here changes how your members use the
            app.
          </p>
        </div>
      </details>
      <h3 className="pt-2 text-base font-semibold text-zinc-50">Send a message to another tool when something happens</h3>
      <IntegrationsPanel
        initial={(gym?.webhooks ?? []).map(publicWebhook)}
        events={WEBHOOK_EVENTS.map((e) => ({ type: e.type, label: e.label, detail: e.detail }))}
        max={MAX_WEBHOOKS_PER_GYM}
      />
      <h3 className="pt-4 text-base font-semibold text-zinc-50">Let other tools do things for your gym</h3>
      <ApiKeysPanel initial={(gym?.apiKeys ?? []).filter((k) => !k.revokedAt).map(publicApiKey)} max={MAX_API_KEYS_PER_GYM} siteUrl={getSiteUrl()} />
    </div>
  );
}
