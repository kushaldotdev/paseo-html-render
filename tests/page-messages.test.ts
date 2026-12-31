import { describe, expect, it } from "vitest";
import { capturePage } from "../server/browser";
import { PAGE_HEAD, previewDocument } from "../server/page-script";
import { CHROME } from "./helpers";

describe.skipIf(!CHROME)("what a shown page posts (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  it("says when the selection is cut", async () => {
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      width: 360,
      appearance: "light",
      html: previewDocument(
        `${PAGE_HEAD}<p id="long">${"word ".repeat(3000)}</p><p id="short">hi</p><script>
        const pick=(el)=>getSelection().selectAllChildren(el);
        let done;const ready=new Promise((resolve)=>{done=resolve;setTimeout(resolve,10000)});
        Object.defineProperty(document,"fonts",{value:{ready}});
        window.postMessage=function(m){if(m.phr!=="selection"||!m.data.text)return;console.log(m.data.text.length+" "+m.data.truncated);
          if(m.data.truncated)setTimeout(()=>pick(short));else done()};
        pick(long);
        </script>`,
        { resourceDomains: [], connectDomains: [] },
      ),
    });
    expect(consoleMessages.map((message) => message.text)).toEqual(["8000 true", "2 false"]);
  });
});
