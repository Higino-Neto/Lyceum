const COVER_WIDTH = 240;

/** A small JPEG data URL of a picked image: it is stored with the account, so every device shows it. */
export async function coverFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const width = Math.min(COVER_WIDTH, bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((bitmap.height * width) / bitmap.width);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.78);
}
