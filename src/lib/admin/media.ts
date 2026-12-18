import { createHash } from "node:crypto";
import sharp, { type Metadata, type OutputInfo } from "sharp";
import type { Database } from "@/db/connect";
import * as s from "@/db/schema";

/*
 * Photo uploads. Every file is decoded and drawn again as WebP, so what is stored is always a clean
 * image: no camera, owner or location data (sharp keeps none unless asked), turned the right way up,
 * at most 2400 pixels on its long side. Anything that is not a readable photo is refused.
 */

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_SIDE = 2400;
const MIN_SIDE = 600;
const READABLE = new Set(["jpeg", "png", "webp", "avif", "heif", "tiff"]);

export class PhotoRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoRefused";
  }
}

export async function storePhoto(
  db: Database,
  bytes: Buffer,
  originalName: string | null,
  actorUserId: string,
): Promise<{ id: string; width: number; height: number }> {
  if (bytes.byteLength === 0) throw new PhotoRefused("The file is empty.");
  if (bytes.byteLength > MAX_UPLOAD_BYTES)
    throw new PhotoRefused(
      "The photo is larger than 20 MB. Export a smaller copy.",
    );
  let meta: Metadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
  } catch {
    meta = {} as Metadata;
  }
  if (!meta.format || !READABLE.has(meta.format))
    throw new PhotoRefused(
      "This file is not a photo the store can read. Use JPEG, PNG or WebP (on an iPhone, export the photo as JPEG).",
    );
  const longSide = Math.max(meta.width ?? 0, meta.height ?? 0);
  if (longSide < MIN_SIDE)
    throw new PhotoRefused(
      `The photo is ${meta.width}×${meta.height} pixels; use one at least ${MIN_SIDE} pixels on its long side (2000 or more looks best when customers zoom).`,
    );
  let output: { data: Buffer; info: OutputInfo };
  try {
    output = await sharp(bytes, { limitInputPixels: 100_000_000 })
      .rotate()
      .resize({
        width: MAX_SIDE,
        height: MAX_SIDE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 86, effort: 4 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new PhotoRefused(
      "The photo could not be read. Try exporting it again as JPEG.",
    );
  }
  const [row] = await db
    .insert(s.mediaFiles)
    .values({
      contentType: "image/webp",
      width: output.info.width,
      height: output.info.height,
      byteSize: output.data.byteLength,
      sha256: createHash("sha256").update(output.data).digest("hex"),
      data: output.data,
      originalName: originalName?.slice(0, 200) ?? null,
      createdByUserId: actorUserId,
    })
    .returning({
      id: s.mediaFiles.id,
      width: s.mediaFiles.width,
      height: s.mediaFiles.height,
    });
  return row!;
}
