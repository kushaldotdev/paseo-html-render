# Third-party notices

## T3 Code

Parts of this plugin are adapted from [T3 Code](https://github.com/pingdotgg/t3code). The paths on the right are in the T3 Code repository.

| File here | Adapted from |
| --- | --- |
| `server/tools.ts` | Tool names, inputs, descriptions and result messages: `apps/server/src/mcp/toolkits/html/tools.ts` and `handlers.ts`, and the layout and theme guidance in `packages/shared/src/htmlRender.ts` |
| `server/markup.ts` | Viewport-height check, local-image pattern and image byte checks: `apps/server/src/htmlRender/HtmlRender.ts` |
| `server/pages.ts` | Reading a page file and embedding local images: `apps/server/src/htmlRender/HtmlRender.ts` |
| `server/page-script.ts` | `bootstrap.js`, `openImage.js`, `selection.js`, `scrollIntoView.js`, `escape.js` and `base.css` in `packages/shared/src/htmlRender/` |
| `server/browser.ts` | Debugging-pipe approach, Chrome flags and console handling: `apps/server/src/htmlRender/headlessChrome.ts` |
| `server/public-proxy.ts` | `apps/server/src/htmlRender/publicProxy.ts` |
| `shared/theme.ts` | Theme variable names, the 3:1 contrast step and chart colours: `packages/shared/src/htmlRender.ts` |
| `client/page.tsx` | Zoom controls and levels of the full-screen view: `apps/web/src/components/chat/HtmlRenderDialog.tsx` |
| `client/messages.ts` | Choosing a starting height from measured widths: `packages/shared/src/htmlRender.ts` |

T3 Code is distributed under this licence:

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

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
