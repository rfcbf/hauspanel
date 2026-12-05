// Fork da casa: os Avisos do INMET (rfcbf/ha-avisos-inmet) aparecem como os do DWD.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { warningInfo, warningLine } = await import(LIB + "warnings.js");

test("an INMET sensor lists its warnings like DWD, the worst first", () => {
  const id = "sensor.avisos_do_inmet";
  const hass = {
    entities: { [id]: { platform: "avisos_inmet" } },
    states: { [id]: { state: "2", attributes: {
      warning_count: 2,
      warning_1_headline: "Baixa Umidade — Perigo Potencial", warning_1_description: "Umidade entre 30% e 20%.", warning_1_level: 2,
      warning_1_start: "2026-12-05T12:00:00-03:00", warning_1_end: "2026-12-05T18:00:00-03:00",
      warning_2_headline: "Tempestade — Perigo", warning_2_description: "Chuva forte.", warning_2_instruction: "Evite árvores.", warning_2_level: 3,
      warning_2_start: "2026-12-05T00:01:00-03:00", warning_2_end: "2026-12-05T23:59:00-03:00",
    } } },
  };
  const list = warningInfo(hass, id);
  assert.equal(list.length, 2);
  assert.equal(list[0].headline, "Tempestade — Perigo");
  assert.equal(list[0].instruction, "Evite árvores.");
  assert.equal(warningLine(list), "Tempestade — Perigo +1");
  hass.states[id] = { state: "0", attributes: { warning_count: 0 } };
  assert.deepEqual(warningInfo(hass, id), []);
});
