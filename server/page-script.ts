// Runs inside every page, before the page's own markup. Adapted from T3 Code's bootstrap.js,
// openImage.js, selection.js, scrollIntoView.js, escape.js and base.css (MIT). See
// THIRD_PARTY_NOTICES.md.
// It talks to client/page.tsx through `window.parent`, which Paseo provides on every platform.
import { IMAGE_CHUNK, MAX_IMAGE_SRC } from "../shared/image-transfer";

const BASE_CSS = `
html{box-sizing:border-box;padding:8px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}
html::-webkit-scrollbar{display:none}
body{margin:0}
:where(a[href]){color:var(--link)}
code,kbd,pre,samp{font-family:var(--font-mono)}
:where(:focus-visible){outline:2px solid var(--ring)}
:focus-visible{outline-width:2px!important;outline-offset:-2px!important}
:where(img:not(a[href] img,button img)){cursor:zoom-in}
`;

const SCRIPT = String.raw`(function(){
"use strict";
var sheet=document.getElementById("phr-theme");
function post(type,data){try{window.parent.postMessage({phr:type,data:data},"*")}catch(e){}}

window.addEventListener("message",function(event){
  if(event.source!==window.parent||window.parent===window)return;
  var data=event.data;
  if(data&&data.phr==="theme"&&typeof data.css==="string"&&!/[<]/.test(data.css))sheet.textContent=data.css;
});

window.addEventListener("click",function(event){
  if(!event.isTrusted)return;
  var link=event.composedPath().find(function(node){return node.matches&&node.matches("a[href],area[href]")});
  if(!link)return;
  var href=link.getAttribute("href")||"";
  if(!/^https?:\/\//i.test(href))return;
  event.preventDefault();
  post("link",{url:href,y:link.getBoundingClientRect().bottom});
},true);

window.addEventListener("click",function(event){
  if(!event.isTrusted||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  var image=event.composedPath()[0];
  if(!image||image.tagName!=="IMG"||image.closest("a[href],button"))return;
  var before=image.getBoundingClientRect(),y=event.clientY;
  // After the page's own handlers: a page that cancels the click or zooms the image itself wins.
  setTimeout(function(){
    var after=image.getBoundingClientRect(),src=image.currentSrc||image.src;
    if(event.defaultPrevented||before.width!==after.width||before.height!==after.height||!src)return;
    var large=src.length>${MAX_IMAGE_SRC};
    if(large||!/^(https:\/\/|data:image\/)/i.test(src)){post("image-failed",{large:large,y:y});return}
    post("image",{src:src.slice(0,${IMAGE_CHUNK}),length:src.length,name:(image.alt||image.title||"").slice(0,200),y:y});
    for(var at=${IMAGE_CHUNK};at<src.length;at+=${IMAGE_CHUNK})post("image-chunk",{chunk:src.slice(at,at+${IMAGE_CHUNK})});
  });
});

var pending=false,shown=false;
function report(){
  pending=false;
  var selection=document.getSelection(),active=document.activeElement;
  var range=selection&&selection.rangeCount&&!selection.isCollapsed?selection.getRangeAt(0):null;
  var editing=active&&(active.matches("input,textarea")||active.isContentEditable);
  var full=range&&!editing?selection.toString().trim():"",text=full.slice(0,8000);
  if(!text&&!shown)return;
  shown=!!text;
  var box=text?range.getBoundingClientRect():null;
  post("selection",{text:text,truncated:full.length>8000,left:box?box.left:0,top:box?box.top:0,bottom:box?box.bottom:0});
}
function schedule(){if(!pending){pending=true;requestAnimationFrame(report)}}
document.addEventListener("selectionchange",schedule);
// A reflow, as on zooming, moves the selected text without changing the selection.
window.addEventListener("resize",schedule);

window.addEventListener("keydown",function(event){
  if(!event.isTrusted||event.key!=="Escape"||event.isComposing||event.repeat||document.fullscreenElement||document.querySelector(":modal"))return;
  setTimeout(function(){if(!event.defaultPrevented)post("escape",{})});
},true);

// A page that scrolls or focuses itself while loading must not move the chat around it.
function activated(){return !navigator.userActivation||navigator.userActivation.hasBeenActive}
var nativeScroll=Element.prototype.scrollIntoView,nativeFocus=HTMLElement.prototype.focus;
Element.prototype.scrollIntoView=function(options){
  if(activated())return nativeScroll.call(this,options);
  for(var node=this.parentElement;node&&node!==document.body;node=node.parentElement){
    if(!/auto|scroll/.test(getComputedStyle(node).overflowY)||node.scrollHeight<=node.clientHeight)continue;
    node.scrollTop+=this.getBoundingClientRect().top-node.getBoundingClientRect().top;
    return;
  }
};
HTMLElement.prototype.focus=function(options){
  return nativeFocus.call(this,activated()?options:Object.assign({},options,{preventScroll:true}));
};
})();`;

/** Goes before the page's markup, so the parser puts it in the head whatever the page looks like. */
export const PAGE_HEAD = `<style id="phr-theme">/*phr-theme*/</style><style>${BASE_CSS}</style><script>${SCRIPT}</script>`;

const PREVIEW_STORAGE = String.raw`(function(){
function store(){
  var items=new Map();
  var api={getItem:function(k){k=String(k);return items.has(k)?items.get(k):null},setItem:function(k,v){items.set(String(k),String(v))},removeItem:function(k){items.delete(String(k))},clear:function(){items.clear()},key:function(i){var k=Array.from(items.keys())[i];return k===undefined?null:k}};
  return new Proxy(api,{get:function(t,p){if(p==="length")return items.size;return p in t?t[p]:items.get(p)},set:function(t,p,v){items.set(String(p),String(v));return true},deleteProperty:function(t,p){items.delete(String(p));return true}});
}
["localStorage","sessionStorage"].forEach(function(name){Object.defineProperty(window,name,{value:store(),configurable:true})});
window.open=function(){return null};
})();`;

/**
 * The document the preview browser loads. It enforces the rules Paseo's HtmlFrame documents: the
 * same content policy, in-memory storage and no popups, so a blocked request fails here first.
 */
export function previewDocument(
  html: string,
  origins: { resourceDomains: string[]; connectDomains: string[] },
): string {
  const extra = origins.resourceDomains.map((origin) => ` ${origin}`).join("");
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob:${extra}`,
    `style-src 'unsafe-inline'${extra}`,
    `img-src data: blob:${extra}`,
    `font-src data:${extra}`,
    `media-src data: blob:${extra}`,
    `connect-src ${origins.connectDomains.join(" ") || "'none'"}`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><script>${PREVIEW_STORAGE}</script>${html}`;
}
