// Camera clips without Frigate (A239, #161): dates and times from the media browser's titles, the newest first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { titleDate, titleTime, newestFolder, folderClips, clipSources, loadClips } = await import(LIB + "clips.js");

test("A239: dates and times from Reolink's and Tapo's titles", () => {
  assert.deepEqual(titleDate("2026/12/11"), { y: 2026, m: 12, d: 11 });
  assert.deepEqual(titleDate("2026-12-09"), { y: 2026, m: 12, d: 9 });
  assert.equal(titleDate("Motion"), null);
  assert.equal(titleDate("2026/13/01"), null);
  assert.equal(titleTime("14:03:27 0:00:31"), 14 * 3600 + 3 * 60 + 27, "Reolink: the start, not the length");
  assert.equal(titleTime("✓ 07:15:00-07:15:42"), 7 * 3600 + 15 * 60, "Tapo, with its ready mark");
  assert.equal(titleTime("08:05"), 8 * 3600 + 5 * 60);
  assert.equal(titleTime("Front door"), null);
});

test("A239: the newest day folder, then its clips newest first, with their thumbnails", () => {
  const days = [{ title: "2026/12/9", can_expand: true }, { title: "2026/12/11", can_expand: true }, { title: "2026/12/10", can_expand: true }];
  assert.equal(newestFolder(days).title, "2026/12/11");
  assert.equal(newestFolder([{ title: "a", can_play: true }]), null);
  const kids = [
    { title: "09:00:00 0:00:20", can_play: true, media_content_id: "a", thumbnail: "/t/a" },
    { title: "14:03:27 0:00:31", can_play: true, media_content_id: "b" },
    { title: "Motion", can_expand: true, media_content_id: "x" },
  ];
  const clips = folderClips(kids, { y: 2026, m: 12, d: 11 });
  assert.deepEqual(clips.map((c) => c.id), ["b", "a"]);
  assert.equal(clips[0].at.getHours(), 14);
  assert.equal(clips[0].at.getDate(), 11);
  assert.equal(clips[1].thumb, "/t/a");
  assert.equal(clips[0].thumb, null, "no thumbnail: the camera icon is shown");
});

test("A239: down from the camera's folder to the newest day, into its triggers, merged by time", async () => {
  const tree = {
    cam: { title: "Front", children: [{ title: "2026/12/10", can_expand: true, media_content_id: "d10" }, { title: "2026/12/11", can_expand: true, media_content_id: "d11" }] },
    d11: { title: "2026/12/11", children: [{ title: "Motion", can_expand: true, media_content_id: "m" }, { title: "Person", can_expand: true, media_content_id: "p" }] },
    m: { children: [{ title: "10:00:00 0:00:10", can_play: true, media_content_id: "m1" }] },
    p: { children: [{ title: "12:30:00 0:00:15", can_play: true, media_content_id: "p1" }, { title: "08:00:00 0:00:09", can_play: true, media_content_id: "p2" }] },
  };
  const seen = [];
  const browse = async (id) => { seen.push(id); return tree[id]; };
  const list = await loadClips(browse, "cam", { limit: 2 });
  assert.deepEqual(list.map((c) => c.id), ["p1", "m1"]);
  assert.ok(!seen.includes("d10"), "older days are not opened");
  assert.deepEqual(clipSources({ camClips: { "camera.front": { id: "media-source://reolink/x", title: "Front" }, "camera.bad": { id: "" }, "light.x": { id: "y" } } }),
    [{ camera: "camera.front", id: "media-source://reolink/x", title: "Front" }]);
  assert.deepEqual(clipSources({}), []);
});
