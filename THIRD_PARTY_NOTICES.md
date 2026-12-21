# Third-Party Software Notices and Licenses

This monorepo incorporates or adapts components, architectural patterns, and algorithms from the following open-source software under permissive licenses.

---

## 1. fastutil (`Apache-2.0`)

- **Project**: [vigna/fastutil](https://github.com/vigna/fastutil)
- **Copyright**: Copyright (C) 2002-2024 Sebastiano Vigna
- **License**: Apache License, Version 2.0
- **Notice**:
  - Hash mixing function `HashCommon.mix(long)` using the 64-bit golden-ratio multiplier (`0x9E3779B97F4A7C15L`) and shift-xor operations.
  - Open-addressing table indexing, flat array slot mapping, and dirty touched slot tracking patterns.
  - Applied in `com.easysubway.route.application.service.PrimitiveLongObjectMap` and `com.easysubway.route.application.service.BitPackedOdFareStore`.

```text
Apache License, Version 2.0, January 2004
http://www.apache.org/licenses/
```

---

## 2. nigiri (`MIT License`)

- **Project**: [motis-project/nigiri](https://github.com/motis-project/nigiri)
- **Copyright**: Copyright (c) 2022 Felix Gündling / MOTIS Project
- **License**: MIT License
- **Notice**:
  - Timetable flat contiguous memory layout and static integer indexing for transit entities.
  - 64-bit service day bitfield masking and active day presence testing without locks.
  - 64-bit word packing matrix design for origin-destination transit metrics.
  - Applied in `com.easysubway.route.application.service.RouteTimetableRaptorPlanner` and `com.easysubway.route.application.service.BitPackedOdFareStore`.

```text
MIT License

Copyright (c) 2022 Felix Gündling / MOTIS Project

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 3. Guava (Google Core Libraries for Java) (`Apache-2.0`)

- **Project**: [google/guava](https://github.com/google/guava)
- **Copyright**: Copyright (C) 2011 The Guava Authors
- **License**: Apache License, Version 2.0
- **Notice**:
  - In-memory bounded cache structure (`CacheBuilder`) and concurrent map view with strict capacity bounds.
  - Applied in `com.easysubway.realtime.application.RealtimeGatewayService`.

```text
Apache License, Version 2.0, January 2004
http://www.apache.org/licenses/
```

---

## 4. Tabler UI (`tabler/tabler`) & Tabler Icons (`tabler/tabler-icons`) (`MIT License`)

- **Upstream**: https://github.com/tabler/tabler , https://github.com/tabler/tabler-icons (`v3.53.0`)
- **License**: MIT License
- **Attribution**: Copyright (c) 2018-2026 The Tabler Authors (Paweł Kuna)
- **Vendored / Ported Assets & Files**:
  - Backend: `backend/src/main/resources/static/vendor/tabler-icons-3.53.0/{LICENSE,SHA256SUMS.txt,icons/*.svg}`, `backend/src/main/resources/static/icons/{admin-symbols.svg,tabler-symbols.svg}`, `backend/src/main/resources/static/css/{admin-components.css,admin-data.css,operator-v3.css}`
  - Mobile: `apps/mobile/assets/icons/tabler/{LICENSE,*.svg}`, `apps/mobile/assets/icons/*.svg`, `apps/mobile/lib/core/ui/app_svg_icon.dart`

```text
MIT License

Copyright (c) 2018-2026 The Tabler Authors (Paweł Kuna)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 5. Primer CSS (`primer/css`) (`MIT License`)

- **Upstream**: https://github.com/primer/css
- **License**: MIT License
- **Attribution**: Copyright (c) GitHub, Inc.
- **Ported / Adapted Files**:
  - `backend/src/main/resources/static/css/{admin-components.css,operator-v3.css}`
  - `backend/src/main/resources/templates/{admin,operator}/fragments/empty-state.html`

---

## 6. flatbush (`ISC License`)

- **Version**: 4.4.0
- **Upstream**: https://github.com/mourner/flatbush
- **License**: ISC License
- **Copyright**: Copyright (c) 2018 Vladimir Agafonkin
- **Ported In**: `apps/mobile/lib/features/network_map/domain/flatbush_spatial_index.dart`

```text
ISC License

Copyright (c) 2018 Vladimir Agafonkin

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

---

## 7. Flutter `vector_graphics_codec` & `vector_graphics_compiler` (`BSD-3-Clause`)

- **Upstream**: https://github.com/flutter/packages (`packages/vector_graphics_codec`, `packages/vector_graphics_compiler`)
- **License**: BSD-3-Clause
- **Copyright**: Copyright 2013 The Flutter Authors. All rights reserved.
- **Adapted In**: `tools/route-map/vec-codec.mjs` (`.vec` binary wire format codec), `tools/route-map/outline-basemap-text.mjs`

```text
Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above
      copyright notice, this list of conditions and the following
      disclaimer in the documentation and/or other materials provided
      with the distribution.
    * Neither the name of Google Inc. nor the names of its
      contributors may be used to endorse or promote products derived
      from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## 8. Skia Ganesh Op-Batching (`google/skia`) (`BSD-3-Clause`)

- **Upstream**: https://github.com/google/skia (`src/gpu/ganesh/ops/OpsTask.cpp`, `src/gpu/ganesh/geometry/GrRect.h`, `src/core/SkStrokeRec.cpp`)
- **License**: BSD-3-Clause
- **Copyright**: Copyright 2019 Google LLC
- **Adapted In**: `tools/route-map/merge-basemap-vec-draws.mjs`

```text
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.

  * Neither the name of Google Inc. nor the names of its
    contributors may be used to endorse or promote products derived
    from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## 9. harfbuzzjs & HarfBuzz (`MIT License` / `Old MIT License`)

- **Upstream**: https://github.com/harfbuzz/harfbuzzjs , https://github.com/harfbuzz/harfbuzz
- **License**: MIT License (`harfbuzzjs`) / Old MIT License (`HarfBuzz`)
- **Copyright**:
  - `harfbuzzjs`: Copyright (c) 2019-2026 The harfbuzzjs project authors
  - `HarfBuzz`: Copyright © 2010-2022 Google, Inc. and contributors (full notice in `tools/route-map/vendor/harfbuzzjs/HARFBUZZ-COPYING`)
- **Vendored In**: `tools/route-map/vendor/harfbuzzjs/{LICENSE,HARFBUZZ-COPYING,harfbuzz.js,harfbuzz.wasm,index.mjs}`

---

## 10. Chart.js (`MIT License`)

- **Version**: 4.5.1
- **Upstream**: https://github.com/chartjs/Chart.js
- **License**: MIT License
- **Copyright**: Copyright (c) 2014-2024 Chart.js Contributors
- **Vendored In**: `backend/src/main/resources/static/vendor/chartjs-4.5.1/{LICENSE,SHA256SUMS.txt,chart.umd.js}`

---

## 11. Alpine.js CSP (`MIT License`)

- **Version**: 3.15.12
- **Upstream**: https://github.com/alpinejs/alpine
- **License**: MIT License
- **Copyright**: Copyright © 2019-2025 Caleb Porzio and contributors
- **Vendored In**: `backend/src/main/resources/static/vendor/alpinejs-csp-3.15.12/{LICENSE,SHA256SUMS.txt,cdn.min.js}`

---

## 12. htmx (`0BSD / Zero-Clause BSD`)

- **Version**: 2.0.10
- **Upstream**: https://github.com/bigskysoftware/htmx
- **License**: Zero-Clause BSD (0BSD)
- **Vendored In**: `backend/src/main/resources/static/vendor/htmx-2.0.10/{LICENSE,SHA256SUMS.txt,htmx.min.js}`

---

## 13. Pretendard (`SIL Open Font License 1.1`)

- **Upstream**: https://github.com/orioncactus/pretendard
- **License**: SIL Open Font License, Version 1.1
- **Copyright**: Copyright (c) 2021 Kil Hyung-jin (orioncactus)
- **Vendored In**: `tools/route-map/fonts/Pretendard-{Regular,SemiBold,Bold,ExtraBold,Black}.otf` (build-time route-map label outlining only)

---

## 14. NanumGothic (`SIL Open Font License 1.1`)

- **Upstream**: https://github.com/naver/nanumfont
- **License**: SIL Open Font License, Version 1.1 (full text in `apps/mobile/test/assets/fonts/OFL-NanumGothic.txt`)
- **Copyright**: Copyright (c) 2010, NHN Corporation
- **Vendored In**: `apps/mobile/test/assets/fonts/NanumGothic-Regular.ttf` (test-only font asset)

---

## 15. SVG Repo Warning Illustration

- **Source**: https://www.svgrepo.com/svg/501793/warning
- **License URL**: https://www.svgrepo.com/page/licensing/
- **Bundled In**: `apps/mobile/assets/illustrations/empty_recent_search_warning.png` (converted from SVG to PNG and colorized)

---

## Public Open Data Notices (공공누리 제1유형 / KOGL Type 1)

This product uses Korean public open datasets published under the Korea Open Government License Type 1 (공공누리 제1유형: 출처표시, 상업적 이용 가능, 변경 가능).

- **국가철도공단 철도산업정보센터(KRIC) 역사별 승강장 정보(`stPlf`) 및 역사별 화장실 현황(`stationToilet`)**
  - 본 저작물은 국가철도공단 철도산업정보센터(KRIC)에서 작성하여 공공누리 제1유형(출처표시)으로 개방한 '역사별 승강장 정보(stPlf)' 및 '역사별 화장실 현황(stationToilet)' 자료를 이용하였으며, 해당 저작물은 철도산업정보센터(https://data.kric.go.kr)에서 무료로 다운받으실 수 있습니다.
  - Full dataset attribution and source metadata are maintained in `tools/datapack/source-inventory.json`, `apps/mobile/assets/datapacks/source-inventory.json`, and displayed in the in-app **데이터 및 지도 출처** screen.
