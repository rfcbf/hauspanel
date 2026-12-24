// Assist from the header (A294, #207). In the Home Assistant app the button opens the app's own Assist, with
// voice; in a browser a small window of ours sends the text to conversation/process, because Home Assistant's
// dialog can't be opened from a panel of our own.
import { h, icon } from "./util.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";

/** What Assist said: the plain speech, or the text of an error; "" for nothing. */
export function assistAnswer(res) {
  const sp = res?.response?.speech;
  return String(sp?.plain?.speech || sp?.ssml?.speech?.replace(/<[^>]*>/g, "") || "").trim();
}

/** The message for the companion app when it brings its own Assist, else null (as Home Assistant's frontend does it). */
export const appAssist = (hass) => (hass?.auth?.external?.config?.hasAssist
  ? { type: "assist/show", payload: { pipeline_id: "last_used", start_listening: true } } : null);

/** The agent and language of the preferred assistant: { agent_id, language } as far as they are known. */
export function preferredAgent(res) {
  const p = res?.pipelines?.find((x) => x.id === res.preferred_pipeline);
  if (!p) return {};
  return { ...(p.conversation_engine ? { agent_id: p.conversation_engine } : {}), ...(p.conversation_language && p.conversation_language !== "*" ? { language: p.conversation_language } : {}) };
}

export function openAssist(ctx) {
  const msg = appAssist(ctx.hass);
  if (msg) { ctx.hass.auth.external.fireMessage(msg); return; }
  const sheet = openSheet(ctx, { title: "Assist", cls: "small assist" });
  const log = h("div", { class: "hp-as-log", "aria-live": "polite" }, h("div", { class: "hp-as-msg" }, t("assist_hello")));
  const input = h("input", { class: "hp-input", type: "text", placeholder: t("assist_ask"), enterkeyhint: "send", autocomplete: "off" });
  const send = h("button", { class: "hp-round", "aria-label": t("assist_send") }, icon("mdi:send"));
  let agent = null;
  let conversation = null;
  let busy = false;
  const say = (text, cls = "") => {
    const el = h("div", { class: `hp-as-msg ${cls}` }, text);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  };
  const ask = async () => {
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    input.value = "";
    say(text, "me");
    const wait = say("…");
    try {
      if (!agent) agent = await ctx.hass.callWS({ type: "assist_pipeline/pipeline/list" }).then(preferredAgent).catch(() => ({}));
      const res = await ctx.hass.callWS({ type: "conversation/process", text, language: ctx.hass.language, ...agent, ...(conversation ? { conversation_id: conversation } : {}) });
      conversation = res?.conversation_id || null;
      wait.textContent = assistAnswer(res) || t("assist_done");
      if (res?.response?.response_type === "error") wait.classList.add("bad");
    } catch {
      wait.textContent = t("assist_failed");
      wait.classList.add("bad");
    }
    log.scrollTop = log.scrollHeight;
    busy = false;
  };
  send.addEventListener("click", ask);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) ask(); });
  sheet.body.append(log, h("div", { class: "hp-as-row" }, input, send));
  setTimeout(() => input.focus(), 60);
}
