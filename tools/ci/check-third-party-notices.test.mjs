import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { checkThirdPartyNotices } from "./check-third-party-notices.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const noticesText = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");

test("THIRD_PARTY_NOTICES.md matches vendored license texts, mobile icons, and locked versions", () => {
  const result = checkThirdPartyNotices({ root, noticesText });
  assert.equal(result.tablerMobileIcons, 24);
  assert.equal(result.selfDrawnMobileIcons, 20);
  assert.deepEqual(result.vectorGraphicsVersions, {
    vector_graphics: "1.2.3",
    vector_graphics_codec: "1.1.13",
    vector_graphics_compiler: "1.3.4",
  });
});

test("checkThirdPartyNotices fails closed on missing license text, stale icon, and locked version drift", () => {
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("Zero-Clause BSD\n=============", "") }),
    /license text missing from THIRD_PARTY_NOTICES\.md: backend\/src\/main\/resources\/static\/vendor\/htmx-2\.0\.10\/LICENSE/,
  );
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("normal,", "") }),
    /mobile Tabler icon asset missing from THIRD_PARTY_NOTICES\.md: normal\.svg/,
  );
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("`vector_graphics` 1.2.3", "`vector_graphics` 9.9.9") }),
    /locked version not documented for vector_graphics: 1\.2\.3/,
  );
});
