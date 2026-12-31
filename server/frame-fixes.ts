// Put before every shown page's own markup, for gaps in Paseo's frame and Chrome's.
//
// Chrome can run a framed page before it has any layout: every width reads 0, yet innerWidth is
// already right, so no resize follows and a chart drawn from a width stays empty. Such a page gets
// one resize when it has loaded and has a width.
//
// Paseo's frame counts the hidden contents of a closed <details> as height, and after growing the
// frame it takes an equal second growth for a feedback loop and stops resizing; changing an attribute
// makes it read the new frame height in between. That waits, and is skipped if the content changed
// meanwhile, so a page that sizes itself from the frame's height cannot use it to grow without end.
export const FRAME_FIXES = `<style>details:not([open])::details-content{display:none}</style><script>(function(){var r=document.documentElement;
function wide(){return r.getBoundingClientRect().width}if(wide()||!window.ResizeObserver)return;
function tell(){dispatchEvent(new Event("resize"))}
var o=new ResizeObserver(function(){if(!wide())return;o.disconnect();
if(document.readyState==="complete")tell();else addEventListener("load",function(){setTimeout(tell)})});o.observe(r)})()</script><script>(function(){var n=0,timer;function renew(e){if(e.isTrusted)n=0}
addEventListener("pointerdown",renew,true);addEventListener("keydown",renew,true);
addEventListener("resize",function(){var b=document.body;if(!b)return;var before=b.scrollHeight;clearTimeout(timer);
timer=setTimeout(function(){if(n<20&&b.scrollHeight===before)b.setAttribute("data-phr-height",++n+":"+innerHeight)},300)})})()</script>`;
