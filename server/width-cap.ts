// Tells whether a page stops short of a wide chat: a wrapper around all of it that stays about as
// wide as the default chat however wide the frame gets. A narrow thing of its own, such as a lone
// chart, a mockup or a calculator, is left alone. Looked at with the frame widened to WIDE_WIDTH.
import { evaluateAlone, type Send } from "./isolated";

export interface WidthCap {
  /** The wrapper's width in CSS pixels. */
  width: number;
  /** What it is, such as "div#deck". */
  element: string;
}

export const WIDE_WIDTH = 1200;
// Caps written for "the desktop". Narrower is a design of its own, and wider nearly fills a chat.
const LEAST = 700;
const MOST = 1100;
const MIN_TEXT = 200;

const CHECK = String.raw`(function(){
"use strict";
function content(parent){
  return Array.prototype.filter.call(parent.children,function(child){
    if(/^(script|style|template|link|meta|noscript|dialog)$/.test(child.localName))return false;
    var s=getComputedStyle(child);
    return s.display!=="none"&&s.position!=="absolute"&&s.position!=="fixed";
  }).slice(0,200);
}
function room(node){
  var parent=node.parentElement;
  if(!parent)return innerWidth;
  var s=getComputedStyle(parent);
  return parent.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight);
}
function capped(node){
  var width=node.getBoundingClientRect().width;
  return width>=${LEAST}&&width<=${MOST}&&room(node)-width>=60;
}
// A border or shadow makes it a thing drawn on the page, such as a mockup.
function drawn(node){
  var s=getComputedStyle(node);
  return s.boxShadow!=="none"||(parseFloat(s.borderLeftWidth)>0&&parseFloat(s.borderRightWidth)>0);
}
function named(node){
  var name=node.localName;
  if(node.id)name+="#"+node.id;
  else if(node.classList.length)name+="."+node.classList[0];
  return name.slice(0,40);
}
function found(node){return {width:Math.round(node.getBoundingClientRect().width),element:named(node)}}
var body=document.body;
if(!body||body.textContent.replace(/\s+/g," ").length<${MIN_TEXT})return null;
// The root, the body, then each element that is alone in the one before.
var node=document.documentElement;
for(var depth=0;node&&depth<6;depth++){
  var inside=node===document.documentElement?[body]:content(node);
  if(capped(node)&&!drawn(node)){
    // It must hold a column of things, not one.
    var holder=node;
    while(content(holder).length===1&&/^(div|main|section|article|body)$/.test(content(holder)[0].localName))holder=content(holder)[0];
    if(content(holder).length>1&&!drawn(holder)&&node.textContent.replace(/\s+/g," ").length>=${MIN_TEXT})return found(node);
    return null;
  }
  // Or each section capped by itself, to the same width.
  if(inside.length>1){
    var first=inside[0].getBoundingClientRect().width;
    var all=inside.every(function(child){return capped(child)&&!drawn(child)&&Math.abs(child.getBoundingClientRect().width-first)<2});
    return all?found(inside[0]):null;
  }
  node=inside[0]&&/^(div|main|section|article|body)$/.test(inside[0].localName)?inside[0]:null;
}
return null;
})()`;

export async function findWidthCap(send: Send): Promise<WidthCap | undefined> {
  const value = (await evaluateAlone(send, CHECK)) as Partial<WidthCap> | null | undefined;
  const { width, element } = value ?? {};
  return Number.isFinite(width) && typeof element === "string" && element.length <= 80
    ? { width: width!, element }
    : undefined;
}
