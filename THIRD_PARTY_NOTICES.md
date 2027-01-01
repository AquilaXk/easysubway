# Third-Party Software Notices and Licenses

This monorepo incorporates or adapts components, architectural patterns, and algorithms from the following open-source software under permissive licenses.

---

## 1. Guava (Google Core Libraries for Java) (`Apache-2.0`)

- **Project**: [google/guava](https://github.com/google/guava)
- **Copyright**: Copyright (C) 2011 The Guava Authors
- **License**: Apache License, Version 2.0
- **Notice**:
  - In-memory bounded cache structure (`CacheBuilder`) and concurrent map view with strict capacity bounds.
  - Applied in `com.easysubway.realtime.application.RealtimeGatewayService` and `com.easysubway.usage.adapter.in.web.UserActivityTrackingFilter`.

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

---

## 2. Tabler Icons (`tabler/tabler-icons`) (`MIT License`)

- **Upstream**: https://github.com/tabler/tabler-icons (`v3.53.0`)
- **License**: MIT License
- **Attribution**: Copyright (c) 2020-2026 Paweł Kuna
- **Vendored / Ported Assets & Files**:
  - Backend: `backend/src/main/resources/static/vendor/tabler-icons-3.53.0/{LICENSE,SHA256SUMS.txt,icons/*.svg}`, `backend/src/main/resources/static/icons/{admin-symbols.svg,tabler-symbols.svg}`, `backend/src/main/resources/static/css/{admin-data.css,operator-v3.css}` (vendored SVG icon masks only)
  - Mobile: `apps/mobile/assets/icons/tabler/{LICENSE,*.svg}`, `apps/mobile/assets/icons/{notice_bell_empty,notice_chevron_down,notice_chevron_right,notice_chevron_up,notice_empty,notice_settings,notice_warning,station_arrow_up,station_caret_down,station_chevron_left,station_chevron_right,station_close,station_star,station_star_filled}.svg`, `apps/mobile/lib/core/ui/app_svg_icon.dart`

```text
MIT License

Copyright (c) 2020-2026 Paweł Kuna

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

## 3. flatbush (`ISC License`)

- **Version**: 4.4.0
- **Upstream**: https://github.com/mourner/flatbush
- **License**: ISC License
- **Copyright**: Copyright (c) 2022, Vladimir Agafonkin
- **Ported In**: `apps/mobile/lib/features/network_map/domain/flatbush_spatial_index.dart`

```text
ISC License

Copyright (c) 2022, Vladimir Agafonkin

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

## 4. Flutter `vector_graphics`, `vector_graphics_codec` & `vector_graphics_compiler` (`BSD-3-Clause`)

- **Versions**: `vector_graphics` 1.2.3 and `vector_graphics_codec` 1.1.13 (direct dependencies), `vector_graphics_compiler` 1.3.4 (direct dev dependency) in `apps/mobile/pubspec.yaml`, locked in `apps/mobile/pubspec.lock`
- **Upstream**: https://github.com/flutter/packages (`packages/vector_graphics`, `packages/vector_graphics_codec`, `packages/vector_graphics_compiler`)
- **License**: BSD-3-Clause
- **Copyright**: `vector_graphics` package `LICENSE`: Copyright 2013 The Flutter Authors; `vector_graphics_codec` package `LICENSE`: Copyright 2013 The Flutter Authors. All rights reserved.; `vector_graphics_compiler` package `LICENSE`: Copyright 2013 The Flutter Authors
- **Adapted In**: `tools/route-map/vec-codec.mjs` (`.vec` binary wire format codec), `tools/route-map/outline-basemap-text.mjs` (SVG text parsing and text-anchor chunking rules), `tools/route-map/merge-basemap-vec-draws.mjs` (runtime text draw/update barrier semantics)

```text
Copyright 2013 The Flutter Authors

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

## 5. Skia Ganesh Op-Batching (`google/skia`) (`BSD-3-Clause`)

- **Upstream**: https://github.com/google/skia (`a625b534`: `src/gpu/ganesh/ops/OpsTask.cpp`, `src/gpu/ganesh/geometry/GrRect.h`, `src/core/SkStrokeRec.cpp`)
- **License**: BSD-3-Clause
- **Copyright**: `LICENSE` at `a625b534`: Copyright (c) 2011 Google Inc. All rights reserved.; source headers: Copyright 2019 Google LLC (`OpsTask.cpp`), Copyright 2010 Google Inc. (`GrRect.h`), Copyright 2012 Google Inc. (`SkStrokeRec.cpp`)
- **Adapted In**: `tools/route-map/merge-basemap-vec-draws.mjs`

```text
Copyright (c) 2011 Google Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.

  * Neither the name of the copyright holder nor the names of its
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

## 6. harfbuzzjs & HarfBuzz (`MIT License` / `Old MIT License`)

- **Versions**: `harfbuzzjs` 1.6.2, HarfBuzz 14.5.0 WASM build
- **Upstream**: https://github.com/harfbuzz/harfbuzzjs , https://github.com/harfbuzz/harfbuzz
- **License**: MIT License (`harfbuzzjs`) / Old MIT License (`HarfBuzz`)
- **Copyright**:
  - `harfbuzzjs`: Copyright (c) 2019-2026 The harfbuzzjs project authors
  - `HarfBuzz`: full copyright holder list in `tools/route-map/vendor/harfbuzzjs/HARFBUZZ-COPYING`
- **Vendored In**: `tools/route-map/vendor/harfbuzzjs/{LICENSE,HARFBUZZ-COPYING,harfbuzz.js,harfbuzz.wasm,index.mjs}`

`tools/route-map/vendor/harfbuzzjs/LICENSE`:

```text
Copyright (c) 2019-2026 The harfbuzzjs project authors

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

`tools/route-map/vendor/harfbuzzjs/HARFBUZZ-COPYING`:

```text
HarfBuzz is licensed under the so-called "Old MIT" license.  Details follow.
For parts of HarfBuzz that are licensed under different licenses see individual
files names COPYING in subdirectories where applicable.

Copyright © 2010-2022  Google, Inc.
Copyright © 2015-2020  Ebrahim Byagowi
Copyright © 2019,2020  Facebook, Inc.
Copyright © 2012,2015  Mozilla Foundation
Copyright © 2011  Codethink Limited
Copyright © 2008,2010  Nokia Corporation and/or its subsidiary(-ies)
Copyright © 2009  Keith Stribley
Copyright © 2011  Martin Hosken and SIL International
Copyright © 2007  Chris Wilson
Copyright © 2005,2006,2020,2021,2022,2023  Behdad Esfahbod
Copyright © 2004,2007,2008,2009,2010,2013,2021,2022,2023  Red Hat, Inc.
Copyright © 1998-2005  David Turner and Werner Lemberg
Copyright © 2016  Igalia S.L.
Copyright © 2022  Matthias Clasen
Copyright © 2018,2021  Khaled Hosny
Copyright © 2018,2019,2020  Adobe, Inc
Copyright © 2013-2015  Alexei Podtelezhnikov

For full copyright notices consult the individual files in the package.


Permission is hereby granted, without written agreement and without
license or royalty fees, to use, copy, modify, and distribute this
software and its documentation for any purpose, provided that the
above copyright notice and the following two paragraphs appear in
all copies of this software.

IN NO EVENT SHALL THE COPYRIGHT HOLDER BE LIABLE TO ANY PARTY FOR
DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES
ARISING OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN
IF THE COPYRIGHT HOLDER HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH
DAMAGE.

THE COPYRIGHT HOLDER SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING,
BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS FOR A PARTICULAR PURPOSE.  THE SOFTWARE PROVIDED HEREUNDER IS
ON AN "AS IS" BASIS, AND THE COPYRIGHT HOLDER HAS NO OBLIGATION TO
PROVIDE MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.
```

---

## 7. Chart.js (`MIT License`)

- **Version**: 4.5.1
- **Upstream**: https://github.com/chartjs/Chart.js
- **License**: MIT License
- **Copyright**: Copyright (c) 2014-2024 Chart.js Contributors
- **Vendored In**: `backend/src/main/resources/static/vendor/chartjs-4.5.1/{LICENSE,SHA256SUMS.txt,chart.umd.js}`

```text
The MIT License (MIT)

Copyright (c) 2014-2024 Chart.js Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

---

## 8. Alpine.js CSP (`MIT License`)

- **Version**: 3.15.12
- **Upstream**: https://github.com/alpinejs/alpine
- **License**: MIT License
- **Copyright**: Copyright © 2019-2025 Caleb Porzio and contributors
- **Vendored In**: `backend/src/main/resources/static/vendor/alpinejs-csp-3.15.12/{LICENSE,SHA256SUMS.txt,cdn.min.js}`

```text
# MIT License

Copyright © 2019-2025 Caleb Porzio and contributors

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

## 9. htmx (`0BSD / Zero-Clause BSD`)

- **Version**: 2.0.10
- **Upstream**: https://github.com/bigskysoftware/htmx
- **License**: Zero-Clause BSD (0BSD)
- **Vendored In**: `backend/src/main/resources/static/vendor/htmx-2.0.10/{LICENSE,SHA256SUMS.txt,htmx.min.js}`

```text
Zero-Clause BSD
=============

Permission to use, copy, modify, and/or distribute this software for
any purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED “AS IS” AND THE AUTHOR DISCLAIMS ALL
WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES
OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE
FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY
DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN
AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT
OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

---

## 10. Pretendard (`SIL Open Font License 1.1`)

- **Upstream**: https://github.com/orioncactus/pretendard
- **License**: SIL Open Font License, Version 1.1
- **Copyright**: Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard), with Reserved Font Name 'Pretendard'; bundled license also carries upstream Source, Inter, and M+ 1 notices
- **Vendored In**: `tools/route-map/fonts/Pretendard-{Regular,SemiBold,Bold,ExtraBold,Black}.otf` (build-time route-map label outlining only), `tools/route-map/fonts/OFL.txt`

```text
Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard),
with Reserved Font Name 'Pretendard'.

Copyright 2014-2021 Adobe (http://www.adobe.com/),
with Reserved Font Name 'Source'.
Source is a trademark of Adobe in the United States and/or other countries.

Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter),
with Reserved Font Name 'Inter'.

Copyright 2021 The M+ FONTS Project Authors (https://github.com/coz-m/MPLUS_FONTS),
with Reserved Font Name 'M PLUS 1'.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

---

## 11. NanumGothic (`SIL Open Font License 1.1`)

- **Upstream**: https://github.com/naver/nanumfont
- **License**: SIL Open Font License, Version 1.1
- **Copyright**: Copyright (c) 2010, NHN Corporation (http://www.nhncorp.com), with Reserved Font Names listed in `apps/mobile/test/assets/fonts/OFL-NanumGothic.txt`
- **Vendored In**: `apps/mobile/test/assets/fonts/NanumGothic-Regular.ttf` (test-only font asset), `apps/mobile/test/assets/fonts/OFL-NanumGothic.txt`

```text
Copyright (c) 2010, NHN Corporation (http://www.nhncorp.com),
with Reserved Font Name Nanum, Naver Nanum, NanumGothic, Naver
NanumGothic, NanumMyeongjo, Naver NanumMyeongjo, NanumBrush, Naver
NanumBrush, NanumPen, Naver NanumPen.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

---

## 12. Instructure UI Line Interface Icons — Warning (`MIT License`)

- **Source**: https://www.svgrepo.com/svg/501793/warning
- **Collection**: Instructure UI Line Interface Icons (SVG Repo)
- **Author / Upstream**: Instructure, Inc. — https://github.com/instructure/instructure-ui (`@instructure/ui-icons`)
- **License**: MIT License
- **License URL**: https://www.svgrepo.com/page/licensing/#MIT , https://github.com/instructure/instructure-ui/blob/master/LICENSE.md
- **Copyright**: Copyright (c) 2015 Instructure, Inc.
- **Bundled In**: `apps/mobile/assets/illustrations/empty_recent_search_warning.png` (converted from SVG to PNG and colorized)
- **Attribution Registration**: `apps/mobile/lib/main.dart` (`registerBundledAssetLicenses`, package `empty-recent-search-warning-illustration`), asserted in `apps/mobile/test/app_dependencies_test.dart`

```text
MIT License

Copyright (c) 2015 Instructure, Inc.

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

## 13. Bootstrap Icons (`twbs/icons`) (`MIT License`)

- **Upstream**: https://github.com/twbs/icons (`icons/airplane-fill.svg`)
- **License**: MIT License
- **Copyright**: Copyright (c) 2019-2024 The Bootstrap Authors
- **Embedded In**:
  - Route-map canonical SVGs (compiled into distributed `.vec` basemaps under `apps/mobile/assets/datapacks/metro_map_pack/basemap/`): `tools/route-map/route-map-defs/svg-sources/easy-subway-sma-v4.svg`, `tools/route-map/route-map-defs/svg-sources/easy-subway-busan-v3.svg`
  - Test fixture metadata: `tools/route-map/fixtures/geometry-fixture.svg`
- **Attribution Registration**: `apps/mobile/lib/main.dart` (`registerBundledAssetLicenses`, package `bootstrap-icons`), asserted in `apps/mobile/test/app_dependencies_test.dart`

```text
The MIT License (MIT)

Copyright (c) 2019-2024 The Bootstrap Authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

---

## 14. Material Design Icons (`google/material-design-icons`) (`Apache-2.0`)

- **Upstream**: https://github.com/google/material-design-icons (`src/maps/directions_subway/materialicons/24px.svg`)
- **License**: Apache License, Version 2.0 (full license text in Section 1 above; upstream `LICENSE`: https://github.com/google/material-design-icons/blob/master/LICENSE)
- **Bundled In**: `apps/mobile/assets/icons/journey_subway_front.svg` (recolored with `currentColor` and removed empty background path)
- **Attribution Registration**: `apps/mobile/lib/main.dart` (`registerBundledAssetLicenses`, package `material-design-icons`, including the full Apache License 2.0 text), asserted in `apps/mobile/test/app_dependencies_test.dart`

---

## 15. Flutter SDK `flutter_tools` iOS Simulator Patch (`flutter/flutter`) (`BSD-3-Clause`)

- **Upstream**: https://github.com/flutter/flutter (`packages/flutter_tools/lib/src/ios/simulators.dart`)
- **License**: BSD-3-Clause
- **Copyright**: Copyright 2014 The Flutter Authors. All rights reserved.
- **Adapted In**: `tools/ci/flutter-patches/3.44.0-ios-simulator-log-stream-ready.patch` (CI-only Flutter 3.44.0 toolchain patch; not bundled into app runtime)

```text
Copyright 2014 The Flutter Authors. All rights reserved.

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

## 16. KakaoMaps SDK for Android (`com.kakao.maps.open:android`) (`Proprietary`)

- **Version**: `2.15.2` (`kakaomaps-java-api`)
- **Vendor**: Kakao Corp.
- **Upstream Maven**: https://devrepo.kakao.com/nexus/repository/kakaomap-releases/com/kakao/maps/open/android/2.15.2/android-2.15.2.pom
- **License**: KakaoMaps SDK proprietary terms; Copyright © Kakao Corp. All rights reserved.
- **Upstream OSS Notice**: https://apis.map.kakao.com/android_v2/license/ (full license texts for bundled third-party software)
- **Vendored In**:
  - `apps/mobile/android/local-maven/com/kakao/maps/open/android/2.15.2/android-2.15.2.pom`
  - `apps/mobile/android/local-maven/com/kakao/maps/open/android/2.15.2/android-2.15.2.aar` (15,802,640 bytes, SHA-256 `a399e828f9c4c3c9aff06d5893c006d8b47776d113ffba3cc692d15cf49da34a`)
- **Provenance**: `apps/mobile/android/local-maven-manifest.json` (digest-verified local Maven mirror for cold-cache CI builds; files redistributed unmodified)
- **Bundled Third-Party Software** (as published by the vendor):
  - Android platform frameworks base/support and NDK (Apache-2.0), Anti-Grain Geometry (AGG Public License), Asio and dlg (Boost Software License 1.0), clip2tri (MIT), Blowfish C++ implementation (Microsoft Public License), Brotli and JsonCpp (MIT), curl (curl License), FreeType (FreeType Project License), glslang, MoltenVK, Shaderc, SPIRV-Tools, SPIRV-Cross, Vulkan headers and Vulkan Memory Allocator (Apache-2.0), libjpeg (Independent JPEG Group License), libjpeg-turbo and WebP codec (BSD-3-Clause), libpng (libpng License), nghttp2 (MIT), Noto CJK (SIL OFL 1.1), OpenSSL (OpenSSL License), psimpl (MPL-1.1), Qt glExtension example (BSD-3-Clause), twemoji-colr (Apache-2.0 / CC BY 4.0), Vulkan C++ examples (MIT), zlib (zlib License)
  - Embedded AAR runtime assets `assets/svc/fonts/Noto Sans KR Medium.otf` (Noto CJK, SIL OFL 1.1) and `assets/svc/fonts/TwemojiMozilla.ttf` (twemoji-colr, Apache-2.0 / CC BY 4.0)

---

## 17. eGovFrame 5.0.0 Local Maven Mirror (`org.egovframe.boot` / `org.egovframe.rte`) (`Apache-2.0`)

- **Version**: `5.0.0`
- **Project**: The eGovernment Standard Framework (eGovFrame) — https://www.egovframe.go.kr
- **Upstream Maven**: https://maven.egovframe.go.kr/maven
- **License**: Apache License, Version 2.0 (declared in each artifact POM; full license text in Section 1 above)
- **Vendored In**: `backend/gradle/local-maven` (digest-verified local Maven mirror for offline/CI backend builds; files redistributed unmodified), `backend/quality/egovframe-local-maven-mirror.json`
- **Artifacts**:
  - `org.egovframe.boot:egovframe-boot-starter-parent:5.0.0`
  - `org.egovframe.rte:egovframe-rte-ptl-mvc:5.0.0`
  - `org.egovframe.rte:egovframe-rte-bat-core:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-property:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-idgnr:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-excel:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-cmmn:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-filehandling:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-logging:5.0.0`
  - `org.egovframe.rte:egovframe-rte-fdl-string:5.0.0`
  - `org.egovframe.rte:egovframe-rte-psl-dataaccess:5.0.0`
- **Used By**: Spring Boot backend build and runtime (`backend/build.gradle`, `backend/gradle.lockfile`)

---

## Public Open Data Notices (공공누리 제1유형 / KOGL Type 1)

This product uses Korean public open datasets published under the Korea Open Government License Type 1 (공공누리 제1유형: 출처표시, 상업적 이용 가능, 변경 가능).

- **국가철도공단 철도산업정보센터(KRIC) 역사별 승강장 정보(`stPlf`) 및 역사별 화장실 현황(`stationToilet`)**
  - 본 저작물은 국가철도공단 철도산업정보센터(KRIC)에서 작성하여 공공누리 제1유형(출처표시)으로 개방한 '역사별 승강장 정보(stPlf)' 및 '역사별 화장실 현황(stationToilet)' 자료를 이용하였으며, 해당 저작물은 철도산업정보센터(https://data.kric.go.kr)에서 무료로 다운받으실 수 있습니다.
  - Full dataset attribution and source metadata are maintained in `tools/datapack/source-inventory.json`, `apps/mobile/assets/datapacks/source-inventory.json`, and displayed in the in-app **데이터 및 지도 출처** screen.
- **부산교통공사 부산도시철도 장애인 편의시설 정보** — 부산교통공사, 공공누리 제1유형(출처표시); 제3자 권리 포함 저작권 표시
- **부산교통공사 도시철도 역간 거리·소요시간** — 부산교통공사, 공공누리 제1유형(출처표시); 제3자 권리 포함 저작권 표시
- **부산교통공사 부산 도시철도 열차시각표 조회 서비스** — 부산교통공사, 공공누리 제1유형(출처표시); 제3자 권리 포함 저작권 표시
- **국가철도공단 역사별 승강기·교통약자 편의시설 정보** — 공공누리 제1유형: 출처표시
- **출입구-승강장 이동경로(표준)** — 공공누리 제1유형: 출처표시
- **도시철도 전체노선정보** — 공공누리 제1유형: 출처표시
- **국가철도공단 도시철도 열차운행시각표** — 공공누리 제1유형: 출처표시 (상업적 이용 및 변경 가능)
- **환승 이동경로** — 공공누리 제1유형: 출처표시
- **서울시 지하철 실시간 도착정보 역정보** — 공공누리 제1유형: 출처표시 (상업적 이용 및 변경 가능)
- **서울시 지하철 실시간 열차 위치정보** — 공공누리 제1유형: 출처표시 (상업적 이용 및 변경 가능)
- **서울교통공사 노선별 지하철역 정보** — 공공누리 제1유형: 출처표시 (상업적 이용 및 변경 가능)
- **수도권 도시철도 노선별 역간거리** — 국가철도공단, 국토교통부(MOLIT 도시철도 전체노선), 공공누리 제1유형(출처표시)
- **도시철도 열차운행시각표 — 역별 수집 노선(GTX-A·에버라인·의정부·김포골드·부산김해)** — 공공누리 제1유형: 출처표시 (상업적 이용 및 변경 가능)
