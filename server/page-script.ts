// Runs inside every page, before the page's own markup. Adapted from T3 Code's bootstrap.js,
// openImage.js, selection.js, scrollIntoView.js, escape.js and base.css (MIT). See
// THIRD_PARTY_NOTICES.md.
// It talks to client/page.tsx through `window.parent`, which Paseo provides on every platform.
import { IMAGE_CHUNK, MAX_GALLERY, MAX_IMAGE_SRC } from "../shared/image-transfer";
import { ZOOM_SCRIPT } from "../shared/zoom-script";

// Neither html nor body has a background, so the chat shows behind the page, and a page's own body
// background covers the frame as it would a window. For that the root keeps the frame's colour
// scheme, which Paseo sets to "normal": behind a frame whose root differs, Chrome paints an opaque
// canvas, a dark box in the chat. The layer makes this beat any page's own rule, even an !important one, and
// "only" beats a <meta name="color-scheme">. The theme's scheme starts at the body instead.
const BASE_CSS = `
@layer phr{:root{color-scheme:only light!important}}
:where(body){color-scheme:var(--phr-scheme)}
html{box-sizing:border-box;padding:8px 0;color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}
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
${ZOOM_SCRIPT}
// A gesture's level goes to the app's header, and a selection has moved.
function zoomed(level,gesture){
  if(gesture)post("zoom",{level:level});
  if(shown)report(true);
}

function address(image){return image.currentSrc||image.src}
function openable(image){var src=address(image);return src.length<=${MAX_IMAGE_SRC}&&/^(https:\/\/|data:image\/)/i.test(src)}
function sendImage(image,about){
  var src=address(image);
  about.src=src.slice(0,${IMAGE_CHUNK});
  about.length=src.length;
  about.name=(image.alt||image.title||"").slice(0,200);
  post("image",about);
  for(var at=${IMAGE_CHUNK};at<src.length;at+=${IMAGE_CHUNK})post("image-chunk",{chunk:src.slice(at,at+${IMAGE_CHUNK})});
}
// The images the viewer can step through from the one last pressed. Each is sent only when asked for.
var gallery=[];

window.addEventListener("message",function(event){
  if(event.source!==window.parent||window.parent===window)return;
  var data=event.data;
  if(data&&data.phr==="theme"&&typeof data.css==="string"&&!/[<]/.test(data.css))sheet.textContent=data.css;
  if(data&&data.phr==="image-get"){
    var image=gallery[data.index];
    if(image&&image.isConnected&&openable(image))sendImage(image,{turn:data.turn});
    else post("image-gone",{turn:data.turn});
  }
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
    var after=image.getBoundingClientRect(),src=address(image);
    if(event.defaultPrevented||before.width!==after.width||before.height!==after.height||!src)return;
    if(!openable(image)){post("image-failed",{large:src.length>${MAX_IMAGE_SRC},y:y});return}
    var all=Array.prototype.filter.call(document.images||[],function(item){return !item.closest("a[href],button")&&openable(item)});
    var at=all.indexOf(image),from=Math.max(0,Math.min(at-${MAX_GALLERY / 2},all.length-${MAX_GALLERY}));
    gallery=at<0?[]:all.slice(from,from+${MAX_GALLERY});
    sendImage(image,gallery.length>1?{y:y,index:at-from,count:gallery.length}:{y:y});
  });
});

// The frame allows no popups. A web address opened by script asks the user, as a link does. A page
// shown to nobody, as in the preview, is its own parent and posts nothing.
var pressY=0;
window.addEventListener("click",function(event){
  var target=event.composedPath()[0];
  if(event.isTrusted)pressY=event.clientY||(target.getBoundingClientRect?target.getBoundingClientRect().bottom:0);
},true);
window.open=function(url){
  var href=String(url==null?"":url).trim();
  if(window.parent!==window&&/^https?:\/\//i.test(href))try{post("link",{url:new URL(href).href,y:pressY})}catch(e){}
  return null;
};

// The frame's sandbox drops a form's submission before "submit" fires, so the page's own handlers
// would never run. This fires the event for them; nothing is sent. Where an engine does submit, as
// the phone apps' web views may, its own "submit" or "invalid" arrives first and this stands down.
var waiting=[],submitting=new WeakSet();
function isSubmit(node){return !!node&&(node.localName==="button"?node.type==="submit":node.localName==="input"&&(node.type==="submit"||node.type==="image"))}
function submit(form,button){
  if(!form||!form.isConnected||submitting.has(form))return;
  submitting.add(form);
  try{
    if(!form.noValidate&&!(button&&button.formNoValidate)&&!form.reportValidity())return;
    if(form.dispatchEvent(new SubmitEvent("submit",{bubbles:true,cancelable:true,submitter:button})))closeDialog(form,button);
  }finally{submitting.delete(form)}
}
// Submitting a "dialog" form sends nothing anywhere: it closes the dialog the form is in.
function closeDialog(form,button){
  var method=button&&button.getAttribute("formmethod")||form.getAttribute("method"),dialog=form.closest("dialog");
  if(!/^dialog$/i.test(method)||!dialog||!dialog.open||!form.isConnected)return;
  if(button&&button.hasAttribute("value"))dialog.close(button.value);else dialog.close();
}
// Runs once the page's own handlers have, since they may cancel the press.
function later(event,form,button){
  waiting.push({event:event,form:form,run:function(){if(!event.defaultPrevented)submit(form(),button)}});
  setTimeout(function(){run(0)});
}
function run(from){waiting.splice(from).forEach(function(job){job.run()})}
function native(event){
  if(!event.isTrusted)return;
  var form=event.type==="submit"?event.target:event.target.form;
  // A page's own handler may check validity while the press is still being dispatched.
  waiting=waiting.filter(function(job){return job.form()!==form||(event.type==="invalid"&&job.event.eventPhase!==0)});
}
window.addEventListener("submit",native,true);
window.addEventListener("invalid",native,true);
window.addEventListener("click",function(event){
  var button=event.composedPath().find(isSubmit);
  if(button&&!button.matches(":disabled"))later(event,function(){return button.form},button);
},true);
// Enter in a form with a submit button presses that button. Without one, a form with a single such
// field is submitted by the field itself.
var FIELDS=/^(text|search|email|url|tel|password|number|date|month|week|time|datetime-local)$/;
window.addEventListener("keypress",function(event){
  var field=event.composedPath()[0],form=field&&field.localName==="input"&&field.form;
  if(!event.isTrusted||event.key!=="Enter"||event.isComposing||!form||!FIELDS.test(field.type))return;
  var all=Array.prototype.filter.call(field.getRootNode().querySelectorAll("input,button"),function(node){return node.form===form});
  if(all.some(isSubmit)||all.filter(function(node){return node.localName==="input"&&FIELDS.test(node.type)}).length!==1)return;
  later(event,function(){return field.form},null);
},true);
if(window.HTMLFormElement){
  // Asked of the browser, a sandboxed frame only logs that it is blocked.
  HTMLFormElement.prototype.requestSubmit=function(submitter){
    if(submitter!=null){
      if(!isSubmit(submitter))throw new TypeError("The specified element is not a submit button.");
      if(submitter.form!==this)throw new DOMException("The specified element is not owned by this form element.","NotFoundError");
    }
    submit(this,submitter==null?null:submitter);
  };
  // A script's click() submits before it returns.
  var nativeClick=HTMLElement.prototype.click;
  HTMLElement.prototype.click=function(){var from=waiting.length;nativeClick.call(this);run(from)};
}

var pending=false,shown=false,sent="",settled;
function report(moved){
  pending=false;
  var selection=document.getSelection(),active=document.activeElement;
  var range=selection&&selection.rangeCount&&!selection.isCollapsed?selection.getRangeAt(0):null;
  var editing=active&&(active.matches("input,textarea")||active.isContentEditable);
  var full=range&&!editing?selection.toString().trim():"",text=full.slice(0,8000);
  if(!text&&!shown)return;
  shown=!!text;
  var box=text?range.getBoundingClientRect():null;
  var data={text:text,truncated:full.length>8000,left:box?box.left:0,top:box?box.top:0,bottom:box?box.bottom:0},key=JSON.stringify(data)+innerWidth;
  if(moved===true&&key===sent)return;
  sent=key;
  post("selection",data);
}
document.addEventListener("selectionchange",function(){if(!pending){pending=true;requestAnimationFrame(report)}});
// A reflow moves the selected text without changing the selection.
// Debounced, since a screenshot resizes the page and back.
window.addEventListener("resize",function(){clearTimeout(settled);if(shown)settled=setTimeout(function(){report(true)},100)});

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
 * Except that a page naming any site may load images from every HTTPS site, to follow redirects;
 * measuring then adds where they came from to the shown page's sites.
 */
export function previewDocument(
  html: string,
  origins: { resourceDomains: string[]; connectDomains: string[] },
): string {
  const extra = origins.resourceDomains.map((origin) => ` ${origin}`).join("");
  const anyImages = origins.resourceDomains.length + origins.connectDomains.length > 0 ? " https:" : "";
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob:${extra}`,
    `style-src 'unsafe-inline'${extra}`,
    `img-src data: blob:${extra}${anyImages}`,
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
