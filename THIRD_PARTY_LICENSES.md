# Third-Party Licenses & Attribution (`Motion3D Video MCP · Stage 2 V2-B`)

All in-process code, neural weights, map geometries, and bundled fonts in Motion3D Video MCP are **100% commercial-safe permissive licenses** (**ZERO GPLv3 RVM**, **ZERO in-process GPLv2+ PyAV `av`**).

---

## 1. AI Models & Weights (In-Process ONNX / CTranslate2)

| Component | Source / Author | License | Usage |
| :--- | :--- | :--- | :--- |
| **BiRefNet (`birefnet-general-lite.onnx`, Swin-Tiny 1024)** | ZhengPeng7 / BiRefNet | **MIT** | Studio semantic portrait matting (`sha256: 56000243...03333`) |
| **MODNet (`modnet_portrait.onnx`, 512)** | ZHKKKe / MODNet | **Apache-2.0** | Fast portrait matting & hair-band refinement (`sha256: 07c308cf...84df9`) |
| **Whisper CTranslate2 weights (`Systran/faster-whisper-*`)** | OpenAI Whisper / Systran CTranslate2 | **MIT** | Multilingual word-level ASR timestamps |

---

## 2. Python In-Process Runtime & Transitive Dependencies (`docker/requirements.txt`)

> Verified zero-PyAV stack: `import asr_align` loads **neither `av` nor `faster_whisper`**.

| Package | Version | License |
| :--- | :--- | :--- |
| `ctranslate2` | 4.9.3 | **MIT** |
| `tokenizers` | 0.23.3 | **Apache-2.0** |
| `huggingface-hub` | 2.8.0 | **Apache-2.0** |
| `onnxruntime` | 1.32.0 | **MIT** |
| `opencv-python-headless` | 5.1.0.95 | **Apache-2.0** |
| `numpy` | 2.5.5 | **BSD-3-Clause** |
| `scipy` | 1.18.1 | **BSD-3-Clause** |
| `pillow` | 13.0.0 | **MIT-CMU (HPND)** |
| `pymatting` | 1.1.16 | **MIT** |
| `numba` / `llvmlite` (PyMatting transitive) | latest | **BSD-2-Clause** |
| `jsonschema` | 4.23.0 | **MIT** |
| `certifi` / `tqdm` / `filelock` / `packaging` / `pyyaml` (HF transitive) | latest | **MPL-2.0 / MIT / Apache-2.0 / Unlicense** |

---

## 3. Node.js Runtime & Transitive Dependencies (`package.json`)

| Package | License | Usage |
| :--- | :--- | :--- |
| `playwright-core` | **Apache-2.0** | Deterministic local headless Chromium CDP driver |
| `three` | **MIT** | Layercut Three.js 3D beveled cards & WebGL2 lighting |
| `d3-geo` | **ISC** | Offline Vox Collage geographic projections |
| `topojson-client` | **ISC** | Offline TopoJSON decoding |
| `world-atlas` / `us-atlas` | **ISC** (Natural Earth Public Domain) | Offline world & US map geometries |
| `d3-array`, `internmap`, `commander` (transitive) | **ISC / MIT** | Geometry/CLI utilities |

---

## 4. Bundled Offline Fonts (`assets/fonts/`, 13 Font Files / 12 Families)

All 13 bundled `.ttf` font files in `assets/fonts/` are licensed under the **SIL Open Font License 1.1 (OFL-1.1)** (free for commercial video rendering & redistribution):
`Anton` (`Anton-Regular.ttf`), `Bebas Neue` (`BebasNeue-Regular.ttf`), `Fredoka` (`Fredoka-Variable.ttf`), `Gloock` (`Gloock-Regular.ttf`), `Instrument Serif` (`InstrumentSerif-Regular.ttf`, `InstrumentSerif-Italic.ttf`), `Inter` (`Inter-Variable.ttf`), `Montserrat` (`Montserrat-Variable.ttf`), `Noto Sans SC` (`NotoSansSC-Variable.ttf`), `Oswald` (`Oswald-Variable.ttf`), `Playfair Display` (`PlayfairDisplay-Italic-Variable.ttf`), `Plus Jakarta Sans` (`PlusJakartaSans-Variable.ttf`), `ZCOOL KuaiLe` (`ZCOOLKuaiLe-Regular.ttf`).

---

## 5. External Subprocess Tools & Optional Docker Container OS Layer

- **`ffmpeg` / `ffprobe` (GPLv2+ / LGPLv2.1+)**: Invoked strictly as an **isolated external OS process** (`subprocess.run` / `child_process.spawn`) for audio PCM extraction, loudnorm mastering, and H.264/AAC muxing. Motion3D does **not** link `libav*` libraries in-process.
- **Docker Container Redistribution (`python:3.12-slim-bookworm` / Debian 12 Bookworm)**: The optional B2B Docker image installs stock Debian Bookworm packages (`chromium` [BSD-3/LGPL], `ffmpeg` [GPLv2+], `fonts-dejavu-core` [Bitstream Vera/Arev], GNU/Debian base utilities). Under GPL/LGPL obligations for container binary redistribution, matching Debian source packages for any shipped Debian binary package are available directly via `apt-get source <package>` from `https://deb.debian.org/debian` (Debian 12 Bookworm) or upon written request to `support@motion3d.dev` for 3 years from distribution.
