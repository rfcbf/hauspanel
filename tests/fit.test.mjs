// Rooms tab, "Fit to screen" (A66): columns, row height and scale so every room fits on the screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { planRoomsFit, colsFor } = await import(`${LIB}/fit.js`);

test("21 rooms on 3 floors fit a tablet next to the panel without scrolling", () => {
  // iPad in landscape with the Sidebar layout: about 800 × 640 for the rooms, three floor headings of 34 px.
  const p = planRoomsFit([6, 8, 7], 800, 640, { heads: 3, headH: 102, gap: 8 });
  assert.equal(p.scroll, false);
  const rows = [6, 8, 7].reduce((a, k) => a + Math.ceil(k / p.cols), 0);
  assert.ok(p.cols >= 3 && p.cols <= 4, `cols ${p.cols}`);
  assert.ok(102 + rows * p.rowH + 8 * (rows + 3 - 1) <= 640, "everything fits");
  assert.ok(p.rowH >= 40 && p.scale >= 0.7 && p.scale <= 1.35);
});

test("few rooms get bigger rows, capped", () => {
  const p = planRoomsFit([7], 820, 650, { gap: 8 });
  assert.equal(p.scroll, false);
  assert.ok(p.rowH > 58 && p.rowH <= 110, `rowH ${p.rowH}`);
  assert.ok(p.scale > 1 && p.scale <= 1.35);
});

test("too many rooms for the box: the smallest rows, then it scrolls", () => {
  const p = planRoomsFit([30, 30, 30], 700, 400, { heads: 3, headH: 90, gap: 8 });
  assert.equal(p.scroll, true);
  assert.equal(p.rowH, 40);
  assert.equal(p.scale, 0.7);
  assert.ok((700 - 8 * (p.cols - 1)) / p.cols >= 150, "rows stay wide enough to read");
});

test("nothing to place", () => {
  assert.equal(planRoomsFit([], 800, 600), null);
  assert.equal(planRoomsFit([3], 0, 600), null);
});

// Fixed number of columns per screen (A89): "Fill screen" only works out the height for that many columns.
const { planTiles, fixedCols } = await import(`${LIB}/fit.js`);
const cards = (n, extra = []) => [...Array.from({ length: n }, () => ({ w: 1, h: 1 })), ...extra];

test("fixed columns: exactly that many, cards as tall as fit", () => {
  const p = planTiles(cards(6), 1200, 600, { gap: 12, cols: 2 });
  assert.equal(p.c, 2);
  assert.equal(p.scroll, false);
  assert.ok(Math.abs(p.h - (600 - 24) / 3) < 0.01, `h ${p.h}`);
  // Auto picks more columns for the same six cards.
  assert.ok(planTiles(cards(6), 1200, 600, { gap: 12 }).c > 2);
});

test("fixed columns: wide cards and separators still fit", () => {
  const items = cards(4, [{ w: 2, h: 2 }, { w: 1, h: 1, full: true }, { w: 2, h: 1 }]);
  const p = planTiles(items, 900, 700, { gap: 12, cols: 2 });
  assert.equal(p.c, 2);
  assert.equal(p.scroll, false);
  // 2×2 card (2 rows), separator (1), wide card (1), four cards (2) = 6 rows
  assert.ok(Math.abs(p.h - Math.min(240, (700 - 60) / 6)) < 0.01, `h ${p.h}`);
});

test("fixed columns: too many cards scroll at the lowest height instead of adding columns", () => {
  const p = planTiles(cards(40), 1200, 500, { gap: 12, cols: 3 });
  assert.deepEqual([p.c, p.h, p.scroll], [3, 80, true]);
});

test("column setting: 2 to 6, anything else is auto", () => {
  assert.deepEqual(["2", 3, "6", "auto", undefined, "7", "1", "x"].map(fixedCols), [2, 3, 6, 0, 0, 0, 0, 0]);
});

test("columns for Home and room pages apart; rooms follow Home until set (#77)", async () => {
  const { colsFor } = await import(LIB + "fit.js");
  assert.equal(colsFor({}, false), "auto");
  assert.equal(colsFor({}, true), "auto");
  assert.equal(colsFor({ tileCols: "4" }, true), "4", "a choice from before holds for both");
  assert.equal(colsFor({ tileCols: "4", tileColsRoom: "3" }, true), "3");
  assert.equal(colsFor({ tileCols: "4", tileColsRoom: "3" }, false), "4");
  assert.equal(colsFor({ tileColsRoom: "auto", tileCols: "5" }, true), "auto");
});

// --- A162 (#77, #107): the Rooms tab has its own column count -----------------------------------
test("A162: Home, the Rooms tab and a single room each have their own count, falling back to Home (#107)", () => {
  // Nothing set: everything follows the screen.
  assert.equal(colsFor({}, "home"), "auto");
  assert.equal(colsFor({}, "rooms"), "auto");
  assert.equal(colsFor({}, "room"), "auto");
  assert.equal(colsFor(undefined, "rooms"), "auto");

  // Only Home set: the other two follow it, so a choice made before this change still holds.
  const home = { tileCols: "4" };
  assert.equal(colsFor(home, "home"), "4");
  assert.equal(colsFor(home, "rooms"), "4");
  assert.equal(colsFor(home, "room"), "4");

  // Each one set: each view keeps its own, which is the whole point (3 room cards, 5 tiles in a room).
  const all = { tileCols: "auto", tileColsRooms: "3", tileColsRoom: "5" };
  assert.equal(colsFor(all, "home"), "auto");
  assert.equal(colsFor(all, "rooms"), "3");
  assert.equal(colsFor(all, "room"), "5");
  // The Rooms tab does not take the count of a single room, and the other way round.
  assert.equal(colsFor({ tileColsRoom: "5" }, "rooms"), "auto");
  assert.equal(colsFor({ tileColsRooms: "3" }, "room"), "auto");
  // An unknown view is Home's.
  assert.equal(colsFor(all, "whatever"), "auto");
});

test("A162: a column count chosen by hand is kept, and only the row height worked out (#107)", () => {
  // Nine rooms on one floor in a wide box: on its own the planner balances height against width.
  const free = planRoomsFit([9], 1200, 700, {});
  assert.ok(free.cols >= 1, `free choice takes ${free.cols} columns`);
  // Asked for a different count, it takes that one instead.
  const want = free.cols === 3 ? 4 : 3;
  const fixed = planRoomsFit([9], 1200, 700, { cols: want });
  assert.equal(fixed.cols, want, "a count chosen by hand wins over the planner's own balance");
  assert.ok(fixed.rowH > 0 && fixed.scale > 0, "the row height is still worked out");
  // Even a count wider than it would ever choose by itself is kept.
  assert.equal(planRoomsFit([9], 1200, 700, { cols: 6 }).cols, 6);
  assert.equal(planRoomsFit([9], 1200, 700, { cols: 1 }).cols, 1);
  // Zero means "no choice made": as before.
  assert.equal(planRoomsFit([9], 1200, 700, { cols: 0 }).cols, free.cols);
  // No rooms, no plan.
  assert.equal(planRoomsFit([], 1200, 700, { cols: 3 }), null);
});

test("separators: tiles stay below theirs, no filling of gaps above; without one the grid fills gaps (#132)", async () => {
  const { rowsFor } = await import(LIB + "fit.js");
  const t = (w = 1, h = 1) => ({ w, h });
  // Two columns: a wide card leaves a gap only when a separator follows.
  const withSep = [t(1), { w: 1, h: 1, full: true }, t(1), t(1)];
  assert.equal(rowsFor(withSep, 2), 3, "row 1: tile + gap, row 2: separator, row 3: two tiles");
  // Without a separator: a 2-wide card after a single tile leaves a gap the next single tile fills (dense).
  assert.equal(rowsFor([t(1), t(2), t(1)], 2), 2);
  // With a separator further down, the same start may not be filled from behind it.
  assert.equal(rowsFor([t(1), t(2), { w: 1, h: 1, full: true }, t(1)], 2), 4);
});

test("A194: separator rows are low, so a separator takes no more room than a heading (#132)", async () => {
  const { sepRows, rowTemplate, planTiles } = await import(LIB + "fit.js");
  const t = (w = 1, h = 1) => ({ w, h });
  const sep = { w: 1, h: 1, full: true };
  const items = [t(1), t(1), sep, t(1), t(1, 2), sep, t(1)];
  assert.deepEqual(sepRows(items, 2), [1, 4], "a separator after the first row, one after the tall tile");
  assert.equal(rowTemplate(items, 2, "100px"), "100px auto 100px 100px auto 100px");
  // Without a separator: no low rows at all.
  assert.deepEqual(sepRows([t(1), t(2)], 2), []);
  assert.equal(rowTemplate([t(1), t(1), t(1)], 2, "h"), "h h");
  // Fitting counts a separator row as its own height, so the tiles get the rest: taller than before.
  const plain = planTiles(items, 900, 700, { gap: 12, cols: 2 });
  const low = planTiles(items, 900, 700, { gap: 12, cols: 2, sepH: 24 });
  assert.ok(low.h > plain.h, `${low.h} > ${plain.h}`);
  assert.ok(Math.abs(low.h * 4 + 24 * 2 + 12 * 5 - 700) < 1 || low.h === 260, "four tile rows and two separator rows fill the height");
});

test("fork da casa: com comfy, sem espaço os cartões não encolhem abaixo do mínimo e a página rola", () => {
  // 20 cômodos em 900×264 px (Echo Show com as câmeras no Início).
  const p = planTiles(cards(20), 900, 264, { gap: 12, minW: 150, minH: 112, comfy: true });
  assert.equal(p.scroll, true);
  assert.ok(p.w >= 150, `largura ${p.w}`);
  assert.ok(p.h >= 112, `altura ${p.h}`);
  // Sem comfy fica como antes: o menor possível.
  assert.equal(planTiles(cards(20), 900, 264, { gap: 12 }).h, 80);
});
