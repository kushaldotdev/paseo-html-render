// The full-screen image viewer's own page. It runs in a sandboxed frame, not in the app.
const SCRIPT = `
document.addEventListener("click",function(){document.body.classList.toggle("full")});
window.addEventListener("keydown",function(event){if(event.key==="Escape")window.parent.postMessage({phr:"escape"},"*")});
`;

/** One image, fitted to the window. Press it to switch to its full size and scroll around. */
export function imageDocument(image: { src: string; name: string }, background: string): string {
  const escape = (text: string) => text.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
  return `<style>html,body{height:100%;margin:0;background:${background}}body{display:grid;place-items:center;overflow:auto;cursor:zoom-in}img{max-width:100%;max-height:100vh;object-fit:contain}.full{cursor:zoom-out}.full img{max-width:none;max-height:none}</style><img src="${escape(image.src)}" alt="${escape(image.name)}"><script>${SCRIPT}</script>`;
}
