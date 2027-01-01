// Tells whether a page draws a box of its own around everything: a background that is not the
// chat's, or side padding, on html, body or a sole full-width wrapper. Cards beside other content
// and anything narrower than the page are part of the design and are left alone.
import type { ViewerTheme } from "../shared/contract";
import { themeVariables } from "../shared/theme";
import { evaluateAlone, type Send } from "./isolated";

export interface OwnBox {
  background: boolean;
  padding: boolean;
}

const MIN_PADDING = 12;

const CHECK = String.raw`(function(pageColor){
"use strict";
var canvas=document.createElement("canvas");canvas.width=canvas.height=1;
var context=canvas.getContext("2d",{willReadFrequently:true});
function color(value){
  context.fillStyle="#010203";context.fillStyle=value;
  if(context.fillStyle==="#010203")return null;
  context.clearRect(0,0,1,1);context.fillRect(0,0,1,1);
  return context.getImageData(0,0,1,1).data;
}
var page=color(pageColor),found={background:false,padding:false};
function look(node){
  var s=getComputedStyle(node),fill=color(s.backgroundColor),image=s.backgroundImage;
  var differs=!!fill&&!!page&&fill[3]===255&&[0,1,2].some(function(i){return Math.abs(fill[i]-page[i])>2});
  if(differs||(/gradient\(/.test(image)&&!/rgba\(|transparent/.test(image)))found.background=true;
  if(parseFloat(s.paddingLeft)>=${MIN_PADDING}||parseFloat(s.paddingRight)>=${MIN_PADDING})found.padding=true;
}
// The one element that holds all there is to see, if it is a plain container as wide as its parent.
function wrapper(parent){
  var only=null;
  for(var child=parent.firstChild,seen=0;child&&seen<1000;child=child.nextSibling,seen++){
    if(child.nodeType===3&&child.data.trim())return null;
    if(child.nodeType!==1||/^(script|style|template|link|meta|noscript)$/.test(child.localName))continue;
    var s=getComputedStyle(child);
    if(s.display==="none"||s.position==="absolute"||s.position==="fixed")continue;
    if(only)return null;
    only=child;
  }
  if(!only||!/^(div|main|section|article)$/.test(only.localName))return null;
  var style=getComputedStyle(parent),inner=parent.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
  return only.getBoundingClientRect().width>=inner*0.98?only:null;
}
var body=document.body;
if(!body)return found;
look(document.documentElement);look(body);
for(var node=wrapper(body),depth=0;node&&depth<3;node=wrapper(node),depth++){
  look(node);
  // What is inside a box is the page's own design.
  if(found.background||found.padding)break;
}
return found;
})`;

export async function findOwnBox(send: Send, theme: ViewerTheme): Promise<OwnBox | undefined> {
  const page = JSON.stringify(themeVariables(theme)["--background"]);
  const value = await evaluateAlone(send, `${CHECK}(${page})`);
  const { background, padding } = (value ?? {}) as Partial<OwnBox>;
  if (typeof background !== "boolean" || typeof padding !== "boolean") return undefined;
  return background || padding ? { background, padding } : undefined;
}
