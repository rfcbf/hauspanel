// A picture of your own on a device or link tile (A298, #209): the layer on the tile, the button in edit mode
// and the small window behind it. The setting and its style are in look.js.
import { h, icon, slider } from "./util.js";
import { openSheet } from "./dialogs.js";
import { tilePicOf, tilePicStyle, setTilePic, uploadPicture, forgetPicture, TILE_DIM_MAX } from "./look.js";
import { t } from "./i18n.js";

/** Puts the picture (if there is one) and, in edit mode, the picture button on a tile. */
export function dressTile(ctx, el, key, name) {
  const pic = tilePicOf(ctx.settings.s, key);
  if (pic) {
    el.classList.add("has-pic");
    el.prepend(h("div", { class: "hp-tile-pic", style: tilePicStyle(pic) }));
  }
  if (!ctx.editing) return;
  const b = h("button", { class: `hp-edit-pic ${pic ? "active" : ""}`, "aria-label": t("tile_pic"), title: t("tile_pic") }, icon("mdi:image-outline"));
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  b.addEventListener("click", (e) => { e.stopPropagation(); openTilePic(ctx, key, name); });
  el.append(b);
}

function openTilePic(ctx, key, name) {
  const sheet = openSheet(ctx, { title: t("tile_pic"), subtitle: name, cls: "small tilepic" });
  const S = ctx.settings;
  const save = (pic) => { S.update((x) => setTilePic(x, key, pic)); draw(); };
  const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/gif", hidden: true });
  const body = h("div", {});
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    const old = tilePicOf(S.s, key);
    try {
      const id = await uploadPicture(ctx.hass, f);
      save({ id, fit: old?.fit || "cover", dim: old?.dim ?? 35 });
      if (old && old.id !== id) forgetPicture(ctx.hass, old.id);
    } catch {
      ctx.toast(t("bg_failed"));
    }
  });
  function draw() {
    const pic = tilePicOf(S.s, key);
    const pick = h("button", { class: `hp-btn ${pic ? "ghost" : "primary"}`, onclick: () => file.click() }, icon("mdi:image-outline"), pic ? t("bg_change") : t("bg_pick"));
    if (!pic) {
      body.replaceChildren(h("p", { class: "hp-muted small" }, t("tile_pic_hint")), h("div", { class: "hp-row-btns" }, pick));
      return;
    }
    const drop = h("button", { class: "hp-btn ghost" }, icon("mdi:close"), t("bg_remove"));
    drop.addEventListener("click", () => { save(null); forgetPicture(ctx.hass, pic.id); });
    const layer = h("div", { class: "hp-tile-pic", style: tilePicStyle(pic) });
    const preview = h("div", { class: "hp-tile has-pic hp-pic-preview" }, layer, h("div", { class: "hp-tile-text" }, h("div", { class: "hp-tile-name" }, name)));
    const fit = h("div", { class: "hp-seg" }, ["cover", "contain"].map((v) => {
      const b = h("button", { class: pic.fit === v ? "active" : "" }, t(`pic_${v}`));
      b.addEventListener("click", () => save({ ...pic, fit: v }));
      return b;
    }));
    const dim = slider({ value: pic.dim, min: 0, max: TILE_DIM_MAX, label: t("pic_dim"),
      onInput: (v) => Object.assign(layer.style, tilePicStyle({ ...pic, dim: v })), onChange: (v) => save({ ...pic, dim: v }) });
    body.replaceChildren(preview, fit, h("div", { class: "hp-label hp-pic-dim" }, t("pic_dim")), dim, h("div", { class: "hp-row-btns" }, pick, drop));
  }
  draw();
  sheet.body.append(body, file);
}
