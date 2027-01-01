// The full-screen image viewer's own page. It runs in a sandboxed frame, not in the app.
import { ZOOM_SCRIPT } from "./zoom-script";

const SCRIPT = `
${ZOOM_SCRIPT}
function zoomed(){}
zoomEnable();
document.addEventListener("click",function(){document.body.classList.toggle("full")});
window.addEventListener("keydown",function(event){
  if(event.key==="Escape")window.parent.postMessage({phr:"escape"},"*");
  var by=event.key==="ArrowLeft"?-1:event.key==="ArrowRight"?1:0;
  // At full size the arrows scroll the image.
  if(by&&!document.body.classList.contains("full")&&!(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey))window.parent.postMessage({phr:"step",data:{by:by}},"*");
});
`;

/** One image, fitted to the window. Press it to switch to its full size and scroll around. */
export function imageDocument(image: { src: string; name: string }, background: string): string {
  const escape = (text: string) => text.replace(/[&"<>]/g, (char) => `&#${char.charCodeAt(0)};`);
  return `<style>html,body{height:100%;margin:0;background:${background}}body{display:grid;place-items:center;overflow:auto;cursor:zoom-in}img{max-width:100%;max-height:100vh;object-fit:contain}.full{cursor:zoom-out}.full img{max-width:none;max-height:none}</style><img src="${escape(image.src)}" alt="${escape(image.name)}"><script>${SCRIPT}</script>`;
}
