// Fork da casa: mantém a tela acesa num aparelho de parede, como o Echo Show 15 no Silk.
// O Silk volta para a tela inicial do Echo quando ninguém mexe; com um vídeo tocando ele fica.
// Por isso, além do Wake Lock (onde existe), toca em loop um vídeo preto de 16×16, mudo e invisível.
//
// Liga pela URL, uma vez em cada aparelho: /hauspanel?manter_acesa=1 (fica gravado no aparelho).
// Desliga com ?manter_acesa=0. Sem tela nas configurações, para o fork não brigar com o original.

// 16×16, preto, 2 s, H.264 baseline: o menor vídeo que o Silk toca.
export const TINY_MP4 = "data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMqbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlV0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAAAAABAAAAAAHNbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAThzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMiBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAe/+EAFmdCwB7ZHsBEAAADAAQAAAMACDxYuSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAApAAAAAAAAAABhzdHRzAAAAAAAAAAEAAAACAABAAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAACAAAAAQAAABxzdHN6AAAAAAAAAAAAAAACAAAChgAAAAoAAAAUc3RjbwAAAAAAAAABAAADWgAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuMS4xMDIAAAAIZnJlZQAAAphtZGF0AAACcAYF//9s3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBiMzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTAgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MToweDExMSBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MCBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAA5liIQFv///D0UAAU9/gAAAAAZBmjgK+oA=";

export const KEY = "hauspanel.keepAwake";
const PARAM = "manter_acesa";

/** Whether this screen should stay awake: the URL decides and is remembered; without it, what was remembered. */
export function keepAwakeWanted(search = globalThis.location?.search || "", store = globalThis.localStorage) {
  const v = new URLSearchParams(search).get(PARAM);
  if (v === "1" || v === "0") {
    try { v === "1" ? store?.setItem(KEY, "1") : store?.removeItem(KEY); } catch { /* private mode: only this visit */ }
    return v === "1";
  }
  try { return store?.getItem(KEY) === "1"; } catch { return false; }
}

/**
 * Keeps the screen on while the panel is open. Returns { stop() }.
 * `doc` and `nav` can be stand-ins in the tests.
 */
export function keepAwake(doc = globalThis.document, nav = globalThis.navigator) {
  let lock = null;
  let stopped = false;

  const video = doc.createElement("video");
  video.className = "hp-keep-awake";
  for (const a of ["muted", "loop", "playsinline", "autoplay"]) video.setAttribute(a, "");
  video.muted = true;
  video.loop = true;
  video.src = TINY_MP4;
  Object.assign(video.style, {
    position: "fixed", left: "0", bottom: "0", width: "2px", height: "2px",
    opacity: "0.01", pointerEvents: "none", zIndex: "-1",
  });
  doc.body.appendChild(video);

  const play = () => { if (!stopped) video.play?.()?.catch?.(() => {}); };
  const askLock = async () => {
    if (stopped || lock || !nav?.wakeLock?.request || doc.visibilityState === "hidden") return;
    try {
      lock = await nav.wakeLock.request("screen");
      lock.addEventListener?.("release", () => { lock = null; });
    } catch { lock = null; }
  };
  // Back on screen (or the first touch, where autoplay needs one): play again and ask for the lock again.
  const wake = () => { play(); askLock(); };
  doc.addEventListener("visibilitychange", wake);
  doc.addEventListener("pointerdown", wake, { capture: true });
  wake();
  // Some browsers pause a video nobody looks at: check now and then.
  const timer = setInterval(() => { if (video.paused) play(); }, 30000);

  return {
    video,
    stop() {
      stopped = true;
      clearInterval(timer);
      doc.removeEventListener("visibilitychange", wake);
      doc.removeEventListener("pointerdown", wake, { capture: true });
      video.pause?.();
      video.remove();
      lock?.release?.();
      lock = null;
    },
  };
}
