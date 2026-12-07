// Photos on dishes and shared recipes. Each photo is one small file beside the datastore (not inside db.json), named by the dish's or recipe's own id, so adding,
// replacing or removing a photo never touches the datastore. Only JPEG, PNG and WebP, recognised by the file's own first bytes (never SVG), capped at 600 KB.
// A shared recipe gets its own copy of the dish's photo when shared, so changing or deleting the dish photo later never changes what others see.
import fs from "fs";
import path from "path";

import { dataDirectory } from "./db";
import { detectLogoType, type LogoType } from "./gym-logo-store";

export const MAX_RECIPE_PHOTO_BYTES = 600_000;

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const EXTS: LogoType["ext"][] = ["png", "jpg", "webp"];
const DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/;

function photoDir(): string {
  return path.join(dataDirectory(), "recipe-photos");
}
function fileFor(id: string, ext: string): string {
  return path.join(photoDir(), `${id}.${ext}`);
}

/** Turns an uploaded data URL into checked bytes, or null when it is not an acceptable photo. */
export function parsePhotoDataUrl(value: unknown): { bytes: Buffer; type: LogoType } | null {
  if (typeof value !== "string" || value.length > MAX_RECIPE_PHOTO_BYTES * 1.4) return null;
  const match = DATA_URL.exec(value);
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length === 0 || bytes.length > MAX_RECIPE_PHOTO_BYTES) return null;
  const type = detectLogoType(bytes);
  return type ? { bytes, type } : null;
}

export function saveRecipePhoto(id: string, bytes: Uint8Array, type: LogoType): void {
  if (!SAFE_ID.test(id)) throw new Error("Unsafe id.");
  fs.mkdirSync(photoDir(), { recursive: true });
  removeRecipePhoto(id);
  const target = fileFor(id, type.ext);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, bytes, { mode: 0o600 });
  fs.renameSync(tmp, target);
}

export function removeRecipePhoto(id: string): void {
  if (!SAFE_ID.test(id)) return;
  for (const ext of EXTS) fs.rmSync(fileFor(id, ext), { force: true });
}

export function readRecipePhoto(id: string): { data: Buffer; mime: LogoType["mime"] } | null {
  if (!SAFE_ID.test(id)) return null;
  for (const ext of EXTS) {
    const file = fileFor(id, ext);
    if (!fs.existsSync(file)) continue;
    const data = fs.readFileSync(file);
    const type = detectLogoType(data);
    if (type) return { data, mime: type.mime };
  }
  return null;
}

/** Copies one photo to another id (sharing a dish, or saving a shared recipe as a dish). Returns whether there was a photo to copy. */
export function copyRecipePhoto(fromId: string, toId: string): boolean {
  const photo = readRecipePhoto(fromId);
  if (!photo) return false;
  const type = detectLogoType(photo.data);
  if (!type) return false;
  saveRecipePhoto(toId, photo.data, type);
  return true;
}

/** The response for a photo request: a fixed image type from the file's own bytes, no way to run anything in it. Private (per member), so never shared in a cache. */
export function photoResponse(id: string): Response {
  const photo = readRecipePhoto(id);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mime,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, max-age=300",
    },
  });
}
