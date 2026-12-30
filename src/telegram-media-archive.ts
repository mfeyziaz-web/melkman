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

/** Copies a property photo to the private archive and returns only Telegram-confirmed archive identifiers. */
export async function copyTelegramPhotoToArchive(
  token: string,
  archiveChatId: string,
  sourceChatId: number,
  sourceMessageId: number,
  photos: TelegramPhotoSize[],
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: true; archived: ArchivedTelegramPhoto } | { ok: false; message: string }> {
  if (!token || !archiveChatId.trim()) return { ok: false, message: "آرشیو خصوصی تلگرام پیکربندی نشده است." };
  if (!Number.isSafeInteger(sourceChatId) || !Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
    return { ok: false, message: "شناسه پیام مبدأ معتبر نیست." };
  }
  if (!selectLargestPhoto(photos)) return { ok: false, message: "تصویر معتبر دریافت نشد." };

  const response = await fetchImpl(`https://api.telegram.org/bot${token}/copyMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: archiveChatId,
      from_chat_id: sourceChatId,
      message_id: sourceMessageId
    }),
    signal: AbortSignal.timeout(8_000)
  });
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
