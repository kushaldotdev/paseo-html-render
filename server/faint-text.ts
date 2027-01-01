// Finds text too faint to read in a loaded page: a colour on nearly the same colour, such as a
// background variable used for text. Not an accessibility audit. Whatever cannot be judged from
// styles and boxes (images, gradients, overlaps, SVG text, animations) is left alone.
import { themeVariables } from "../shared/theme";
import type { ViewerTheme } from "../shared/contract";

export interface FaintText {
  /** The worst first, at most MAX_ENTRIES. */
  elements: Array<{ text: string; color: string; background: string; ratio: number }>;
  /** How many more there are. */
  more: number;
  /** Whether any of them is coloured with one of the theme's background colours. */
  surfaceColor: boolean;
}

const MAX_RATIO = 2;
const MAX_ENTRIES = 5;
const MAX_SNIPPET = 40;
const MAX_ELEMENTS = 4000;
const PAGE_BUDGET_MS = 1000;
const CHECK_TIMEOUT_MS = 3000;

/** Runs in a world of its own, so the page's scripts cannot have changed what it calls. */
const CHECK = String.raw`(function(pageColor,surfaces){
"use strict";
var end=performance.now()+${PAGE_BUDGET_MS};
var canvas=document.createElement("canvas");canvas.width=canvas.height=1;
var context=canvas.getContext("2d",{willReadFrequently:true}),colors=new Map(),styles=new Map();
function color(value){
  var found=colors.get(value);
  if(found!==undefined)return found;
  context.fillStyle="#010203";context.fillStyle=value;
  if(context.fillStyle==="#010203")found=null;
  else{
    context.clearRect(0,0,1,1);context.fillRect(0,0,1,1);
    var d=context.getImageData(0,0,1,1).data;
    found=[d[0],d[1],d[2],d[3]/255];
  }
  colors.set(value,found);
  return found;
}
function style(node){var s=styles.get(node);if(!s){s=getComputedStyle(node);styles.set(node,s)}return s}
function over(top,under){return [0,1,2].map(function(i){return top[i]*top[3]+under[i]*(1-top[3])}).concat(1)}
function between(under,inner,amount){return [0,1,2].map(function(i){return under[i]+(inner[i]-under[i])*amount}).concat(1)}
// Each element is a group: its background and what is in it fade together.
function paint(layers,at,under,ink){
  var here=over(layers[at].fill,under);
  var inner=at+1<layers.length?paint(layers,at+1,here,ink):ink?over(ink,here):here;
  return between(under,inner,layers[at].opacity);
}
function luminance(c){
  var v=[0,1,2].map(function(i){var s=c[i]/255;return s<=0.04045?s/12.92:Math.pow((s+0.055)/1.055,2.4)});
  return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];
}
function hex(c){return "#"+[0,1,2].map(function(i){return Math.round(c[i]).toString(16).padStart(2,"0")}).join("")}
function overlap(a,b){return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1}
function visible(node){return node.checkVisibility({opacityProperty:true,visibilityProperty:true,checkOpacity:true,checkVisibilityCSS:true})}
// A positioned ::before or ::after that paints, and is more than a thin rule.
function pseudoPaints(node){
  return ["::before","::after"].some(function(which){
    var s=getComputedStyle(node,which);
    if(s.content==="none"||!/absolute|fixed/.test(s.position)||parseFloat(s.width)<=8||parseFloat(s.height)<=8)return false;
    var fill=color(s.backgroundColor);
    return s.backgroundImage!=="none"||!fill||fill[3]>0;
  });
}

// The text's colour and the one behind it, or null when it cannot be judged or is not to be read.
function judge(node,rects){
  var own=style(node);
  var ink=color(own.webkitTextFillColor||own.color);
  if(!ink||ink[3]===0||parseFloat(own.fontSize)<2||own.textShadow!=="none"||parseFloat(own.webkitTextStrokeWidth)>0)return null;
  var first=rects[0],x=(first.left+first.right)/2,y=(first.top+first.bottom)/2,layers=[],opaque=false;
  for(var at=node;at;at=at.parentElement){
    var s=style(at),root=at===document.body||at===document.documentElement;
    if(s.opacity==="0"||s.filter!=="none"||s.backdropFilter!=="none"||s.mixBlendMode!=="normal"||s.maskImage!=="none"||s.clipPath!=="none"||s.clip!=="auto")return null;
    if(!root&&/hidden|clip/.test(s.overflow)){
      var box=at.getBoundingClientRect();
      if(!rects.some(function(rect){return overlap(rect,box)}))return null;
    }
    var covers=root||Array.prototype.some.call(at.getClientRects(),function(r){return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom});
    var fill=covers?color(s.backgroundColor):[0,0,0,0];
    if(!fill)return null;
    if(!opaque){
      if(s.backgroundImage!=="none"||/text/.test(s.backgroundClip)||/inset/.test(s.boxShadow)||pseudoPaints(at))return null;
      opaque=fill[3]===1;
    }
    layers.unshift({fill:fill,opacity:Number(s.opacity)});
  }
  var behind=paint(layers,0,pageColor,null),front=paint(layers,0,pageColor,ink);
  var a=luminance(front),b=luminance(behind),ratio=(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
  return ratio<${MAX_RATIO}?{front:front,behind:behind,ratio:ratio,ink:ink}:null;
}

pageColor=color(pageColor)||[255,255,255,1];
surfaces=surfaces.map(color).filter(Boolean).map(hex);
var all=document.body?document.body.getElementsByTagName("*"):[];
var nodes=document.body?[document.body]:[];
for(var i=0;i<all.length&&i<${MAX_ELEMENTS};i++)nodes.push(all[i]);
var moving=document.getAnimations().filter(function(a){return a.playState==="running"}).map(function(a){return a.effect&&a.effect.target}).filter(Boolean);

var found=[];
for(var n=0;n<nodes.length&&performance.now()<end;n++){
  try{
    var node=nodes[n];
    if(!(node instanceof HTMLElement))continue;
    var texts=Array.prototype.filter.call(node.childNodes,function(child){return child.nodeType===3&&child.data.trim()});
    var text=texts.map(function(child){return child.data}).join(" ").replace(/\s+/g," ").trim();
    // Separators and ornaments carry nothing to read.
    if(!/[\p{L}\p{N}]/u.test(text)||!visible(node))continue;
    // The loose text of a closed <details> has boxes but is not shown.
    if(node.localName==="details"&&!node.open)continue;
    if(node.closest('[aria-hidden="true"],[inert],[aria-disabled="true"],:disabled,option,noscript'))continue;
    if(moving.some(function(target){return target.contains(node)}))continue;
    var rects=[];
    texts.forEach(function(child){
      var range=document.createRange();range.selectNodeContents(child);
      Array.prototype.forEach.call(range.getClientRects(),function(r){
        if(r.width>=2&&r.height>=2&&r.right+scrollX>0&&r.bottom+scrollY>0)rects.push(r);
      });
    });
    if(!rects.length)continue;
    var result=judge(node,rects);
    if(result){result.node=node;result.rects=rects;result.text=text;found.push(result)}
  }catch(e){}
}

// Text with something else painted under or over it is not on the background worked out above.
if(found.length){
  var painters=[];
  for(var p=0;p<nodes.length&&performance.now()<end;p++){
    try{
      var other=nodes[p];
      if(other===document.body||!visible(other))continue;
      var media=/^(img|canvas|video|svg|iframe|object|embed)$/i.test(other.localName);
      var look=style(other),bg=color(look.backgroundColor);
      if(media||!bg||bg[3]>0||look.backgroundImage!=="none"||/inset/.test(look.boxShadow)||pseudoPaints(other))
        painters.push({node:other,box:other.getBoundingClientRect()});
    }catch(e){}
  }
  found=found.filter(function(item){
    return performance.now()<end&&!painters.some(function(painter){
      return !painter.node.contains(item.node)&&item.rects.some(function(rect){return overlap(rect,painter.box)});
    });
  });
}
var surfaceColor=found.some(function(item){return item.ink[3]===1&&surfaces.indexOf(hex(item.ink))>=0});
found.sort(function(a,b){return a.ratio-b.ratio});
return {
  elements:found.slice(0,${MAX_ENTRIES}).map(function(item){
    var short=Array.from(item.text);
    return {
      text:short.length>${MAX_SNIPPET}?short.slice(0,${MAX_SNIPPET}).join("")+"…":item.text,
      color:hex(item.front),background:hex(item.behind),ratio:Math.floor(item.ratio*100)/100
    };
  }),
  more:Math.max(0,found.length-${MAX_ENTRIES}),
  surfaceColor:surfaceColor
};
})`;

const HEX = /^#[0-9a-f]{6}$/;

/** What the check returned, if it is what it should be and found something. */
function validate(value: unknown): FaintText | undefined {
  const { elements, more, surfaceColor } = (value ?? {}) as Partial<FaintText>;
  if (!Array.isArray(elements) || elements.length === 0 || elements.length > MAX_ENTRIES) return undefined;
  if (!Number.isInteger(more) || more! < 0 || typeof surfaceColor !== "boolean") return undefined;
  const good = elements.every(
    (item) =>
      typeof item?.text === "string" &&
      item.text.length <= MAX_SNIPPET * 2 + 1 &&
      HEX.test(item.color) &&
      HEX.test(item.background) &&
      typeof item.ratio === "number" &&
      item.ratio >= 1 &&
      item.ratio < MAX_RATIO,
  );
  return good ? { elements, more: more!, surfaceColor } : undefined;
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Never fails and never takes long: a page that cannot be checked has nothing found in it. */
export async function findFaintText(send: Send, theme: ViewerTheme): Promise<FaintText | undefined> {
  const variables = themeVariables(theme);
  const surfaces = ["--muted", "--secondary", "--card", "--popover", "--border"].map((name) => variables[name]!);
  const check = async () => {
    const { frameTree } = (await send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
    const { result } = await send("Runtime.evaluate", {
      expression: `${CHECK}(${JSON.stringify(variables["--background"])},${JSON.stringify(surfaces)})`,
      contextId: executionContextId,
      returnByValue: true,
      timeout: CHECK_TIMEOUT_MS - 1000,
    });
    return validate((result as { value?: unknown } | undefined)?.value);
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), CHECK_TIMEOUT_MS);
  });
  return Promise.race([check().catch(() => undefined), late]).finally(() => clearTimeout(timer));
}
