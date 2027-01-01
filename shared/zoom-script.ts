// Zooming the full-screen views. It runs inside the page, in its sandboxed frame, not in the app.
//
// Zooming in magnifies: the page is scaled as a whole, so nothing is laid out again and the view
// pans both ways. Below 100% the page also gets wider, to hold more. A scale, unlike CSS "zoom",
// gives the same coordinates in every engine. Nothing listens until the app (or the image viewer)
// turns it on, so a page in the chat is left alone.

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;

/** Defines zoomEnable(). It calls `zoomed(level, byGesture)`, which must exist, after each change. */
export const ZOOM_SCRIPT = String.raw`
var zoomLevel=1,zoomLeast=${MIN_ZOOM},zoomReady=false,zoomWanted=null,zoomSaved={};
function zoomSet(node,name,value){
  var key=node.nodeName+name;
  if(!zoomSaved[key])zoomSaved[key]=[node.style.getPropertyValue(name),node.style.getPropertyPriority(name)];
  if(value===null)node.style.setProperty(name,zoomSaved[key][0],zoomSaved[key][1]);
  else node.style.setProperty(name,value,"important");
}
// Puts the point of the page that is at "from" at "to", at the new level. The root is scaled, not
// the body, so that what is placed against the page stays where it was.
function zoomApply(wanted){
  var root=document.documentElement,next=wanted.level;
  if(next===zoomLevel&&wanted.x===wanted.fromX&&wanted.y===wanted.fromY)return;
  var px=(scrollX+wanted.fromX)/zoomLevel,py=(scrollY+wanted.fromY)/zoomLevel;
  var wider=next<1,wasWider=zoomLevel<1,plain=next===1;
  zoomSet(root,"transform",plain?null:"scale("+next+")");
  zoomSet(root,"transform-origin",plain?null:"0 0");
  zoomSet(root,"width",wider?100/next+"%":null);
  zoomSet(root,"margin-bottom",null);
  zoomSet(root,"overflow",plain?null:"auto");
  // Takes back the room a smaller page would leave below it.
  if(wider)zoomSet(root,"margin-bottom",-root.offsetHeight*(1-next)+"px");
  zoomLevel=next;
  scrollTo(px*next-wanted.x,py*next-wanted.y);
  // For what is drawn to the width.
  if(wider||wasWider)dispatchEvent(new Event("resize"));
}
// Once a frame, however many events arrive.
function zoomTo(level,x,y,fromX,fromY,gesture){
  if(typeof level!=="number"||!isFinite(level))return;
  level=Math.min(${MAX_ZOOM},Math.max(zoomLeast,level));
  if(Math.abs(level-1)<0.02)level=1;
  var waiting=zoomWanted;
  zoomWanted={level:level,x:x,y:y,fromX:waiting?waiting.fromX:fromX,fromY:waiting?waiting.fromY:fromY,gesture:gesture};
  if(!waiting)requestAnimationFrame(function(){
    var wanted=zoomWanted,before=zoomLevel;zoomWanted=null;
    zoomApply(wanted);
    zoomed(zoomLevel,wanted.gesture&&zoomLevel!==before);
  });
}
function zoomCurrent(){return zoomWanted?zoomWanted.level:zoomLevel}
// Listens from here, after the page's own listeners, so that a page that zooms itself wins.
function zoomEnable(){
  if(zoomReady)return;
  zoomReady=true;
  zoomSet(document.documentElement,"touch-action","pan-x pan-y");
  var active={passive:false};
  // A view that changes width, as on turning a phone or switching to desktop view, lays the page
  // out again. What was a quarter of the way down the view is put back there.
  var place=null,wide=innerWidth,marking=false;
  function mark(){
    marking=false;
    if(innerWidth!==wide)return;
    var y=innerHeight/4,node=scrollY>0&&document.elementFromPoint(innerWidth/2,y);
    if(!node){place=null;return}
    var box=node.getBoundingClientRect();
    place={node:node,part:box.height?(y-box.top)/box.height:0};
  }
  addEventListener("scroll",function(){if(!marking){marking=true;requestAnimationFrame(mark)}},{passive:true});
  addEventListener("resize",function(){
    if(innerWidth===wide)return;
    wide=innerWidth;
    if(!place||!place.node.isConnected)return;
    var box=place.node.getBoundingClientRect();
    scrollTo(scrollX,scrollY+box.top+place.part*box.height-innerHeight/4);
  });
  // A touchpad's pinch arrives as a wheel with Control.
  addEventListener("wheel",function(event){
    if(!event.ctrlKey||event.defaultPrevented)return;
    event.preventDefault();
    var by=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?100:1),x=event.clientX,y=event.clientY;
    zoomTo(zoomCurrent()*Math.exp(-Math.max(-25,Math.min(25,by))/100),x,y,x,y,true);
  },active);
  var pinch=null;
  function fingers(event){
    var a=event.touches[0],b=event.touches[1];
    return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,apart:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  }
  // A map or canvas that takes touches for itself often says so only in its style.
  function taken(event){
    return Array.prototype.some.call(event.touches,function(touch){
      for(var node=touch.target;node&&node.nodeType===1;node=node.parentNode)if(getComputedStyle(node).touchAction==="none")return true;
      return false;
    });
  }
  addEventListener("touchstart",function(event){
    pinch=null;
    if(event.touches.length!==2||event.defaultPrevented||taken(event))return;
    var at=fingers(event);
    if(at.apart>0)pinch={level:zoomCurrent(),apart:at.apart,last:at};
  },active);
  addEventListener("touchmove",function(event){
    if(!pinch||event.touches.length!==2)return;
    if(event.defaultPrevented||!event.cancelable){pinch=null;return}
    event.preventDefault();
    var at=fingers(event);
    zoomTo(pinch.level*at.apart/pinch.apart,at.x,at.y,pinch.last.x,pinch.last.y,true);
    pinch.last=at;
  },active);
  function lift(event){if(event.touches.length<2)pinch=null}
  addEventListener("touchend",lift);addEventListener("touchcancel",lift);
  // Safari on a Mac reports a touchpad's pinch this way. Phones send touches as well.
  if(!("ontouchstart" in window)){
    var from=1;
    addEventListener("gesturestart",function(event){if(!event.defaultPrevented){event.preventDefault();from=zoomCurrent()}},active);
    addEventListener("gesturechange",function(event){
      if(event.defaultPrevented)return;
      event.preventDefault();
      zoomTo(from*event.scale,event.clientX,event.clientY,event.clientX,event.clientY,true);
    },active);
  }
}
// The app turns zooming on, and sets the level, about the middle of the view. Along an edge the view
// is already at, left or top, it stays there, so that no line starts off the screen.
addEventListener("message",function(event){
  if(event.source!==window.parent||window.parent===window)return;
  var data=event.data;
  if(!data||data.phr!=="zoom")return;
  zoomEnable();
  zoomLeast=data.min===1?1:${MIN_ZOOM};
  var x=scrollX<2?0:innerWidth/2,y=scrollY<2?0:innerHeight/2;
  zoomTo(data.level,x,y,x,y,false);
});
`;
