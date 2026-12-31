// Put before every shown page's own markup, for two gaps in how Paseo's frame measures it. It counts
// the hidden contents of a closed <details> as height, and after growing the frame it takes an equal
// second growth for a feedback loop and stops resizing; changing an attribute makes it read the new
// frame height in between. That waits, and is skipped if the content changed meanwhile, so a page
// that sizes itself from the frame's height cannot use it to grow without end.
export const FRAME_FIXES = `<style>details:not([open])::details-content{display:none}</style><script>(function(){var n=0,timer;function renew(e){if(e.isTrusted)n=0}
addEventListener("pointerdown",renew,true);addEventListener("keydown",renew,true);
addEventListener("resize",function(){var b=document.body;if(!b)return;var before=b.scrollHeight;clearTimeout(timer);
timer=setTimeout(function(){if(n<20&&b.scrollHeight===before)b.setAttribute("data-phr-height",++n+":"+innerHeight)},300)})})()</script>`;
