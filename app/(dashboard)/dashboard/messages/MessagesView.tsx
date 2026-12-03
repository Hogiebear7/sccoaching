"use client";

import { useState } from "react";

import type { AiMessageRecord, MessageRecord } from "@/lib/db";
import type { CoachingContextDisplay } from "@/lib/ai-context";
import type { DrinkSettings } from "@/lib/drink-settings";
import { MessagesThread } from "@/components/messages/MessagesThread";
import { LockedFeature } from "@/components/member/LockedFeature";
import { SegmentedControl } from "@/components/member/SegmentedControl";
import { AiChat } from "./AiChat";

type Tab = "ai" | "coach";

export function MessagesView({
  aiLock = null,
  coachLocked = false,
  aiMessages,
  coachMessages,
  aiConfigured,
  aiContext,
  initialPrompt,
  fallbackDrinkSettings = null,
}: {
  /** Set when this member's plan has no AI chat. */
  aiLock?: { body: string; membershipLink: boolean } | null;
  /** Set when this member has no gym membership, so can't message a coach. */
  coachLocked?: boolean;
  aiMessages: AiMessageRecord[];
  coachMessages: MessageRecord[];
  aiConfigured: boolean;
  aiContext: CoachingContextDisplay | null;
  initialPrompt: string | null;
  fallbackDrinkSettings?: DrinkSettings | null;
}) {
  // Coach messaging is the default: it's the human relationship members come
  // here for. A deep link with an AI prompt (?prompt=…) still opens the AI tab.
  const [tab, setTab] = useState<Tab>(initialPrompt ? "ai" : "coach");

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Conversation"
        value={tab}
        onChange={setTab}
        options={[
          { value: "coach", label: "Your coach" },
          { value: "ai", label: "Ask the app" },
        ]}
      />

      {tab === "ai" && aiLock ? (
        <LockedFeature title="Ask the app is locked on your plan" body={aiLock.body} membershipLink={aiLock.membershipLink} />
      ) : tab === "ai" ? (
        <AiChat
          initialMessages={aiMessages}
          configured={aiConfigured}
          context={aiContext}
          initialPrompt={initialPrompt}
          fallbackDrinkSettings={fallbackDrinkSettings}
        />
      ) : coachLocked && coachMessages.length === 0 ? (
        <LockedFeature title="Messaging your coach comes with a gym membership" body="Join a membership to message your coach here." membershipLink />
      ) : (
        <MessagesThread messages={coachMessages} currentUserRole="member" variant="member" readOnlyNote={coachLocked ? "Sending messages comes with a gym membership. Your earlier messages are still here." : null} />
      )}
    </div>
  );
}
