// What goes wrong at a phone's width: content that is cut off or needs sideways scrolling, table
// columns squeezed to a few letters, and sentences split into columns. It names only what it is sure of.
import { evaluateAlone, type Send } from "./isolated";

export interface PhoneFinding {
  kind: "page" | "scroll" | "cut" | "split" | "squeezed";
  /** The start of the text of what is at fault, or its tag when it has none. */
  text: string;
  /** "page": how much wider than the screen. "scroll": how much shows. */
  px: number;
  /** "scroll": how wide the content is. */
  of: number;
}

const MAX_ELEMENTS = 4000;
const MAX_FINDINGS = 3;
const MAX_SNIPPET = 40;
const PAGE_BUDGET_MS = 500;
const KINDS = ["page", "scroll", "cut", "split", "squeezed"];

const CHECK = String.raw`(function(){
"use strict";
var end=performance.now()+${PAGE_BUDGET_MS};
var root=document.documentElement,body=document.body,found=[];
if(!body)return found;
var wide=root.clientWidth,styles=new Map();
function style(node){var s=styles.get(node);if(!s){s=getComputedStyle(node);styles.set(node,s)}return s}
function visible(node){return node.checkVisibility({opacityProperty:true,visibilityProperty:true,checkOpacity:true,checkVisibilityCSS:true})}
function snippet(node){
  var walker=document.createTreeWalker(node,4),text="",at;
  for(var seen=0;seen<200&&text.length<=${MAX_SNIPPET}&&(at=walker.nextNode());seen++){
    if(!/^(script|style)$/.test(at.parentNode.localName))text=(text+" "+at.data.slice(0,200)).replace(/\s+/g," ").trim();
  }
  var short=Array.from(text);
  return short.length>${MAX_SNIPPET}?short.slice(0,${MAX_SNIPPET}).join("")+"…":text||"<"+String(node.localName).slice(0,20)+">";
}
function add(kind,node,px,of){
  if(found.length<${MAX_FINDINGS})found.push({kind:kind,text:snippet(node),px:Math.round(px),of:Math.round(of)});
}
// The nearest ancestor that scrolls or clips sideways. The body's and root's own count for the screen.
function holder(node){
  for(var at=node.parentElement;at&&at!==body&&at!==root;at=at.parentElement)if(style(at).overflowX!=="visible")return at;
  return null;
}
var screenHides=/hidden|clip/.test(style(root).overflowX+" "+style(body).overflowX);
var all=body.getElementsByTagName("*"),nodes=[];
for(var i=0;i<all.length&&i<${MAX_ELEMENTS};i++)if(all[i] instanceof Element)nodes.push(all[i]);

// Boxes to scroll sideways. Code is expected to.
var scrollers=[];
for(var n=0;n<nodes.length&&performance.now()<end;n++){
  try{
    var node=nodes[n];
    if(!/auto|scroll/.test(style(node).overflowX)||node.clientWidth<40||node.scrollWidth-node.clientWidth<=2)continue;
    if(node.closest("pre,code,textarea,select,input")||(node.children.length===1&&node.firstElementChild.localName==="pre")||!visible(node))continue;
    if(scrollers.some(function(other){return other.contains(node)}))continue;
    scrollers.push(node);
    add("scroll",node,node.clientWidth,node.scrollWidth);
  }catch(e){}
}

var over=root.scrollWidth-wide;
if(over>2&&!screenHides){
  var first=null;
  for(var m=0;m<nodes.length&&!first&&performance.now()<end;m++){
    try{
      var box=nodes[m].getBoundingClientRect();
      if(box.width>0&&box.right+scrollX>wide+2&&!holder(nodes[m])&&visible(nodes[m]))first=nodes[m];
    }catch(e){}
  }
  // A long word sticks out of a box that itself fits.
  for(var w=0;w<nodes.length&&!first&&performance.now()<end;w++){
    try{
      if(holder(nodes[w])||!visible(nodes[w]))continue;
      if(textRects(nodes[w]).some(function(r){return r.right+scrollX>wide+2}))first=nodes[w];
    }catch(e){}
  }
  add("page",first||body,over,0);
}

function textRects(node){
  var rects=[];
  Array.prototype.forEach.call(node.childNodes,function(child){
    if(child.nodeType!==3||!/[\p{L}\p{N}]/u.test(child.data))return;
    var range=document.createRange();range.selectNodeContents(child);
    Array.prototype.forEach.call(range.getClientRects(),function(r){if(r.width>=2&&r.height>=2)rects.push(r)});
  });
  return rects;
}
// Text that runs past the edge of something that hides the rest. An ellipsis says so on purpose.
function limit(node){
  var right=screenHides?wide-scrollX:Infinity;
  for(var at=node;at&&at!==body&&at!==root;at=at.parentElement){
    var s=style(at);
    if(s.textOverflow==="ellipsis"||s.webkitLineClamp!=="none")return Infinity;
    if(at===node||s.overflowX==="visible")continue;
    if(/auto|scroll/.test(s.overflowX))return Infinity;
    var box=at.getBoundingClientRect();
    if(box.width<40)return Infinity;
    right=Math.min(right,box.right);
  }
  return right;
}
var moving=document.getAnimations().map(function(a){return a.effect&&a.effect.target}).filter(Boolean);
var cut=[];
for(var c=0;c<nodes.length&&cut.length<${MAX_FINDINGS}&&performance.now()<end;c++){
  try{
    var item=nodes[c];
    if(!(item instanceof HTMLElement))continue;
    var rects=textRects(item);
    if(!rects.length||!visible(item)||item.closest('[aria-hidden="true"],[inert]'))continue;
    if(moving.some(function(target){return target.contains(item)}))continue;
    var right=limit(item);
    if(!rects.some(function(r){return r.left<right-1&&r.right>right+4}))continue;
    cut.push(item);
    add("cut",item,0,0);
  }catch(e){}
}

// A flex row or grid makes a column of each run of text and each element, so a sentence with code
// or a link in it reads down several columns at once. Text on both sides of an element tells it from
// an icon or badge beside a label.
function lines(rects){
  var tops=[];
  rects.forEach(function(r){if(!tops.some(function(top){return Math.abs(top-r.top)<6}))tops.push(r.top)});
  return tops.length;
}
for(var f=0;f<nodes.length&&performance.now()<end;f++){
  try{
    var flex=nodes[f],s=style(flex);
    if(!/flex|grid/.test(s.display)||/column/.test(s.flexDirection)&&/flex/.test(s.display))continue;
    var texts=0,inline=false,items=[];
    for(var child=flex.firstChild;child&&items.length<40;child=child.nextSibling){
      var rects=null;
      if(child.nodeType===3&&child.data.trim()){
        var run=document.createRange();run.selectNodeContents(child);
        rects=Array.prototype.slice.call(run.getClientRects());texts++;
      }else if(child.nodeType===1){
        if(/^(a|abbr|b|code|em|i|kbd|mark|small|span|strong|sub|sup|u)$/.test(child.localName))inline=true;
        rects=[child.getBoundingClientRect()];
      }
      if(!rects||!rects.length)continue;
      var union=child.nodeType===1?rects[0]:null;
      if(!union){var whole=document.createRange();whole.selectNodeContents(child);union=whole.getBoundingClientRect()}
      items.push({box:union,text:child.nodeType===3,lines:child.nodeType===3?lines(rects):1});
    }
    if(texts<2||!inline||!visible(flex))continue;
    var broken=items.some(function(a){
      return a.text&&a.lines>1&&items.some(function(b){
        return b!==a&&(b.box.left>=a.box.right-1||b.box.right<=a.box.left+1)&&Math.min(a.box.bottom,b.box.bottom)-Math.max(a.box.top,b.box.top)>4;
      });
    });
    if(!broken)continue;
    add("split",flex,0,0);
    break;
  }catch(e){}
}

// A narrow cell of prose broken into many short lines.
for(var t=0;t<nodes.length&&performance.now()<end;t++){
  try{
    var cell=nodes[t];
    if(!/^(td|th)$/.test(cell.localName)||cell.clientWidth>90||!visible(cell))continue;
    var words=cell.textContent.replace(/\s+/g," ").trim();
    if(words.length<30)continue;
    var range=document.createRange();range.selectNodeContents(cell);
    var lines=new Set(Array.prototype.map.call(range.getClientRects(),function(r){return Math.round(r.top/8)})).size;
    if(lines<6||words.length/lines>=10)continue;
    add("squeezed",cell,0,0);
    break;
  }catch(e){}
}
return found;
})()`;

const isFinding = (item: PhoneFinding) =>
  KINDS.includes(item?.kind) &&
  typeof item.text === "string" &&
  item.text.length <= MAX_SNIPPET * 2 + 1 &&
  Number.isFinite(item.px) &&
  Number.isFinite(item.of);

export async function findPhoneProblems(send: Send): Promise<PhoneFinding[]> {
  const value = await evaluateAlone(send, CHECK);
  return Array.isArray(value) && value.length <= MAX_FINDINGS && value.every(isFinding) ? value : [];
}

function sentence({ kind, text, px, of }: PhoneFinding): string {
  const what = JSON.stringify(text);
  if (kind === "page") return `the page is ${px} px wider than the screen, starting at ${what}`;
  if (kind === "scroll") return `needs sideways scrolling (${px} of ${of} px show): ${what}`;
  if (kind === "cut") return `text is cut off at the right: ${what}`;
  if (kind === "split") return `flex or grid splits a sentence into columns (put it in one span): ${what}`;
  return `a table column is squeezed to a few letters a line: ${what}`;
}

/** One short line per problem, naming the widths it was seen at. Widest first. */
export function phoneNotes(seen: Array<[number, PhoneFinding[]]>): string[] {
  const problems = new Map<string, { widths: number[]; finding: PhoneFinding }>();
  for (const [width, findings] of seen) {
    for (const finding of findings) {
      const key = `${finding.kind} ${finding.text}`;
      const widths = problems.get(key)?.widths ?? [];
      // The narrowest width's figures are the worst.
      problems.set(key, { widths: [...widths, width], finding });
    }
  }
  return [...problems.values()].map(
    ({ widths, finding }) => `At ${widths.join(" and ")} px: ${sentence(finding)}`,
  );
}
