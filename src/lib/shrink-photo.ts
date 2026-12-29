import { FEEDBACK_PHOTO_MAX_BYTES } from "./feedback";

const MAX_SIDE = 1600;

/**
 * Re-encodes a picture in the browser as a smaller JPEG data URL. Drawing it
 * again also drops its metadata, such as where it was taken. Throws when the
 * browser can't read the file or it stays too large.
 */
export async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(
      1,
      MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is not available");
    context.fillStyle = "#fff"; // JPEG has no transparency
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    const base64 = dataUrl.split(",")[1] ?? "";
    if (!base64 || base64.length * 0.75 > FEEDBACK_PHOTO_MAX_BYTES) {
      throw new Error("Photo is empty or too large");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}
