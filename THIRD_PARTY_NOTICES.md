# Third-Party Notices

ClayMotion vendors, adapts, and builds on the following open-source projects:

| Project | Files | License |
| --- | --- | --- |
| [fournarin/claymation](https://github.com/fournarin/claymation) (v1.7.0) by Narinthon Yangngam | `src/clay/clayalive.js`, `src/clay/claydoodle.js`, `src/clay/claykit.js`, `src/clay/claypost.js`, `src/clay/claystage.js`, `src/clay/claystickers.js`, `src/clay/claytext.js`, `src/clay/claywasm.js`, `src/clay/mend.js`, `src/clay/mount-stage.js`, `src/clay/sketches.js`, `src/clay/sound.js`, `src/clay/scenes/balloon-hill.js`, `src/clay/scenes/clay-letters.js`, `src/clay/scenes/doodle.js`, `src/clay/scenes/lily-pond.js`, and interactive sandbox patterns adapted into `src/play-sandbox.js` | MIT |
| [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) 5.2.2 by Vanilagy | `src/clay/vendor/mp4-muxer.js` | MIT |
| [three.js](https://threejs.org/) (`0.162.0`) by the three.js authors | npm dependency `three` | MIT |
| [gifenc](https://github.com/mattdesl/gifenc) by Matt DesLauriers | npm dependency `gifenc` | MIT |
| [Inter](https://github.com/rsms/inter) by The Inter Project Authors | npm dependency `@fontsource/inter` | SIL Open Font License 1.1 |

## Modifications to Vendored Files

- `src/clay/mount-stage.js`: updated relative import to `./claystage.js`, enabled `preserveDrawingBuffer: true` for PNG capture, and added `/* @vite-ignore */` for clean Vite bundling.
- `src/clay/sound.js`: kept upstream `thup`, `plop`, `squeak`, `soundOn`, and `setSound`, and added offline synthesized cues (`boing`, `pop`, `playFrameSound`, `renderOfflineSoundtrack`) for Studio Mode frame sounds and MP4 AAC muxing.
- `src/play-sandbox.js`: adapts `fournarin/claymation`'s interactive draw tabletop (`site/draw/`) into a self-contained offline component with inline SVG sticker icons and a Play → Studio transfer bridge.

## Additional Credits

Per upstream `fournarin/claymation` notices, the edge smoothing pass in `src/clay/claypost.js` follows the short form of FXAA published by Timothy Lottes at NVIDIA; the code was written for the `claymation` kit.

## Upstream License Texts

### claymation — MIT License

Copyright (c) 2026 Narinthon Yangngam

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### mp4-muxer — MIT License

Copyright (c) 2023 Vanilagy

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### three.js — MIT License

Copyright © 2010–2024 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### gifenc — MIT License

Copyright (c) Matt DesLauriers

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### Inter — SIL Open Font License 1.1

Distributed via `@fontsource/inter` under the SIL Open Font License 1.1 (https://openfontlicense.org).
