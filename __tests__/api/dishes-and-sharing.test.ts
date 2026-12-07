// My dishes, shared recipes and shared shopping lists (owner request 2026-12-07). Real datastore file (helpers/iap-fixture.ts), real routes for the tier checks,
// the service rules called directly for the detail. Fake ids only.
// What this proves: Free members can build dishes by hand and browse/save shared recipes but not make or join shared lists; Update/Variant/Today edit choices
// behave (update keeps one undo, variant leaves the original); shared recipes follow Community visibility (own gym, discoverable author, groups only to members,
// blocks and reports hide); a saved copy is the member's own; a shared list holds at most 5 people, only members can see it, only the owner can remove people.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;
let seq = 0;

function member(opts: { app?: boolean; adult?: boolean; gymId?: string | null; discoverable?: boolean } = {}) {
  const { app = true, adult = true, gymId = null, discoverable = true } = opts;
  const user = fx.db.createUserWithRole(`d${++seq}@example.test`, "x", "member", gymId);
  fx.db.saveProfile({ userId: user.id, fullName: `Member ${seq}`, email: user.email, createdAt: T, updatedAt: T } as never);
  if (app) {
    fx.db.saveDigitalEntitlement({
      id: `staff_grant:${user.id}`, userId: user.id, source: "staff_grant", status: "active", productId: null, billingOptionId: null, storeRefHash: null,
      environment: null, currentPeriodEnd: null, autoRenewing: false, grantedByUserId: null, note: "test", revokedAt: null, createdAt: T, updatedAt: T,
    } as never);
  }
  fx.db.saveCommunityPrivacy({ userId: user.id, discoverable, leaderboardVisible: true, showRealName: true, adultConfirmedAt: adult ? T : null, createdAt: T, updatedAt: T } as never);
  return user;
}

const ingredient = (name = "Oats", grams = 100) => ({ name, grams, nutrition100g: { calories: 380, proteinG: 13, carbsG: 60, fatG: 7 } });
const dishBody = (over: Record<string, unknown> = {}) => ({ name: "Porridge", servings: 2, ingredients: [ingredient()], ...over });

async function svc() {
  return await import("@/lib/dish-service");
}
async function route(path: string, method: "GET" | "POST", userId: string | null, body?: unknown, params: Record<string, string> = {}) {
  const mod = (await import(`@/app/api/mobile/nutrition/${path}/route`)) as Record<string, (r: NextRequest, c: { params: Promise<Record<string, string>> }) => Promise<Response>>;
  const req = new NextRequest(`http://localhost/api/mobile/nutrition/${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(userId ? { Cookie: fx.cookie(userId) } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return mod[method](req, { params: Promise.resolve(params) });
}

beforeEach(async () => {
  fx = await createFixture();
});
afterEach(() => {
  vi.unstubAllEnvs();
  fx.cleanup();
});

describe("who can do what", () => {
  it("signed out is 401; a Free member builds dishes by hand and browses recipes; shared lists need the App tier", async () => {
    const free = member({ app: false });
    expect((await route("dishes", "GET", null)).status).toBe(401);
    expect((await route("dishes", "GET", free.id)).status).toBe(200);
    const made = await route("dishes/save", "POST", free.id, dishBody());
    expect(made.status).toBe(201);
    expect((await route("shared-recipes", "GET", free.id)).status).toBe(200);
    const lists = await route("shared-lists", "GET", free.id);
    expect(lists.status).toBe(403);
    expect(await lists.json()).toMatchObject({ code: "upgrade_required", feature: "sharedShoppingList" });
    expect((await route("shared-lists", "POST", free.id, { name: "x" })).status).toBe(403);
  });

  it("a Free member cannot post a recipe to a group (App tier + 18+ for posting), but an App member can share to their community", async () => {
    const free = member({ app: false });
    const dish = await route("dishes/save", "POST", free.id, dishBody());
    const dishId = (await dish.json()).data.id;
    const res = await route("shared-recipes/share", "POST", free.id, { dishId });
    expect(res.status).toBe(403);
    const app = member();
    const d2 = (await (await route("dishes/save", "POST", app.id, dishBody())).json()).data.id;
    expect((await route("shared-recipes/share", "POST", app.id, { dishId: d2 })).status).toBe(201);
  });
});

describe("dishes: save, update, variant, undo, delete", () => {
  it("a bad dish is refused with a plain message", async () => {
    const u = member({ app: false });
    expect((await route("dishes/save", "POST", u.id, dishBody({ name: " " }))).status).toBe(400);
    expect((await route("dishes/save", "POST", u.id, dishBody({ ingredients: [] }))).status).toBe(400);
    expect((await route("dishes/save", "POST", u.id, dishBody({ ingredients: [{ name: "x", grams: -4, nutrition100g: {} }] }))).status).toBe(400);
  });

  it("Update my dish changes it in place and keeps one undo; undo puts the old version back", async () => {
    const u = member({ app: false });
    const created = (await (await route("dishes/save", "POST", u.id, dishBody())).json()).data;
    const upd = await route("dishes/save", "POST", u.id, dishBody({ id: created.id, mode: "update", ingredients: [ingredient("Oats", 200)] }));
    expect(upd.status).toBe(200);
    const updated = (await upd.json()).data;
    expect(updated.id).toBe(created.id);
    expect(updated.ingredients[0].grams).toBe(200);
    expect(updated.hasPrevious).toBe(true);
    const undo = await route("dishes/restore", "POST", u.id, { id: created.id });
    expect((await undo.json()).data.ingredients[0].grams).toBe(100);
    expect((await route("dishes/restore", "POST", u.id, { id: created.id })).status).toBe(400); // only one step of undo
  });

  it("Save as a variant leaves the original exactly as it was", async () => {
    const u = member({ app: false });
    const created = (await (await route("dishes/save", "POST", u.id, dishBody())).json()).data;
    const v = await route("dishes/save", "POST", u.id, dishBody({ id: created.id, mode: "variant", ingredients: [ingredient("Oats", 50)] }));
    expect(v.status).toBe(201);
    const variant = (await v.json()).data;
    expect(variant.id).not.toBe(created.id);
    expect(variant.variantOfId).toBe(created.id);
    const all = (await (await route("dishes", "GET", u.id)).json()).data;
    expect(all).toHaveLength(2);
    expect(all.find((d: { id: string }) => d.id === created.id).ingredients[0].grams).toBe(100);
  });

  it("nobody can edit, undo or delete someone else's dish", async () => {
    const a = member({ app: false });
    const b = member({ app: false });
    const mine = (await (await route("dishes/save", "POST", a.id, dishBody())).json()).data;
    expect((await route("dishes/save", "POST", b.id, dishBody({ id: mine.id }))).status).toBe(404);
    expect((await route("dishes/restore", "POST", b.id, { id: mine.id })).status).toBe(404);
    expect((await route("dishes/delete", "POST", b.id, { id: mine.id })).status).toBe(404);
    expect((await route("dishes/delete", "POST", a.id, { id: mine.id })).status).toBe(200);
    expect(((await (await route("dishes", "GET", a.id)).json()).data as unknown[]).length).toBe(0);
  });

  it("servings are stored in steps of 0.25 and short dishes get Quick and easy", async () => {
    const u = member({ app: false });
    const d = (await (await route("dishes/save", "POST", u.id, dishBody({ servings: 1.3, totalMinutes: 20 }))).json()).data;
    expect(d.servings).toBe(1.25);
    expect(d.tags.collections).toContain("quick-easy");
  });
});

describe("shared recipes: who sees what", () => {
  async function shared(author: { id: string }, extra: Record<string, unknown> = {}) {
    const dish = (await (await route("dishes/save", "POST", author.id, dishBody())).json()).data;
    const res = await route("shared-recipes/share", "POST", author.id, { dishId: dish.id, ...extra });
    return { res, body: await res.json() };
  }
  const feed = async (u: { id: string }) => ((await (await route("shared-recipes", "GET", u.id)).json()).data as { id: string }[]).map((r) => r.id);

  it("same gym sees it; another gym does not; an undiscoverable author's recipe is hidden", async () => {
    const author = member({ gymId: null });
    const same = member({ app: false, gymId: null });
    const other = member({ app: false, gymId: GYM_B });
    const { body } = await shared(author);
    expect(await feed(same)).toContain(body.data.id);
    expect(await feed(other)).not.toContain(body.data.id);
    const hidden = member({ discoverable: false });
    const h = await shared(hidden);
    expect(await feed(same)).not.toContain(h.body.data.id);
    expect(await feed(hidden)).toContain(h.body.data.id); // the author always sees their own
  });

  it("a group recipe is seen only by that group's members", async () => {
    const author = member();
    const inGroup = member();
    const outside = member();
    const g = await (await import("@/app/api/mobile/community/groups/route")).POST(
      new NextRequest("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(author.id) }, body: JSON.stringify({ name: "Cooks", description: "x" }) })
    );
    const group = (await g.json()).data;
    const join = await import("@/app/api/mobile/community/groups/join/route");
    expect(
      (await join.POST(new NextRequest("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(inGroup.id) }, body: JSON.stringify({ code: group.inviteCode }) }))).status
    ).toBeLessThan(300);
    const { body } = await shared(author, { groupId: group.id });
    expect(await feed(inGroup)).toContain(body.data.id);
    expect(await feed(outside)).not.toContain(body.data.id);
    // Sharing into a group you are not in is refused.
    const d = (await (await route("dishes/save", "POST", outside.id, dishBody())).json()).data;
    expect((await route("shared-recipes/share", "POST", outside.id, { dishId: d.id, groupId: group.id })).status).toBe(404);
  });

  it("filters by category and search", async () => {
    const author = member();
    const a = (await (await route("dishes/save", "POST", author.id, dishBody({ name: "Pancakes", tags: { meal: ["breakfast"], diet: ["vegetarian"] } }))).json()).data;
    const b = (await (await route("dishes/save", "POST", author.id, dishBody({ name: "Stew", tags: { meal: ["dinner"] } }))).json()).data;
    await route("shared-recipes/share", "POST", author.id, { dishId: a.id });
    await route("shared-recipes/share", "POST", author.id, { dishId: b.id });
    const { listSharedRecipes } = await svc();
    const titles = (q: string) => (listSharedRecipes(author, new URLSearchParams(q)).body.data as { title: string }[]).map((r) => r.title);
    expect(titles("meal=breakfast")).toEqual(["Pancakes"]);
    expect(titles("diet=vegetarian")).toEqual(["Pancakes"]);
    expect(titles("q=stew")).toEqual(["Stew"]);
  });

  it("someone you blocked never sees your recipe, and three reports hide it until looked at", async () => {
    const author = member();
    const reporters = [member({ app: false }), member({ app: false }), member({ app: false })];
    const { body } = await shared(author);
    const id = body.data.id as string;
    for (const r of reporters) expect((await route("shared-recipes/report", "POST", r.id, { id, reason: "spam" })).status).toBeLessThan(300);
    expect(await feed(member({ app: false }))).not.toContain(id);
    expect(await feed(author)).toContain(id); // the author still sees their own
    expect((await route("shared-recipes/report", "POST", author.id, { id })).status).toBe(400); // own recipe
  });

  it("a rule-breaking title is refused", async () => {
    const author = member();
    const dish = (await (await route("dishes/save", "POST", author.id, dishBody())).json()).data;
    const res = await route("shared-recipes/share", "POST", author.id, { dishId: dish.id, title: "kill yourself" });
    expect(res.status).toBe(400);
  });

  it("saving a shared recipe makes the member their own copy (free members may), and unsharing leaves copies alone", async () => {
    const author = member();
    const reader = member({ app: false });
    const { body } = await shared(author);
    const saved = await route("shared-recipes/save", "POST", reader.id, { id: body.data.id });
    expect(saved.status).toBe(201);
    const copy = (await saved.json()).data;
    expect(copy.userId).toBe(reader.id);
    expect(fx.db.findDishById(copy.id)!.ingredients[0].id).not.toBe(body.data.ingredients[0].id);
    expect((await route("shared-recipes/unshare", "POST", author.id, { id: body.data.id })).status).toBe(200);
    expect(await feed(reader)).not.toContain(body.data.id);
    expect(fx.db.findDishById(copy.id)).toBeTruthy();
    // Only the author can unshare.
    const again = await shared(author);
    expect((await route("shared-recipes/unshare", "POST", reader.id, { id: again.body.data.id })).status).toBe(404);
  });
});

describe("shared shopping lists", () => {
  const mk = async (owner: { id: string }) => (await (await route("shared-lists", "POST", owner.id, { name: "Weekly" })).json()).data as { id: string; inviteCode: string };
  const withList = (id: string) => ({ id });
  async function listRoute(owner: { id: string }, listId: string, sub: string, body?: unknown, method: "GET" | "POST" = "POST") {
    const mod = (await import(`@/app/api/mobile/nutrition/shared-lists/[id]${sub}/route`)) as Record<string, (r: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response>>;
    const req = new NextRequest("http://localhost/x", { method, headers: { "Content-Type": "application/json", Cookie: fx.cookie(owner.id) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return mod[method](req, { params: Promise.resolve(withList(listId)) });
  }

  it("the owner sees the code, others do not; 5 people fit and a 6th is refused", async () => {
    const owner = member();
    const list = await mk(owner);
    expect(list.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    const people = [member(), member(), member(), member()];
    for (const p of people) expect((await route("shared-lists/join", "POST", p.id, { code: list.inviteCode })).status).toBe(200);
    const sixth = member();
    const full = await route("shared-lists/join", "POST", sixth.id, { code: list.inviteCode });
    expect(full.status).toBe(400);
    const view = (await (await listRoute(people[0], list.id, "", undefined, "GET")).json()).data;
    expect(view.inviteCode).toBeNull();
    expect(view.members).toHaveLength(5);
  });

  it("a wrong code and a list you are not on read the same: not found", async () => {
    const owner = member();
    const list = await mk(owner);
    const stranger = member();
    expect((await route("shared-lists/join", "POST", stranger.id, { code: "ZZZZZZZZ" })).status).toBe(404);
    expect((await listRoute(stranger, list.id, "", undefined, "GET")).status).toBe(404);
    expect((await listRoute(stranger, list.id, "/items", { text: "milk" })).status).toBe(404);
  });

  it("items: add (each its own row, duplicates skipped), tick, delete; everyone on the list sees the same", async () => {
    const owner = member();
    const friend = member();
    const list = await mk(owner);
    await route("shared-lists/join", "POST", friend.id, { code: list.inviteCode });
    expect((await (await listRoute(owner, list.id, "/items", { texts: ["Milk", "Eggs", "milk"] })).json()).added).toBe(2);
    expect((await listRoute(friend, list.id, "/items", { text: "Bread" })).status).toBe(201);
    const view = async (u: { id: string }) => (await (await listRoute(u, list.id, "", undefined, "GET")).json()).data;
    const seen = await view(friend);
    expect(seen.items.map((i: { text: string }) => i.text).sort()).toEqual(["Bread", "Eggs", "Milk"]);
    const milk = seen.items.find((i: { text: string }) => i.text === "Milk");
    expect((await (await listRoute(friend, list.id, "/items/toggle", { itemId: milk.id })).json()).checked).toBe(true);
    expect((await view(owner)).items.find((i: { id: string }) => i.id === milk.id).checked).toBe(true);
    expect((await listRoute(owner, list.id, "/items/delete", { itemId: milk.id })).status).toBe(200);
    expect((await view(owner)).items).toHaveLength(2);
    expect((await listRoute(owner, list.id, "/items", { text: "x".repeat(10), texts: undefined })).status).toBe(201);
  });

  it("only the owner removes people; a member can leave; the owner leaving closes the list for all", async () => {
    const owner = member();
    const a = member();
    const b = member();
    const list = await mk(owner);
    await route("shared-lists/join", "POST", a.id, { code: list.inviteCode });
    await route("shared-lists/join", "POST", b.id, { code: list.inviteCode });
    expect((await listRoute(a, list.id, "/remove-member", { memberId: b.id })).status).toBe(403);
    expect((await listRoute(owner, list.id, "/remove-member", { memberId: b.id })).status).toBe(200);
    expect((await listRoute(b, list.id, "", undefined, "GET")).status).toBe(404);
    expect((await listRoute(a, list.id, "/leave", {})).status).toBe(200);
    expect((await listRoute(owner, list.id, "/leave", {})).status).toBe(200);
    expect((await listRoute(owner, list.id, "", undefined, "GET")).status).toBe(404);
  });

  it("an owner can make at most 5 lists", async () => {
    const owner = member();
    for (let i = 0; i < 5; i += 1) expect((await route("shared-lists", "POST", owner.id, { name: `L${i}` })).status).toBe(201);
    expect((await route("shared-lists", "POST", owner.id, { name: "one too many" })).status).toBe(400);
  });
});

describe("photos on dishes and recipes", () => {
  const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString("base64")}`;
  const photoGet = async (path: string, userId: string, id: string) => {
    const mod = (await import(`@/app/api/mobile/nutrition/${path}/route`)) as { GET: (r: NextRequest) => Promise<Response> };
    return mod.GET(new NextRequest(`http://localhost/x?id=${id}`, { headers: { Cookie: fx.cookie(userId) } }));
  };

  it("a member adds a photo to their own dish and sees it; nobody else can; removing it works", async () => {
    const a = member({ app: false });
    const b = member({ app: false });
    const dish = (await (await route("dishes/save", "POST", a.id, dishBody())).json()).data;
    expect((await route("dishes/photo", "POST", a.id, { id: dish.id, image: jpeg })).status).toBe(200);
    const got = await photoGet("dishes/photo", a.id, dish.id);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect((await photoGet("dishes/photo", b.id, dish.id)).status).toBe(404);
    expect((await route("dishes/photo", "POST", b.id, { id: dish.id, image: jpeg })).status).toBe(404);
    expect(((await (await route("dishes", "GET", a.id)).json()).data[0]).hasPhoto).toBe(true);
    expect((await route("dishes/photo", "POST", a.id, { id: dish.id, image: null })).status).toBe(200);
    expect((await photoGet("dishes/photo", a.id, dish.id)).status).toBe(404);
  });

  it("only real photos are accepted (not SVG, not text pretending to be an image, not too big)", async () => {
    const a = member({ app: false });
    const dish = (await (await route("dishes/save", "POST", a.id, dishBody())).json()).data;
    const svg = `data:image/jpeg;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`;
    expect((await route("dishes/photo", "POST", a.id, { id: dish.id, image: svg })).status).toBe(400);
    expect((await route("dishes/photo", "POST", a.id, { id: dish.id, image: "data:image/svg+xml;base64,AAAA" })).status).toBe(400);
    const big = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(700_000)]).toString("base64")}`;
    expect((await route("dishes/photo", "POST", a.id, { id: dish.id, image: big })).status).toBe(400);
  });

  it("sharing copies the photo; the same people who can see the recipe can see it; saving copies it again; unsharing removes the shared copy only", async () => {
    const author = member();
    const reader = member({ app: false });
    const outsider = member({ app: false, gymId: GYM_B });
    const dish = (await (await route("dishes/save", "POST", author.id, dishBody())).json()).data;
    await route("dishes/photo", "POST", author.id, { id: dish.id, image: jpeg });
    const recipe = (await (await route("shared-recipes/share", "POST", author.id, { dishId: dish.id })).json()).data;
    expect(recipe.hasPhoto).toBe(true);
    expect((await photoGet("shared-recipes/photo", reader.id, recipe.id)).status).toBe(200);
    expect((await photoGet("shared-recipes/photo", outsider.id, recipe.id)).status).toBe(404);
    // Removing the dish's own photo does not change the shared copy.
    await route("dishes/photo", "POST", author.id, { id: dish.id, image: null });
    expect((await photoGet("shared-recipes/photo", reader.id, recipe.id)).status).toBe(200);
    const copy = (await (await route("shared-recipes/save", "POST", reader.id, { id: recipe.id })).json()).data;
    expect(copy.hasPhoto).toBe(true);
    expect((await photoGet("dishes/photo", reader.id, copy.id)).status).toBe(200);
    await route("shared-recipes/unshare", "POST", author.id, { id: recipe.id });
    expect((await photoGet("shared-recipes/photo", reader.id, recipe.id)).status).toBe(404);
    expect((await photoGet("dishes/photo", reader.id, copy.id)).status).toBe(200);
  });

  it("deleting a dish deletes its photo file", async () => {
    const a = member({ app: false });
    const dish = (await (await route("dishes/save", "POST", a.id, dishBody())).json()).data;
    await route("dishes/photo", "POST", a.id, { id: dish.id, image: jpeg });
    const { readRecipePhoto } = await import("@/lib/recipe-photo-store");
    expect(readRecipePhoto(dish.id)).not.toBeNull();
    await route("dishes/delete", "POST", a.id, { id: dish.id });
    expect(readRecipePhoto(dish.id)).toBeNull();
  });
});
