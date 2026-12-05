// Integrations worth adding (#78): which are missing, put aside, where to get them, texts for each.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { KNOWN_INTEGRATIONS, INTG_AREAS, missingIntegrations, integrationLink, asideIntegrations } = await import(LIB + "integrations.js");
const { BUILTIN } = await import(LIB + "i18n.js");

test("what is missing: not set up and not put aside, set up read from the components", () => {
  const all = missingIntegrations([], []);
  assert.equal(all.length, KNOWN_INTEGRATIONS.length);
  const some = missingIntegrations(["frigate", "music_assistant", "light"], ["kia_uvo"]);
  assert.ok(!some.some((x) => ["frigate", "music_assistant", "kia_uvo"].includes(x.domain)));
  assert.ok(some.some((x) => x.domain === "tankerkoenig"));
  assert.deepEqual(missingIntegrations(KNOWN_INTEGRATIONS.map(([d]) => d)), []);
});

test("links: HACS to its repository, Home Assistant's own only for admins", () => {
  assert.equal(integrationLink({ domain: "frigate", repo: "blakeblackshear/frigate-hass-integration" }, false), "https://github.com/blakeblackshear/frigate-hass-integration");
  assert.equal(integrationLink({ domain: "tankerkoenig", repo: null }, true), "/config/integrations/dashboard/add?domain=tankerkoenig");
  assert.equal(integrationLink({ domain: "tankerkoenig", repo: null }, false), null);
});

test("every entry has an area and a text in English and German", () => {
  // Fork da casa: um 5º campo pode apontar o texto de outra integração (Avisos do INMET usa o do DWD).
  for (const [d, name, area, , text] of KNOWN_INTEGRATIONS) {
    assert.ok(name && INTG_AREAS.includes(area), d);
    const key = text || `intg_${d}`;
    assert.ok(BUILTIN.en[key] && BUILTIN.de[key], d);
  }
});

// --- A159 (#78): what was put aside can come back -----------------------------------------------
test("A159: the ones put aside are listed apart, and only while they are still missing (#78)", () => {
  const all = missingIntegrations([], []).map((x) => x.domain);
  assert.ok(all.length > 3, "there are integrations to put aside");
  const [one, two] = all;

  // Nothing put aside: nothing to bring back.
  assert.deepEqual(asideIntegrations([], []), []);
  assert.deepEqual(asideIntegrations([], null), []);
  // Two put aside: they leave the main list and show up in the other one.
  const hidden = [one, two];
  assert.deepEqual(asideIntegrations([], hidden).map((x) => x.domain), [one, two]);
  const left = missingIntegrations([], hidden).map((x) => x.domain);
  assert.ok(!left.includes(one) && !left.includes(two), "put aside, so out of the main list");
  assert.equal(left.length, all.length - 2);
  // One of them set up since: it is gone from both lists — there is nothing to bring back.
  assert.deepEqual(asideIntegrations([one], hidden).map((x) => x.domain), [two]);
  assert.ok(!missingIntegrations([one], hidden).map((x) => x.domain).includes(one));
  // A domain that HausPanel knows nothing about is simply ignored.
  assert.deepEqual(asideIntegrations([], ["not_an_integration"]), []);
  // Every entry carries what a row needs.
  for (const it of asideIntegrations([], hidden)) {
    assert.ok(it.domain && it.name && it.area, JSON.stringify(it));
  }
});
