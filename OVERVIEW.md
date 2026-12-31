Agents show live, interactive HTML pages inline in the chat, such as charts, diagrams, interface mockups and visual comparisons. Before showing a page, an agent can check a screenshot of it, its height and its console output, and fix what is wrong.

## How it works

Agents get two tools. `html_preview` renders a page in a headless browser on the host and returns the result to the agent; you can see the screenshot in the tool call's details. `html_render` shows the page in the chat. When the turn ends, the page sits below the reply. It follows your theme, fits its content, can be opened full screen, and lets you quote selected text into your next message, or ask about it in a side chat.

## Setup

- Paseo 0.23.0 or later on the host, and Paseo app 0.20.0 or later.
- Chrome or Chromium on the host for previews. Without it, agents can still show pages but cannot check them. The plugin does not install a browser.
- Open agents reopen before their next prompt after the plugin is added.
- Tested on Linux in the web app. Not tested: iOS or Android devices, the desktop app, macOS, Windows and OpenCode. The experimental GPUI desktop app cannot show HTML frames.

## Settings

- **Show HTML pages**: Automatic (the default) adds a short instruction so agents use a page when one explains better than text. Only when I ask gives agents the tools without that instruction. Off removes the tools.
- **Include agents started by other agents**: off by default.
- **Load files from other sites**: on by default. A page can load from the HTTPS sites its code names. After turning it off, reload any other open window.
- **Browser path**: leave empty to find a browser automatically.

## What it reads, stores and sends

- The tools read HTML files and images at absolute paths on the host. They are not limited to the agent's folder.
- Shown pages, with their images, are saved in the plugin's data directory on the host and are never deleted automatically, including when the plugin is removed.
- A page can send what it shows to the sites its code names. Turning off **Load files from other sites** stops that loading. A shown page can still send data out by navigating its frame or through WebRTC; Paseo's frame cannot stop that.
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
- App keyboard shortcuts do not work while a page has focus.
