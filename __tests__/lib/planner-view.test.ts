import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { PlannerView } from "@/app/(staff)/staff/planner/PlannerView";
import { defaultPlanner } from "@/lib/social-planner";

const render = (items: ReturnType<typeof defaultPlanner>, today: string) => renderToString(createElement(PlannerView, { items, today })).replace(/<!-- -->/g, "");

describe("PlannerView", () => {
  it("renders the month of today with its scheduled posts, theme and key dates", () => {
    const html = render(defaultPlanner(), "2027-01-10");
    expect(html).toContain("January 2027");
    expect(html).toContain("Day one. Not day one hundred.");
    expect(html).toContain("New Year&#x27;s Day (bank holiday)");
    expect(html).toContain("New year. First month EUR 60.");
    expect(html).toContain("Waiting for you (");
  });

  it("says plainly that it does not post anything", () => {
    expect(render([], "2027-05-04")).toContain("never posts for you");
  });
});
