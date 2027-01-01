If you like how T3 Code shows HTML pages in the chat, this plugin brings that core experience to Paseo. When a visual explains an answer better than text, the agent builds a live page, such as a chart, diagram, mockup or comparison, and shows it in the conversation.

What you get, as in T3 Code:

- The agent previews its page, sees a screenshot and any errors, is told of text that is hard to read, of what goes wrong at a phone's width, and of a page that stops short of a wide chat, and can fix them first.
- Live, interactive pages inline in the chat, fitted to their content and following your app theme.
- A **Full screen** button under each page, with pinch and button zoom, which magnifies like a photo, and previous and next for a page's images.
- On phones, a Desktop view switch in full screen.
- Select text to quote it in your message, or to ask about it in a side chat.

What differs from T3 Code:

- Links and pages opened by a script always ask first, and a page loads from the HTTPS sites it names and those its images redirect to.
- Forms run the page's own script but cannot send anything to a site.
- A quote is plain text, with no link back to the page. A side chat is a new agent with a text copy of the conversation.
- Not available: Paseo's keyboard shortcuts while a page has focus, finding text inside pages with find in chat, other websites embedded in a page, and installing a browser for you.

Inspired by T3 Code, with parts adapted from its MIT-licensed source. Not affiliated with or endorsed by T3 Code.

## How it works

Agents get two tools. `html_preview` renders a page in a headless browser on the host and returns the result to the agent. `html_render` shows the page in the chat. When the turn ends, the page sits below the reply. It follows your theme, sits on the chat background, fits its content, has a **Full screen** button under it, and lets you quote selected text into your next message, or ask about it in a side chat.

While the agent works, its tool rows show in the chat, and with Claude and Codex the preview screenshot does too. With Paseo's Chat display set to **Collapse turns** (the default), they fold into one line when the agent finishes with a text reply; open that line to see them again. A plugin cannot hide them.

## Setup

- Paseo 0.23.0 or later on the host, and Paseo app 0.20.0 or later.
- Chrome or Chromium on the host for previews. Without it, agents can still show pages but cannot check them. The plugin does not install a browser.
- Open agents reopen before their next prompt after the plugin is added.
- Tested on Linux in the web app. On a real Android phone, pages, margins, full screen, pinch zoom and Desktop view work in the Paseo app. Not tested: iOS devices, the desktop app, macOS, Windows and OpenCode. The experimental GPUI desktop app cannot show HTML frames.

## Settings

- **Show HTML pages**: Automatic (the default) adds a short instruction so agents use a page when one explains better than text. Only when I ask gives agents the tools without that instruction. Off removes the tools.
- **Include agents started by other agents**: off by default.
- **Load files from other sites**: on by default. A page can load from the HTTPS sites its code names, and its images can redirect elsewhere. After turning it off, reload any other open window.
- **Browser path**: leave empty to find a browser automatically.

## What it reads, stores and sends

- The tools read HTML files and images at absolute paths on the host. They are not limited to the agent's folder.
- Shown pages, with their images, are saved in the plugin's data directory on the host and are never deleted automatically, including when the plugin is removed.
- A page can send what it shows to the sites its code names. If it names any, its images can reach any public HTTPS site during the preview, and the sites they came from are then allowed for the shown page (for scripts and other files too). A page that names no site gets no network. Turning off **Load files from other sites** stops that loading. A shown page can still send data out by navigating its frame or through WebRTC; Paseo's frame cannot stop that.
- The preview browser cannot reach the host or local networks.
- `html_preview` runs without a permission prompt only when the files it reads are in the agent's folder or the system temp folder, and the page names no other site (or loading from other sites is off). `html_render` always goes through the provider's normal prompt. For Codex and OpenCode the plugin cannot skip prompts.
- An agent's address for the local server stays valid after the agent is archived.
- **Ask in side chat** starts a new agent only when you press Send. It sends the selected text, your question and a text copy of the conversation, at most about 100,000 characters, to your provider as a new chat.
- Agents reach the tools through a server that listens only on the host's loopback address.

## Limits

- Pages cannot use storage that lasts, send forms (their submit handlers do run), or use popups, iframes to other sites, navigation, plain `http` files or viewport height units.
- A page can be at most 10 MiB, including images, and can name at most 300 different local images.
- A frame can clip a page that grows twice by the same amount within about 300 ms, and a page that resizes itself in its own resize handler behaves unpredictably.
- Viewport units set from a script and unquoted local image paths in markup are not caught.
- A redirected image that is added after loading, or that redirects to a different site each time, can stay blank.
- App keyboard shortcuts do not work while a page has focus.
