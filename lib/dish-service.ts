// The rules behind the dish, shared-recipe and shared-list routes (owner request 2026-12-07; plan: dishes-sharing-shopping-plan-2026-12-07.md).
// Each function takes the signed-in member (the routes resolve the session and the tenant first) and returns a status plus a JSON body, so the routes stay thin and the rules are testable.
import { randomUUID, randomInt } from "crypto";

import { communityDisplayName, isDiscoverable } from "./community-display-name";
import { hiddenFromViewer, violatesCommunityRules } from "./community-moderation";
import {
  SHARED_LIST_MAX_MEMBERS,
  addSharedListMemberIfRoom,
  deleteDish,
  deleteSharedList,
  deleteSharedListItem,
  findCommunityPrivacyByUserId,
  findDishById,
  findDishesByUserId,
  findGroupById,
  findGroupMembers,
  findProfileByUserId,
  findRecipeReportsByRecipeId,
  findSharedListById,
  findSharedListByInviteCode,
  findSharedListItemById,
  findSharedListItems,
  findSharedListMembers,
  findSharedListsForUser,
  findSharedRecipeById,
  findSharedRecipes,
  removeSharedListMember,
  saveDish,
  saveRecipeReport,
  saveSharedList,
  saveSharedListItem,
  saveSharedRecipe,
  type DishRecord,
  type SharedListRecord,
  type SharedRecipeRecord,
} from "./db";
import {
  dishTotals,
  normaliseServings,
  parseIngredients,
  parseMinutes,
  parseSaveMode,
  parseSteps,
  parseTags,
  perServing,
  withAutomaticTags,
  type DishTags,
} from "./dishes";
import { sameGym } from "./gym-scope";
import { copyRecipePhoto, parsePhotoDataUrl, removeRecipePhoto, saveRecipePhoto } from "./recipe-photo-store";

export interface ServiceResult {
  status: number;
  body: Record<string, unknown>;
}
const fail = (status: number, message: string, extra: Record<string, unknown> = {}): ServiceResult => ({ status, body: { success: false, message, ...extra } });
const ok = (body: Record<string, unknown> = {}, status = 200): ServiceResult => ({ status, body: { success: true, ...body } });

type Member = { id: string; gymId?: string | null };
type Body = Record<string, unknown>;

export const MAX_DISHES_PER_MEMBER = 200;
const MAX_NAME = 100;
const MAX_NOTES = 600;
const MAX_SHARED_FEED = 60;
const MAX_LIST_ITEMS = 300;
const MAX_ITEM_TEXT = 120;
const MAX_ITEMS_PER_ADD = 60;
const MAX_LISTS_PER_MEMBER = 5;
const MAX_REPORT_REASON = 300;
/** A recipe with this many open reports is hidden until someone has looked at it. */
export const REPORTS_TO_HIDE = 3;

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ── Dishes ────────────────────────────────────────────────────────────────

export function dishView(d: DishRecord) {
  const totals = dishTotals(d.ingredients);
  const { previous, ...rest } = d;
  return { ...rest, hasPhoto: d.hasPhoto === true, hasPrevious: previous !== null, totals, perServing: perServing(totals, d.servings) };
}

export function listDishes(me: Member): ServiceResult {
  return ok({ data: findDishesByUserId(me.id).map(dishView) });
}

/** The fields a dish and a shared recipe have in common, read from a request body. Returns a message when something is wrong. */
function parseDishFields(body: Body): { ok: true; value: Pick<DishRecord, "name" | "servings" | "ingredients" | "notes" | "steps" | "totalMinutes" | "tags"> } | { ok: false; message: string } {
  const name = text(body.name, MAX_NAME);
  if (!name) return { ok: false, message: "Give your dish a name." };
  const ingredients = parseIngredients(body.ingredients, randomUUID);
  if (!ingredients) return { ok: false, message: "One of the ingredients is not valid. Each needs a name, an amount in grams and its nutrition per 100 g." };
  if (ingredients.length === 0) return { ok: false, message: "Add at least one ingredient." };
  const totalMinutes = parseMinutes(body.totalMinutes);
  return {
    ok: true,
    value: {
      name,
      servings: normaliseServings(body.servings),
      ingredients,
      notes: text(body.notes, MAX_NOTES) || null,
      steps: parseSteps(body.steps),
      totalMinutes,
      tags: withAutomaticTags(parseTags(body.tags), totalMinutes),
    },
  };
}

/**
 * Creates a dish, or changes one. With an id: mode "update" makes the change the new default (the previous version is kept for one undo); mode "variant" leaves the
 * original as it was and saves the change beside it as a variant. Without an id it creates a new default dish.
 */
export function saveDishFromBody(me: Member, body: Body): ServiceResult {
  const parsed = parseDishFields(body);
  if (!parsed.ok) return fail(400, parsed.message);
  const now = new Date().toISOString();
  const id = typeof body.id === "string" ? body.id : "";

  if (!id) {
    if (findDishesByUserId(me.id).length >= MAX_DISHES_PER_MEMBER) return fail(400, `You can save up to ${MAX_DISHES_PER_MEMBER} dishes.`);
    const dish: DishRecord = { id: randomUUID(), userId: me.id, ...parsed.value, variantOfId: null, previous: null, createdAt: now, updatedAt: now };
    saveDish(dish);
    return ok({ message: "Dish saved.", data: dishView(dish) }, 201);
  }

  const existing = findDishById(id);
  if (!existing || existing.userId !== me.id) return fail(404, "Dish not found.");
  const mode = parseSaveMode(body.mode) ?? "update";

  if (mode === "variant") {
    if (findDishesByUserId(me.id).length >= MAX_DISHES_PER_MEMBER) return fail(400, `You can save up to ${MAX_DISHES_PER_MEMBER} dishes.`);
    const name = parsed.value.name === existing.name ? `${existing.name} (variant)`.slice(0, MAX_NAME) : parsed.value.name;
    const dish: DishRecord = { id: randomUUID(), userId: me.id, ...parsed.value, name, variantOfId: existing.variantOfId ?? existing.id, previous: null, createdAt: now, updatedAt: now };
    saveDish(dish);
    return ok({ message: "Saved as a variant. Your original is unchanged.", data: dishView(dish) }, 201);
  }

  const dish: DishRecord = {
    ...existing,
    ...parsed.value,
    previous: { ingredients: existing.ingredients, servings: existing.servings, savedAt: now },
    updatedAt: now,
  };
  saveDish(dish);
  return ok({ message: "Dish updated.", data: dishView(dish) });
}

/** One step of undo: puts back what the dish was before its last update. */
export function restoreDish(me: Member, body: Body): ServiceResult {
  const existing = typeof body.id === "string" ? findDishById(body.id) : undefined;
  if (!existing || existing.userId !== me.id) return fail(404, "Dish not found.");
  if (!existing.previous) return fail(400, "There is no earlier version to go back to.");
  const dish: DishRecord = {
    ...existing,
    ingredients: existing.previous.ingredients,
    servings: existing.previous.servings,
    previous: null,
    updatedAt: new Date().toISOString(),
  };
  saveDish(dish);
  return ok({ message: "Went back to the earlier version.", data: dishView(dish) });
}

export function removeDish(me: Member, body: Body): ServiceResult {
  const existing = typeof body.id === "string" ? findDishById(body.id) : undefined;
  if (!existing || existing.userId !== me.id) return fail(404, "Dish not found.");
  for (const d of findDishesByUserId(me.id)) if (d.id === existing.id || d.variantOfId === existing.id) removeRecipePhoto(d.id);
  deleteDish(existing.id);
  return ok({ message: "Dish deleted." });
}

/** Adds, replaces or (with image null) removes the photo on one of the member's own dishes. The app sends a resized JPEG as a data URL. */
export function setDishPhoto(me: Member, body: Body): ServiceResult {
  const existing = typeof body.id === "string" ? findDishById(body.id) : undefined;
  if (!existing || existing.userId !== me.id) return fail(404, "Dish not found.");
  if (body.image === null) {
    removeRecipePhoto(existing.id);
    saveDish({ ...existing, hasPhoto: false, updatedAt: new Date().toISOString() });
    return ok({ message: "Photo removed.", hasPhoto: false });
  }
  const photo = parsePhotoDataUrl(body.image);
  if (!photo) return fail(400, "That photo could not be used. Choose a JPEG, PNG or WebP picture under about 600 KB.");
  saveRecipePhoto(existing.id, photo.bytes, photo.type);
  saveDish({ ...existing, hasPhoto: true, updatedAt: new Date().toISOString() });
  return ok({ message: "Photo saved.", hasPhoto: true });
}

/** The id whose photo file this member may see, or null: their own dish, or a shared recipe they can see. */
export function photoIdForViewer(me: Member, kind: "dish" | "shared", id: string): string | null {
  if (kind === "dish") {
    const d = findDishById(id);
    return d && d.userId === me.id && d.hasPhoto ? d.id : null;
  }
  const r = findSharedRecipeById(id);
  return r && r.hasPhoto && canSeeSharedRecipe(me, r, hiddenFromViewer(me.id)) ? r.id : null;
}

// ── Shared recipes ────────────────────────────────────────────────────────

function authorName(authorId: string): string {
  const profile = findProfileByUserId(authorId);
  const full = profile?.fullName?.trim() || "A member";
  return communityDisplayName(full, findCommunityPrivacyByUserId(authorId));
}

function reportedOut(r: SharedRecipeRecord): boolean {
  return findRecipeReportsByRecipeId(r.id).filter((x) => !x.resolvedAt).length >= REPORTS_TO_HIDE;
}

/** Whether this member may see a shared recipe: their own always; a group's only to people in that group; a community recipe only inside the author's gym community, and only if the author may be discovered. */
export function canSeeSharedRecipe(viewer: Member, r: SharedRecipeRecord, hidden: Set<string>): boolean {
  if (r.removedAt) return false;
  if (r.authorId === viewer.id) return true;
  if (hidden.has(r.authorId) || reportedOut(r)) return false;
  if (r.groupId) {
    const group = findGroupById(r.groupId);
    return !!group && !group.closedAt && findGroupMembers(r.groupId).some((m) => m.userId === viewer.id);
  }
  return sameGym(viewer, { gymId: r.gymId }) && isDiscoverable(findCommunityPrivacyByUserId(r.authorId));
}

function sharedView(r: SharedRecipeRecord, viewerId: string) {
  const totals = dishTotals(r.ingredients);
  const group = r.groupId ? findGroupById(r.groupId) : undefined;
  return {
    id: r.id,
    title: r.title,
    servings: r.servings,
    ingredients: r.ingredients,
    steps: r.steps,
    totalMinutes: r.totalMinutes,
    notes: r.notes,
    tags: r.tags,
    hasPhoto: r.hasPhoto === true,
    savedCount: r.savedCount,
    createdAt: r.createdAt,
    authorName: authorName(r.authorId),
    mine: r.authorId === viewerId,
    groupId: r.groupId,
    groupName: group?.name ?? null,
    totals,
    perServing: perServing(totals, r.servings),
  };
}

export function listSharedRecipes(me: Member, query: URLSearchParams): ServiceResult {
  const hidden = hiddenFromViewer(me.id);
  const q = (query.get("q") ?? "").trim().toLowerCase();
  const wantGroup = query.get("groupId") ?? "";
  const filters: [keyof DishTags, string][] = [
    ["meal", query.get("meal") ?? ""],
    ["type", query.get("type") ?? ""],
    ["diet", query.get("diet") ?? ""],
    ["collections", query.get("collection") ?? ""],
  ];
  const data = findSharedRecipes()
    .filter((r) => canSeeSharedRecipe(me, r, hidden))
    .filter((r) => (wantGroup ? r.groupId === wantGroup : true))
    .filter((r) => !q || r.title.toLowerCase().includes(q) || r.ingredients.some((i) => i.name.toLowerCase().includes(q)))
    .filter((r) => filters.every(([key, value]) => !value || r.tags[key].includes(value)))
    .slice(0, MAX_SHARED_FEED)
    .map((r) => sharedView(r, me.id));
  return ok({ data });
}

/** Shares a copy of one of the member's dishes: with their gym's community, or with one group they are in. Their later edits never change the shared copy. */
export function shareDish(me: Member, body: Body): ServiceResult {
  const dish = typeof body.dishId === "string" ? findDishById(body.dishId) : undefined;
  if (!dish || dish.userId !== me.id) return fail(404, "Dish not found.");
  const groupId = typeof body.groupId === "string" && body.groupId ? body.groupId : null;
  if (groupId) {
    const group = findGroupById(groupId);
    if (!group || group.closedAt || !findGroupMembers(groupId).some((m) => m.userId === me.id)) return fail(404, "Group not found.");
  }
  const title = text(body.title, MAX_NAME) || dish.name;
  const notes = text(body.notes, MAX_NOTES) || dish.notes;
  if ([title, notes ?? "", ...dish.steps, ...dish.ingredients.map((i) => i.name)].some((t) => violatesCommunityRules(t))) {
    return fail(400, "That wording breaks the Community rules. Please change it.");
  }
  const now = new Date().toISOString();
  const recipe: SharedRecipeRecord = {
    id: randomUUID(),
    authorId: me.id,
    gymId: me.gymId ?? null,
    groupId,
    title,
    servings: dish.servings,
    ingredients: dish.ingredients,
    steps: dish.steps,
    totalMinutes: dish.totalMinutes,
    notes,
    tags: dish.tags,
    savedCount: 0,
    createdAt: now,
    updatedAt: now,
    removedAt: null,
  };
  if (dish.hasPhoto && copyRecipePhoto(dish.id, recipe.id)) recipe.hasPhoto = true;
  saveSharedRecipe(recipe);
  return ok({ message: groupId ? "Shared with your group." : "Shared with your community.", data: sharedView(recipe, me.id) }, 201);
}

export function unshareRecipe(me: Member, body: Body): ServiceResult {
  const r = typeof body.id === "string" ? findSharedRecipeById(body.id) : undefined;
  if (!r || r.authorId !== me.id || r.removedAt) return fail(404, "Recipe not found.");
  removeRecipePhoto(r.id);
  saveSharedRecipe({ ...r, removedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), hasPhoto: false });
  return ok({ message: "Recipe unshared. Copies other members already saved are theirs to keep." });
}

/** Saves a copy of a shared recipe into the member's own dishes. Free members may do this: browsing and saving stay free. */
export function saveSharedRecipeCopy(me: Member, body: Body): ServiceResult {
  const r = typeof body.id === "string" ? findSharedRecipeById(body.id) : undefined;
  if (!r || !canSeeSharedRecipe(me, r, hiddenFromViewer(me.id))) return fail(404, "Recipe not found.");
  if (findDishesByUserId(me.id).length >= MAX_DISHES_PER_MEMBER) return fail(400, `You can save up to ${MAX_DISHES_PER_MEMBER} dishes.`);
  const now = new Date().toISOString();
  const dish: DishRecord = {
    id: randomUUID(),
    userId: me.id,
    name: r.title,
    servings: r.servings,
    ingredients: r.ingredients.map((i) => ({ ...i, id: randomUUID() })),
    notes: r.notes,
    steps: r.steps,
    totalMinutes: r.totalMinutes,
    tags: r.tags,
    variantOfId: null,
    previous: null,
    createdAt: now,
    updatedAt: now,
  };
  if (r.hasPhoto && copyRecipePhoto(r.id, dish.id)) dish.hasPhoto = true;
  saveDish(dish);
  if (r.authorId !== me.id) saveSharedRecipe({ ...r, savedCount: r.savedCount + 1 });
  return ok({ message: "Saved to your dishes.", data: dishView(dish) }, 201);
}

export function reportRecipe(me: Member, body: Body): ServiceResult {
  const r = typeof body.id === "string" ? findSharedRecipeById(body.id) : undefined;
  if (!r || !canSeeSharedRecipe(me, r, hiddenFromViewer(me.id))) return fail(404, "Recipe not found.");
  if (r.authorId === me.id) return fail(400, "That is your own recipe.");
  if (findRecipeReportsByRecipeId(r.id).some((x) => x.reporterId === me.id)) return ok({ message: "Thanks, we already have your report." });
  saveRecipeReport({ id: randomUUID(), recipeId: r.id, reporterId: me.id, reason: text(body.reason, MAX_REPORT_REASON) || "No reason given", createdAt: new Date().toISOString(), resolvedAt: null });
  return ok({ message: "Thanks. We will take a look." }, 201);
}

// ── Shared shopping lists ─────────────────────────────────────────────────

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newListCode(): string {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let code = "";
    for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!findSharedListByInviteCode(code)) return code;
  }
  throw new Error("Could not generate a unique list code.");
}

function memberName(userId: string): string {
  return findProfileByUserId(userId)?.fullName?.trim().split(/\s+/)[0] || "A member";
}

export function isOnList(listId: string, userId: string): boolean {
  return findSharedListMembers(listId).some((m) => m.userId === userId);
}

function listSummary(list: SharedListRecord, viewerId: string) {
  const members = findSharedListMembers(list.id);
  const items = findSharedListItems(list.id);
  return {
    id: list.id,
    name: list.name,
    isOwner: list.ownerId === viewerId,
    // Only the owner sees the code, so only they can hand out places.
    inviteCode: list.ownerId === viewerId ? list.inviteCode : null,
    maxMembers: SHARED_LIST_MAX_MEMBERS,
    memberCount: members.length,
    itemCount: items.length,
    openCount: items.filter((i) => !i.checked).length,
  };
}

export function listMyLists(me: Member): ServiceResult {
  return ok({ data: findSharedListsForUser(me.id).map((l) => listSummary(l, me.id)) });
}

export function createList(me: Member, body: Body): ServiceResult {
  const name = text(body.name, 60) || "Shopping list";
  if (findSharedListsForUser(me.id).filter((l) => l.ownerId === me.id).length >= MAX_LISTS_PER_MEMBER) return fail(400, `You can own up to ${MAX_LISTS_PER_MEMBER} shared lists.`);
  const now = new Date().toISOString();
  const list: SharedListRecord = { id: randomUUID(), ownerId: me.id, name, inviteCode: newListCode(), createdAt: now, closedAt: null };
  saveSharedList(list);
  addSharedListMemberIfRoom({ id: randomUUID(), listId: list.id, userId: me.id, joinedAt: now });
  return ok({ message: "List created.", data: listSummary(list, me.id) }, 201);
}

export function joinList(me: Member, body: Body): ServiceResult {
  const code = typeof body.code === "string" ? body.code : "";
  const list = findSharedListByInviteCode(code);
  if (!list) return fail(404, "That code did not match a list. Check it and try again.");
  if (isOnList(list.id, me.id)) return ok({ message: "You are already on this list.", data: listSummary(list, me.id) });
  const added = addSharedListMemberIfRoom({ id: randomUUID(), listId: list.id, userId: me.id, joinedAt: new Date().toISOString() });
  if (!added) return fail(400, `This list is full (up to ${SHARED_LIST_MAX_MEMBERS} people).`);
  return ok({ message: "You joined the list.", data: listSummary(list, me.id) });
}

/** The list with its people and items. Anyone not on the list gets the same "not found" as a list that does not exist. */
export function getList(me: Member, listId: string): ServiceResult {
  const list = findSharedListById(listId);
  if (!list || !isOnList(list.id, me.id)) return fail(404, "List not found.");
  return ok({
    data: {
      ...listSummary(list, me.id),
      members: findSharedListMembers(list.id).map((m) => ({ userId: m.userId, name: memberName(m.userId), isOwner: m.userId === list.ownerId, isMe: m.userId === me.id })),
      items: findSharedListItems(list.id).map((i) => ({ id: i.id, text: i.displayText, checked: i.checked, addedByName: memberName(i.addedBy), checkedByName: i.checkedBy ? memberName(i.checkedBy) : null, createdAt: i.createdAt })),
    },
  });
}

export function addListItems(me: Member, listId: string, body: Body): ServiceResult {
  const list = findSharedListById(listId);
  if (!list || !isOnList(list.id, me.id)) return fail(404, "List not found.");
  const raw = Array.isArray(body.texts) ? body.texts : typeof body.text === "string" ? [body.text] : [];
  const texts = raw.slice(0, MAX_ITEMS_PER_ADD).map((t) => text(t, MAX_ITEM_TEXT)).filter(Boolean);
  if (texts.length === 0) return fail(400, "Type what to add.");
  if (texts.some((t) => violatesCommunityRules(t))) return fail(400, "That wording breaks the Community rules. Please change it.");
  const existing = findSharedListItems(list.id);
  if (existing.length + texts.length > MAX_LIST_ITEMS) return fail(400, `A shared list holds up to ${MAX_LIST_ITEMS} items.`);
  const now = new Date().toISOString();
  const have = new Set(existing.filter((i) => !i.checked).map((i) => i.displayText.toLowerCase()));
  let added = 0;
  // Each item is written as its own row, so two people adding at the same moment never overwrite each other.
  for (const t of texts) {
    if (have.has(t.toLowerCase())) continue;
    have.add(t.toLowerCase());
    saveSharedListItem({ id: randomUUID(), listId: list.id, displayText: t, checked: false, addedBy: me.id, checkedBy: null, createdAt: now, updatedAt: now });
    added += 1;
  }
  return ok({ message: added === 0 ? "Already on the list." : `Added ${added}.`, added }, 201);
}

export function toggleListItem(me: Member, listId: string, body: Body): ServiceResult {
  const list = findSharedListById(listId);
  const item = typeof body.itemId === "string" ? findSharedListItemById(body.itemId) : undefined;
  if (!list || !item || item.listId !== list.id || !isOnList(list.id, me.id)) return fail(404, "Item not found.");
  const checked = !item.checked;
  saveSharedListItem({ ...item, checked, checkedBy: checked ? me.id : null, updatedAt: new Date().toISOString() });
  return ok({ checked });
}

export function deleteListItem(me: Member, listId: string, body: Body): ServiceResult {
  const list = findSharedListById(listId);
  const item = typeof body.itemId === "string" ? findSharedListItemById(body.itemId) : undefined;
  if (!list || !item || item.listId !== list.id || !isOnList(list.id, me.id)) return fail(404, "Item not found.");
  deleteSharedListItem(item.id);
  return ok({ message: "Removed." });
}

/** Anyone may leave. When the owner leaves, the list is closed for everyone (it has no one to hand out places). */
export function leaveList(me: Member, listId: string): ServiceResult {
  const list = findSharedListById(listId);
  if (!list || !isOnList(list.id, me.id)) return fail(404, "List not found.");
  if (list.ownerId === me.id) {
    deleteSharedList(list.id);
    return ok({ message: "You closed the list." });
  }
  removeSharedListMember(list.id, me.id);
  return ok({ message: "You left the list." });
}

export function removeListMember(me: Member, listId: string, body: Body): ServiceResult {
  const list = findSharedListById(listId);
  if (!list || !isOnList(list.id, me.id)) return fail(404, "List not found.");
  if (list.ownerId !== me.id) return fail(403, "Only the person who made the list can remove someone.");
  const target = typeof body.memberId === "string" ? body.memberId : "";
  if (!target || target === me.id || !isOnList(list.id, target)) return fail(404, "That person is not on the list.");
  removeSharedListMember(list.id, target);
  return ok({ message: "Removed from the list." });
}
