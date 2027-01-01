import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { checkThirdPartyNotices } from "./check-third-party-notices.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const noticesText = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const mainDartText = readFileSync(path.join(root, "apps/mobile/lib/main.dart"), "utf8");
const manifestText = readFileSync(
  path.join(root, "apps/mobile/assets/datapacks/metro_map_pack/manifest.json"),
  "utf8",
);
const egovframeMirrorManifestText = readFileSync(
  path.join(root, "backend/quality/egovframe-local-maven-mirror.json"),
  "utf8",
);

test("THIRD_PARTY_NOTICES.md matches vendored license texts, mobile icons, and locked versions", () => {
  const result = checkThirdPartyNotices({ root, noticesText });
  assert.equal(result.tablerMobileIcons, 14);
  assert.equal(result.otherNoticedMobileIcons, 1);
  assert.equal(result.selfDrawnMobileIcons, 19);
  assert.deepEqual(result.embeddedSvgIconSources, ["Bootstrap Icons airplane-fill"]);
  assert.equal(result.flutterPatches, 1);
  assert.deepEqual(result.vectorGraphicsVersions, {
    vector_graphics: "1.2.3",
    vector_graphics_codec: "1.1.13",
    vector_graphics_compiler: "1.3.4",
  });
  assert.deepEqual(result.mobileLicenseRegistryPackages, [
    "empty-recent-search-warning-illustration",
    "bootstrap-icons",
    "material-design-icons",
    "flatbush",
    "tabler-icons",
  ]);
  assert.equal(result.manifestExcludedThirdPartyContent, 2);
  assert.equal(result.egovframeArtifacts, 11);
  assert.equal(result.requiredNoticeMarkers, 6);
});

test("checkThirdPartyNotices fails closed on missing license text, stale icon, missing referenced path, and locked version drift", () => {
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("Zero-Clause BSD\n=============", "") }),
    /license text missing from THIRD_PARTY_NOTICES\.md: backend\/src\/main\/resources\/static\/vendor\/htmx-2\.0\.10\/LICENSE/,
  );
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("notice_warning,", "") }),
    /mobile Tabler icon asset missing from THIRD_PARTY_NOTICES\.md: notice_warning\.svg/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("apps/mobile/assets/illustrations/empty_recent_search_warning.png", ""),
      }),
    /noticed asset path missing from THIRD_PARTY_NOTICES\.md: apps\/mobile\/assets\/illustrations\/empty_recent_search_warning\.png/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("apps/mobile/assets/icons/journey_subway_front.svg", ""),
      }),
    /noticed asset path missing from THIRD_PARTY_NOTICES\.md: apps\/mobile\/assets\/icons\/journey_subway_front\.svg/,
  );
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replaceAll("Copyright (c) 2019-2024 The Bootstrap Authors", "") }),
    /Bootstrap Icons notice missing from THIRD_PARTY_NOTICES\.md for: Bootstrap Icons airplane-fill/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("tools/ci/flutter-patches/3.44.0-ios-simulator-log-stream-ready.patch", ""),
      }),
    /Flutter patch missing from THIRD_PARTY_NOTICES\.md: tools\/ci\/flutter-patches\/3\.44\.0-ios-simulator-log-stream-ready\.patch/,
  );
  assert.throws(
    () => checkThirdPartyNotices({ root, noticesText: noticesText.replace("`vector_graphics` 1.2.3", "`vector_graphics` 9.9.9") }),
    /locked version not documented for vector_graphics: 1\.2\.3/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText,
        mainDartText: mainDartText.replace("['material-design-icons']", "['other-license']"),
      }),
    /mobile license registry entry missing: material-design-icons/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText,
        manifestText: manifestText.replace(
          "Bootstrap Icons airplane-fill (The Bootstrap Authors, MIT)",
          "Font Awesome Free plane icon (FortAwesome, CC BY 4.0)",
        ),
      }),
    /manifest excludedThirdPartyContent icon source mismatch for busan: Font Awesome is not embedded/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText,
        manifestText: manifestText.replace("KTX and other brand marks", "KTX/SRT and other brand marks"),
      }),
    /manifest excludedThirdPartyContent brand mark mismatch for busan: SRT is not embedded/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replaceAll("Copyright (c) 2011 Google Inc. All rights reserved.", ""),
      }),
    /Skia Ganesh notice marker missing from THIRD_PARTY_NOTICES\.md/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replaceAll("https://www.svgrepo.com/svg/501793/warning", ""),
      }),
    /SVG Repo warning illustration notice marker missing from THIRD_PARTY_NOTICES\.md/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("The eGovernment Standard Framework", ""),
      }),
    /eGovFrame notice marker missing from THIRD_PARTY_NOTICES\.md/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("org.egovframe.rte:egovframe-rte-ptl-mvc:5.0.0", ""),
      }),
    /eGovFrame artifact missing from THIRD_PARTY_NOTICES\.md: org\.egovframe\.rte:egovframe-rte-ptl-mvc:5\.0\.0/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText: noticesText.replace("backend/quality/egovframe-local-maven-mirror.json", ""),
      }),
    /noticed asset path missing from THIRD_PARTY_NOTICES\.md: backend\/quality\/egovframe-local-maven-mirror\.json/,
  );
  assert.throws(
    () =>
      checkThirdPartyNotices({
        root,
        noticesText,
        egovframeMirrorManifestText: egovframeMirrorManifestText.replaceAll(
          '"org.egovframe.rte:egovframe-rte-ptl-mvc:5.0.0"',
          '"org.egovframe.rte:egovframe-rte-new-module:5.0.0"',
        ),
      }),
    /eGovFrame artifact missing from THIRD_PARTY_NOTICES\.md: org\.egovframe\.rte:egovframe-rte-new-module:5\.0\.0/,
  );
});
