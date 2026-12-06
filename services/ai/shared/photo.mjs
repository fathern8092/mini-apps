import { ApiError, readBoundedBytes } from "./http.mjs";

export async function readPhoto(request, { gamePlatforms } = {}) {
  const game = !!gamePlatforms;
  const limit = 620000;
  const tooBig = new ApiError(413, "The image is too large.");
  if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data")) throw new ApiError(415, "Expected a photo upload.");
  if (Number(request.headers.get("Content-Length")) > limit) throw tooBig;
  if (!request.body) throw new ApiError(400, "Missing photo.");
  const bytes = await readBoundedBytes(request.body, limit, tooBig);
  let form;
  try { form = await new Response(bytes, { headers: { "Content-Type": request.headers.get("Content-Type") } }).formData(); }
  catch { throw new ApiError(400, "Invalid scan request."); }
  const photo = form.get("photo"), profile = form.get("profile"), system = game ? form.get("system") || "" : "";
  if (!(photo instanceof Blob) || photo.type !== "image/jpeg" || !photo.size ||
      (!game && (typeof profile !== "string" || !profile.trim() || profile.length > 800)) ||
      (game && (typeof system !== "string" || (system && !gamePlatforms.includes(system))))) {
    throw new ApiError(400, game ? "Choose a JPEG game photo and a supported console." : "Choose a JPEG sleeve photo and a taste profile of up to 800 characters.");
  }
  const imageBytes = new Uint8Array(await photo.arrayBuffer());
  if (imageBytes[0] !== 255 || imageBytes[1] !== 216 || imageBytes[2] !== 255) throw new ApiError(400, "Invalid JPEG photo.");
  let binary = "";
  for (let i = 0; i < imageBytes.length; i += 8192) binary += String.fromCharCode(...imageBytes.subarray(i, i + 8192));
  return { profile, system, signature: form.get("signature"), image: "data:image/jpeg;base64," + btoa(binary) };
}
