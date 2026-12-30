import { FEEDBACK_PHOTO_MAX_BYTES } from "@/lib/feedback";
import { generateId } from "@/lib/generate-id";
import { s3 } from "@/lib/minio";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

/** The JPEG bytes of a base64 photo, or null when it isn't an acceptable one. */
export function decodePhoto(base64: string): Buffer | null {
  const bytes = Buffer.from(base64, "base64");
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isJpeg && bytes.length <= FEEDBACK_PHOTO_MAX_BYTES ? bytes : null;
}

/** Reads a stored photo back, given the link that storePhotos returned. */
export async function loadPhoto(url: string): Promise<Buffer> {
  const at = url.lastIndexOf("/feedback/");
  if (at < 0) throw new Error("Not a feedback photo");
  try {
    const file = await s3.send(
      new GetObjectCommand({ Bucket: "images", Key: url.slice(at + 1) }),
      { abortSignal: AbortSignal.timeout(10_000) },
    );
    const bytes = await file.Body?.transformToByteArray();
    if (!bytes?.length) throw new Error("Photo is empty");
    return Buffer.from(bytes);
  } catch (error) {
    // Storage may refuse reads or have moved: the public link still works.
    console.error("Feedback photo not read from storage:", error);
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Photo link answered ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
}

/**
 * Stores the photos and returns their links. The bucket is public, so the
 * random name is what keeps a photo private.
 */
export async function storePhotos(photos: Buffer[]): Promise<string[]> {
  return Promise.all(
    photos.map(async (bytes) => {
      const key = `feedback/${generateId()}.jpg`;
      await s3.send(
        new PutObjectCommand({
          Bucket: "images",
          Key: key,
          Body: bytes,
          ContentType: "image/jpeg",
        }),
        // Without this a stuck photo server would keep requests open.
        { abortSignal: AbortSignal.timeout(20_000) },
      );
      return `${process.env.PATH_UPLOAD}/${key}`;
    }),
  );
}
