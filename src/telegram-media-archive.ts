export interface TelegramPhotoSize { file_id: string; width: number; height: number; file_size?: number; }
export interface ArchivedTelegramPhoto { fileId: string; archiveMessageId: string; }

type TelegramCopyResponse = {
  ok?: boolean;
  result?: {
    message_id?: number;
    photo?: TelegramPhotoSize[];
  };
};

export function selectLargestPhoto(photos: TelegramPhotoSize[]): TelegramPhotoSize | null {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  const valid = photos.filter(photo =>
    typeof photo.file_id === "string" && photo.file_id.length > 0 &&
    Number.isFinite(photo.width) && photo.width > 0 &&
    Number.isFinite(photo.height) && photo.height > 0
  );
  valid.sort((a, b) => (b.file_size ?? b.width * b.height) - (a.file_size ?? a.width * a.height));
  return valid[0] ?? null;
}

/** Uploads a received Telegram photo file_id into the private archive and returns only Telegram-confirmed archive identifiers. */
export async function copyTelegramPhotoToArchive(
  token: string,
  archiveChatId: string,
  photos: TelegramPhotoSize[],
  fetchImpl: typeof fetch = fetch,
  caption?: string
): Promise<{ ok: true; archived: ArchivedTelegramPhoto } | { ok: false; message: string }> {
  if (!token || !archiveChatId.trim()) return { ok: false, message: "آرشیو خصوصی تلگرام پیکربندی نشده است." };
  if (!selectLargestPhoto(photos)) return { ok: false, message: "تصویر معتبر دریافت نشد." };

  let response: Response;
  try {
    response = await fetchImpl(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: archiveChatId,
        photo: selectLargestPhoto(photos)!.file_id,
        ...(caption ? { caption: caption.slice(0, 1024) } : {})
      }),
      signal: AbortSignal.timeout(8_000)
    });
  } catch {
    return { ok: false, message: "ارتباط با آرشیو تلگرام برقرار نشد؛ تصویر ذخیره نشد." };
  }
  if (!response.ok) return { ok: false, message: "انتقال تصویر به آرشیو تلگرام ناموفق بود." };
  let payload: TelegramCopyResponse;
  try { payload = await response.json() as TelegramCopyResponse; }
  catch { return { ok: false, message: "پاسخ آرشیو تلگرام قابل‌خواندن نیست." }; }
  const archivedPhoto = payload.ok ? selectLargestPhoto(payload.result?.photo ?? []) : null;
  const archiveMessageId = payload.result?.message_id;
  if (!archivedPhoto || !Number.isSafeInteger(archiveMessageId) || !archiveMessageId) {
    return { ok: false, message: "تلگرام انتقال تصویر را تأیید نکرد." };
  }
  return {
    ok: true,
    archived: { fileId: archivedPhoto.file_id, archiveMessageId: String(archiveMessageId) }
  };
}


/** Sends up to ten archived property photos back to an authorized Telegram chat. */
export async function sendArchivedPhotoAlbum(token: string, chatId: number, fileIds: string[], fetchImpl: typeof fetch = fetch): Promise<{ ok: true; sent: number } | { ok: false; message: string }> {
  if (!token || !Number.isSafeInteger(chatId) || !fileIds.length || fileIds.length > 10 || fileIds.some(id => typeof id !== "string" || !id.trim() || id.length > 512)) {
    return { ok: false, message: "درخواست نمایش تصاویر معتبر نیست." };
  }
  const single = fileIds.length === 1;
  const method = single ? "sendPhoto" : "sendMediaGroup";
  const body = single ? { chat_id: chatId, photo: fileIds[0] } : { chat_id: chatId, media: fileIds.map(media => ({ type: "photo", media })) };
  try {
    const response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) return { ok: false, message: "ارسال تصاویر از آرشیو تلگرام ناموفق بود." };
    const payload = await response.json() as { ok?: boolean; result?: unknown };
    if (!payload.ok || (single ? !payload.result : !Array.isArray(payload.result))) return { ok: false, message: "تلگرام ارسال تصاویر را تأیید نکرد." };
    return { ok: true, sent: fileIds.length };
  } catch {
    return { ok: false, message: "ارتباط با آرشیو تلگرام برای نمایش تصاویر برقرار نشد." };
  }
}
