<img src="assets/icon.png" alt="" width="96">

# HTML pages for Paseo

If you like how [T3 Code](https://github.com/pingdotgg/t3code) shows HTML pages in the chat, this plugin brings that core experience to [Paseo](https://paseo.sh). When a visual explains an answer better than text, the agent builds a live page (a chart, diagram, mockup or comparison) and shows it in the conversation.

What you get, as in T3 Code:

- The agent previews its page, sees a screenshot and any errors, and can fix them first.
- Live, interactive pages inline in the chat, fitted to their content and following your app theme.
- Full screen with pinch and button zoom, and previous and next for a page's images.
- Select text to quote it in your message, or to ask about it in a side chat.

Some things differ and a few are missing, mostly because of what Paseo allows plugins to do. See [Compared with T3 Code](#compared-with-t3-code). Inspired by T3 Code, with parts adapted from its MIT-licensed source. Not affiliated with or endorsed by T3 Code.

![A chart page shown in a chat in a wide window](assets/screenshot-wide.png)

<img src="assets/screenshot-phone.png" alt="The same page in a narrow window, the width of a phone" width="320">

## Install

```bash
paseo plugin install github:kushaldotdev/paseo-html-render
```

- Paseo 0.23.0 or later on the host, and Paseo app 0.20.0 or later.
- Chrome or Chromium on the host for previews. The plugin does not install it.
- Plugins must be enabled on the host (Settings, then Plugins). Paseo plugins are trusted code that runs without a sandbox.

Installing makes open agents reopen before their next prompt, so that they get the new tools. A running turn is not interrupted.

## How it works

1. **Preview.** The agent writes a page and calls `html_preview`. It gets back a screenshot, the content height and the console output, and is told of any text that is hard to read: under 3:1 contrast, or 2:1 for text of 18 px and up, such as a background or button colour used for small text. `html_render` checks for that too. Unless the agent asks for one width, the preview also loads the page at phone widths (360 px and 320 px) at the same time, and returns a second screenshot, up to 1560 px tall, with notes on what is wrong there: content cut off or needing sideways scrolling (code blocks aside), a table column squeezed to a few letters a line, a sentence that a flex or grid box splits into columns, errors only a phone gets, or a page taller than the 2000 px the Android chat shows. The same preview widens the page to 1200 px and says when a wrapper around all of it stops at 700 to 1100 px, as a page written for one chat width does. If the host's network changes while the page loads, as when a container starts, the page is loaded again, up to twice. The page is not shown in the chat yet, but the tool rows are, and with Claude and Codex the screenshot is too, while the agent works. With Paseo's Chat display set to **Collapse turns** (the default), they fold into one line when the agent finishes with a text reply; open that line to see them again. A plugin cannot hide them.
2. **Fix.** The agent corrects what looks wrong or logs errors. The preview also points out a page that draws its own background or side padding around everything, so that it can sit on the chat like the reply text instead.
3. **Render.** The agent calls `html_render`, and the page appears in the chat. When the turn ends, it moves below the reply so that Paseo does not fold it away.

A shown page is as wide as the chat, including a wider **Content width** set in Paseo's appearance settings, follows your theme, fits its height to its content and can be opened full screen with the **Full screen** button under it, on the right. The chat shows behind it: a page needs no background of its own, and one that sets a background on `html` or `body` keeps it.

In full screen, zooming in magnifies the page, as with a photo: its layout stays as it is and you pan in both directions. Pinch with a touchpad or two fingers (up to 400%), or use the buttons (up to 200%); pressing the percentage goes back to 100%. Below 100% the page gets wider and holds more. On a phone, a **Desktop view** button lays the page out 1280 px wide, as on a laptop, and shrinks it to fit; there 100% is the fitted width, and zooming goes to 400%. The image viewer zooms by pinching too. A pinch over a page in the chat does not zoom the page. A part of a page that handles the wheel or touches itself, such as a map, keeps them.

- Selecting text offers **Quote in message** and **Ask in side chat**.
- A link asks before it opens, and so does `window.open` with a web address. A prompt stays as it is until you answer it. Once a page has asked, whether about a link or an image, only a new press in it brings a question up again, and two quick **Cancel**s quiet it for a few seconds. The preview opens nothing.
- A form's submit handlers run for button presses, Enter and `requestSubmit()`, with the browser's validation. A `method="dialog"` form closes its dialog. Nothing is sent.
- Pressing an image opens it on its own. With several images on the page, buttons (and the arrow keys on web) go to the previous and next one. Images inside links and buttons are left out, and at most 100 are stepped through. If the plugin cannot tell that you pressed it, it asks first. If it cannot open the image, such as one at a `blob:` address, it says so.
- In the phone apps, a page taller than 2000 px scrolls inside its frame. On Android, the page then fades out above that button, which reads **Full screen to see the rest**.

The tools reach agents through a small MCP server that the plugin runs on the host. Providers without MCP, such as Pi, get them as plain Paseo tools, with the screenshots saved as PNG files for the agent to open.

A page can use:

- CSS variables from your theme, such as `--background`, `--foreground`, `--card`, `--primary` (a fill), `--link` (the accent as text), `--chart-1` to `--chart-6` and `--font-mono`.
- Inline styles and scripts.
- HTTPS files from the sites its code names, up to 32 sites.
- HTTPS images that redirect to another site, if the page names at least one site. The preview follows them, and `html_render` adds the sites they came from to the page's own, within the same 32.
- Local images by absolute path (PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, ICO). They are copied into the page.

A page cannot use:

- Storage that lasts. `localStorage` and `sessionStorage` are cleared when the page reloads.
- Sending a form, popups, iframes to other sites or navigation to another page. `form.submit()` does nothing.
- Plain `http` files, or other local files by path.
- `vh`, `vb` or `vmax` lengths. The frame grows to fit the page, so they would grow without end.

A page can be at most 10 MiB, including its images, and can name at most 300 different local images.

Known limits:

- If a shown page grows twice by the same amount within about 300 ms, its frame can stay too short and clip it.
- A page that resizes itself in its own `resize` handler behaves unpredictably.
- A redirected image can still be blank in the chat: one added after the page loaded, one that took over 3 seconds while the page was measured, one that a phone picks in another size from `srcset`, or one that redirects to a different site each time.
- While a page is magnified, anything it places with `position: fixed` moves with the page instead of staying in the view, and a tooltip it places from pointer coordinates can appear in the wrong spot. A drawing on a canvas gets blurry as it is enlarged.
- Chrome can run a shown page before it has a layout, so every width reads 0. Such a page gets one `resize` once it has loaded and has a width. A script that sizes a drawing from a width only once, with no `resize` listener or `ResizeObserver`, can still come up empty.
- Viewport units set from a script are not rejected.
- A page that sets its own `color-scheme` on `html` gets your theme's instead: the plugin needs the root's for the chat to show behind the page. One that set it there, such as `color-scheme: light` with its own white background, can get dark form controls in a dark theme, and `light-dark()` or system colours on `html` itself resolve as light.
- The check for text that is hard to read is not an accessibility audit: it flags only contrast under 3:1 (2:1 from 18 px), and leaves out SVG text, text over images, gradients or other elements, and text that is animating.
- Local image paths without quotes, as in `<img src=/path.png>`, are not copied into the page. Unquoted `url(...)` in CSS is.

## Side chat

**Ask in side chat** asks about selected text without adding to the chat you are in. A box shows the quote and takes your question. Nothing is created until you press Send (or Enter).

Sending starts a new agent and opens it. It gets the quote, your question and a text copy of the conversation so far: your messages, the agent's replies and a short note of its tool calls. Paseo caps the copy at about 100,000 characters and leaves out the oldest part of a longer chat.

- That copy goes to the provider as part of a new chat, and uses your tokens or plan like any other.
- The new agent has the same provider, model, thinking option, permission mode, folder and workspace. It works in the same files, and can change them if its mode allows. A system prompt, extra MCP servers or a tool policy that was set when the original agent was created are not carried over.
- It is not a child of the original, which keeps running untouched. It is an ordinary agent that stays until you archive it.
- If the connection drops while it is being created, look in the agent list before sending again, or you may get two.

## Settings

Under **Settings**, then the **HTML pages** screen of the plugin:

| Setting | Default | What it does |
| --- | --- | --- |
| Show HTML pages | Automatic | **Automatic**: agents get the tools and a short instruction to use a page when it explains better than text. **Only when I ask**: the tools, without the instruction. **Off**: no tools for new sessions, and calls from open agents are refused at once. |
| Include agents started by other agents | Off | Child agents do not get the tools unless this is on. |
| Load files from other sites | On | Off stops pages loading from other sites, including pages already shown. Pages open in the same window update; reload any other open window. See [Privacy and security](#privacy-and-security). |
| Browser path | Empty | The browser used for previews. Empty means: `CHROME_PATH`, then Chrome, Chromium, Brave or Edge on the host, then a Playwright Chromium. |

Changes to who gets the tools apply when an agent's session next opens. If previews fail because the host cannot run Chrome's sandbox, setting `PASEO_HTML_RENDER_NO_SANDBOX=1` for the Paseo daemon starts Chrome without it, which removes that protection.

## Why this instead of Generative UI

[Generative UI](https://github.com/anh-chu/paseo-plugin-genui) (checked at version 0.4.1) is a good choice if you want ready-made components: tables, charts, plans, forms, maps, test reports and diffs, with buttons and forms that send your answer back to the agent. This plugin has none of those. It is for free-form HTML that the agent writes itself.

| | Generative UI 0.4.1 | This plugin |
| --- | --- | --- |
| What the agent writes | `ui` blocks (components) or `app` blocks (HTML) | HTML |
| Ready-made components and reply buttons | Yes | No |
| HTML on phones | `app` blocks do not run in the mobile app, which asks you to open them on desktop | Built to run there; not yet tried on a phone |
| Network access for HTML | None, so an `app` block cannot load or send anything that way | HTTPS sites the page names; can be turned off |
| Added to each agent's prompt by default | The component reference, about 18,200 characters (estimate: 4,600 tokens), plus a tool description of about 600 | 763 characters (estimate: 190 tokens), plus two tool definitions of about 3,600 (estimate: 900 tokens) |
| Instructions about plain Markdown | Use a `ui` block instead of a Markdown table, and Steps instead of a numbered list when explaining how something works | Do not use a page for short answers or simple tables |
| Agent sees a picture before showing | No; its optional check returns text errors | Yes, with `html_preview`, when Chrome is available |

Token counts are estimates at four characters per token. Some providers load tool definitions only when the agent first needs them.

## Compared with T3 Code

T3 Code's `html_preview` and `html_render` inspired this plugin, and parts of its code are adapted here (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). The table comes from reading both sources.

| T3 Code feature | Here |
| --- | --- |
| Preview with screenshot, content height and console | Supported |
| Interactive page inline, fitted to its content | Supported |
| Theme variables that follow the app theme | Supported |
| Quote (cite) selected text | Different: a plain quote, with no link back to the page |
| Full screen | Supported, with zoom that magnifies, by buttons or pinch |
| Local images and file paths | Different: T3 allows them only in full-access threads. Here any agent can name them, and Paseo's permission rules apply. |
| Remote files | Different: T3 loads remote URLs as they are. Here HTTPS sites the page names, plus wherever their images redirect to, and you can block them. |
| Plain `http` files | Not supported |
| Forms | Different: submit handlers run, but nothing is sent |
| Popups and downloads | Different: `window.open` with a web address asks first. Other popups and downloads are not supported; T3's web chat has no downloads either. |
| Iframes inside a page | Different: iframes to other sites are blocked, while `srcdoc` iframes run on web |
| Open images | Supported, with previous and next |
| App keyboard shortcuts while the page has focus | Not supported. Only Escape is passed on, to close full screen. |
| Ask in side chat | Different: a new agent with a text copy of the conversation, not a fork of the provider's session, opened in its own tab. You type the question before it is created; T3 forks first and leaves the quote as a draft. |
| Find in chat includes page text | Not supported |
| Installs Chrome for previews | Not supported: install it yourself |

T3 Code also opens links without asking and lets a page load from any site. Here a link always asks first, and a page loads from the HTTPS sites it names and those its images redirect to.

Paseo's experimental GPUI desktop app cannot show HTML frames. It shows a line saying they are not available in place of the page ([getpaseo/paseo#15438](https://github.com/getpaseo/paseo/issues/15438), open when checked).

## Privacy and security

- **Storage.** Each shown page, with its embedded images, is saved on the host in the plugin's data directory (`plugin-data/paseo-html-render` in the Paseo home directory). The plugin never deletes these pages, and Paseo keeps the directory when a plugin is removed. Delete it yourself if you need to. For providers without MCP, the last five preview screenshots of each agent are kept there too.
- **What a page can send.** A page can load files from the HTTPS sites its code names, and can send them anything it shows, both during preview (from the host) and when shown (from your device). Turn off **Load files from other sites** to stop that loading.
- **Images reach further.** So that redirects work, once a page names any site, the preview (and the measuring done by `html_render`) loads images from any public HTTPS site, including ones the page's script builds an address for. Such a page can therefore send data to any site during the preview. Scripts, styles, fonts and requests stay with the named sites. A page that names no site gets no network at all, and that is what lets `html_preview` run without a prompt.
- **Redirect sites are trusted like named ones.** The sites images came from while `html_render` measured the page are saved with it, and Paseo's frame has one list for everything: the shown page may load scripts, styles, fonts and media from them too, not only images. It cannot send requests to them from script (`fetch`).
- **What that setting does not cover.** A shown page can still send data out by navigating its own frame or through WebRTC, even with the setting off. Paseo's frame cannot stop either. Do not treat a shown page as unable to reach the network. The preview is stricter: it refuses navigation, removes WebRTC from the page and connects only to the allowed sites.
- **Side chats.** **Ask in side chat** sends the selected text, your question and up to about 100,000 characters of the conversation to your provider as a new chat, and only when you press Send. A page chooses what a selection says, so the box shows all of the quote first.
- **Previews and local networks.** The preview browser connects through a proxy that refuses loopback, private and other local addresses, including the networks the host is on, so a previewed page cannot read services there. A shown page runs on your device with the limits of Paseo's HTML frame, not this proxy.
- **Files the tools read.** A page file must be an `.html` or `.htm` file that starts with `<!doctype html>` or `<html>`. Images are checked by their content, not their name. The tools are not limited to the agent's folder.
- **Permissions.** `html_preview` runs without a prompt only when the files it reads are in the agent's folder or the system temp folder, and the page names no other site (or loading from other sites is off). `html_render` always goes through your provider's normal permission prompt. Codex and OpenCode send permission requests without the arguments, so the plugin cannot skip their prompts for either tool. Neither tool is declared read-only. What was seen:
  - Claude in **Always ask** or **Accept file edits** asks each time a page is shown, offering only **Deny** and **Accept**. With permissions bypassed there are no prompts.
  - Codex asks for both preview and render, and offers to allow them for the session or always.
- **MCP server.** It listens on `127.0.0.1` only. Each agent gets its own secret address, and requests that come from a web page are refused. The port and secret are stored in the data directory. An agent's address stays valid after the agent is archived.

## Tested and not tested

Tested on Linux with Paseo 0.23.0, in the web app in Chrome, in a wide window and at a phone width of 390 px, in light and dark themes.

- **Claude (Sonnet 5.6).** It previewed a page with a script error, read the error and the screenshot, fixed it, previewed again and showed it. Asked only to explain monthly revenue and cost figures, it chose to show a chart page by itself in 2 of 2 runs. A one-line question got no page.
- **Codex (gpt-6-luna).** Preview, screenshot and render work.
- **Pi.** Preview worked, but it needed one nudge to show the page.
- **Pages.** They stay after a reload. A chart that some reloads left blank in 0.1.0 (56 of 90) was drawn in all 100 reloads since the fix. Controls, theme changes, full screen, images, links and quoting work.
- **Edge cases.** Settings, bad paths, a missing page, script errors, a bad browser path, child and background agents, cancelling, and disabling the plugin during a preview.
- **Forms, `window.open` and the image gallery.** At 1280 px and 390 px, in light and dark.
- **Side chat.** Claude (Haiku 5.5) in the web app, at 1280 px and 390 px, in light and dark, from the chat and from full screen. The new chat answered from the earlier conversation, with the same model, thinking option, mode and workspace, while the original kept running. Not tried with other providers.
- **Automated tests.** See [Development](#development).

On a real Android phone, the owner has confirmed that in the Paseo app pages display, their margins are right, and full screen, pinch zoom and **Desktop view** work.

Not tested: pinch zoom on a real touchpad (only in Chrome, with simulated input), Safari, any iOS device, the see-through page background of 0.2.3 on a phone, the **Full screen** button of 0.2.5 and the cut page's fade in the app, the desktop app, macOS, Windows and OpenCode.

## Development

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-html-render
paseo plugin reload paseo-html-render   # after editing
```

Browser tests are skipped when no Chrome or Chromium is found. Ten tests run the pages inside Paseo's frame script and are skipped unless `PASEO_SRC` points to a Paseo checkout:

```bash
PASEO_SRC=/path/to/paseo npm test
```

## Licence

[MIT](LICENSE). Parts are adapted from T3 Code, also MIT; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
