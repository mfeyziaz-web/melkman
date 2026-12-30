import test from "node:test";
import assert from "node:assert/strict";
import { copyTelegramPhotoToArchive, selectLargestPhoto } from "../src/telegram-media-archive.ts";

const photos = [
  { file_id: "small", width: 90, height: 90, file_size: 100 },
  { file_id: "large", width: 1200, height: 900, file_size: 8000 }
];

test("selects the highest-quality photo size", () => {
  assert.equal(selectLargestPhoto(photos)?.file_id, "large");
  assert.equal(selectLargestPhoto([]), null);
});

test("copies a photo to the private archive and returns confirmed identifiers", async () => {
  let request;
  const result = await copyTelegramPhotoToArchive("token", "-100123", 44, 8, photos, async (url, init) => {
    request = { url, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({
      ok: true,
      result: { message_id: 901, photo: [{ file_id: "archived-large", width: 1200, height: 900 }] }
    }), { status: 200 });
  });
  assert.equal(result.ok, true);
  assert.equal(result.archived.fileId, "archived-large");
  assert.equal(result.archived.archiveMessageId, "901");
  assert.equal(request.body.chat_id, "-100123");
  assert.equal(request.body.from_chat_id, 44);
  assert.equal(request.body.message_id, 8);
});

test("does not return identifiers when Telegram rejects the copy", async () => {
  const result = await copyTelegramPhotoToArchive("token", "-100123", 44, 8, photos, async () =>
    new Response(JSON.stringify({ ok: false, description: "forbidden" }), { status: 200 }));
  assert.equal(result.ok, false);
});

test("rejects missing archive configuration without making a request", async () => {
  let called = false;
  const result = await copyTelegramPhotoToArchive("token", " ", 44, 8, photos, async () => {
    called = true;
    return new Response("{}");
  });
  assert.equal(result.ok, false);
  assert.equal(called, false);
});
