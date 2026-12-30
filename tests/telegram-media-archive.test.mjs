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

test("uploads a photo file_id to the private archive and returns confirmed identifiers", async () => {
  let request;
  const result = await copyTelegramPhotoToArchive("token", "-100123", photos, async (url, init) => {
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
  assert.equal(request.body.photo, "large");
  assert.equal(request.url.endsWith("/sendPhoto"), true);
});

test("does not return identifiers when Telegram rejects the archive upload", async () => {
  const result = await copyTelegramPhotoToArchive("token", "-100123", photos, async () =>
    new Response(JSON.stringify({ ok: false, description: "forbidden" }), { status: 200 }));
  assert.equal(result.ok, false);
});

test("handles archive network failures without throwing", async () => {
  const result = await copyTelegramPhotoToArchive("token", "-100123", photos, async () => {
    throw new Error("network unavailable");
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /ارتباط با آرشیو تلگرام/);
});

test("rejects missing archive configuration without making a request", async () => {
  let called = false;
  const result = await copyTelegramPhotoToArchive("token", " ", photos, async () => {
    called = true;
    return new Response("{}");
  });
  assert.equal(result.ok, false);
  assert.equal(called, false);
});


import { sendArchivedPhotoAlbum } from "../src/telegram-media-archive.ts";

test("sends one archived photo with sendPhoto and confirms Telegram response", async () => {
  let request;
  const result = await sendArchivedPhotoAlbum("token", 123, ["archived-one"], async (url, init) => {
    request = { url, body: JSON.parse(init.body) };
    return Response.json({ ok: true, result: { message_id: 902 } });
  });
  assert.deepEqual(result, { ok: true, sent: 1 });
  assert.equal(request.url.endsWith("/sendPhoto"), true);
  assert.equal(request.body.photo, "archived-one");
});

test("sends multiple archived photos as a Telegram media group", async () => {
  let request;
  const result = await sendArchivedPhotoAlbum("token", 123, ["archived-one", "archived-two"], async (url, init) => {
    request = { url, body: JSON.parse(init.body) };
    return Response.json({ ok: true, result: [{ message_id: 903 }, { message_id: 904 }] });
  });
  assert.deepEqual(result, { ok: true, sent: 2 });
  assert.equal(request.url.endsWith("/sendMediaGroup"), true);
  assert.deepEqual(request.body.media.map(item => item.media), ["archived-one", "archived-two"]);
});

test("handles Telegram rejection and network failure when sending archived photos", async () => {
  const rejected = await sendArchivedPhotoAlbum("token", 123, ["archived-one"], async () =>
    Response.json({ ok: false, description: "forbidden" }));
  assert.equal(rejected.ok, false);
  const network = await sendArchivedPhotoAlbum("token", 123, ["archived-one"], async () => {
    throw new Error("network unavailable");
  });
  assert.equal(network.ok, false);
  assert.match(network.message, /ارتباط با آرشیو تلگرام/);
});
