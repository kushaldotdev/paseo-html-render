import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage } from "../server/browser";
import { PAGE_HEAD, previewDocument } from "../server/page-script";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME } from "./helpers";

/** Everything is placed where a press can find it; each submit is reported as "form:submitter". */
const AT = (top: number) => `style="position:absolute;left:10px;top:${top}px;width:100px;height:20px"`;
const PAGE = `${PAGE_HEAD}<body style="margin:0">
<form id="calc"><input id="a" name="a" ${AT(0)}><input id="b" ${AT(25)}><button id="go" ${AT(50)}>Go</button></form>
<form id="solo"><input id="only" ${AT(75)}></form>
<form id="two"><input id="one" ${AT(100)}><input ${AT(125)}></form>
<form id="strict"><input id="need" required ${AT(150)}><button id="check" ${AT(175)}>Check</button><button id="skip" formnovalidate ${AT(200)}>Skip</button></form>
<button id="outside" form="calc" ${AT(225)}>Outside</button>
<form id="stop"><button id="cancel" onclick="event.preventDefault()" ${AT(250)}>Cancel</button></form>
<form id="draft"><input required ${AT(300)}><button id="save" formnovalidate onclick="draft.checkValidity()" ${AT(325)}>Save</button></form>
<form id="deep"><button id="nested" ${AT(275)}><span style="pointer-events:auto">Span</span></button></form>
<script>
var seen=[];
function say(text){seen.push(text);parent.postMessage(text,"*")}
addEventListener("submit",function(e){say(e.target.id+":"+(e.submitter?e.submitter.id:"-")+(e.defaultPrevented?" prevented":""));if(window.keep!==false)e.preventDefault()});
addEventListener("invalid",function(e){say("invalid "+e.target.id)},true);
// A page's own delegated handler must not hide the press.
go.addEventListener("click",function(e){e.stopPropagation()});
</script>`;

describe.skipIf(!CHROME)("forms in a sandboxed page (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  let browser: TestBrowser;
  beforeAll(async () => {
    browser = await openBrowser();
  });
  afterAll(() => browser?.close());

  const got = () => browser.evaluate("got.splice(0)") as Promise<string[]>;
  const press = async (top: number) => {
    await browser.click(20, top + 10);
    return got();
  };
  const enter = async (top: number) => {
    await browser.click(20, top + 10);
    await got();
    await browser.key("Enter");
    return got();
  };

  // With allow-forms the browser submits by itself, as an engine without this sandbox would.
  describe.each(["allow-scripts", "allow-scripts allow-forms"])("sandbox %s", (sandbox) => {
    beforeAll(() => browser.load(framed(PAGE, { sandbox, height: 360 })));

    it("runs a submit handler once for a press", async () => {
      expect(await press(50)).toEqual(["calc:go"]);
      expect(await press(50)).toEqual(["calc:go"]);
      expect(await press(225)).toEqual(["calc:outside"]);
      expect(await press(275)).toEqual(["deep:nested"]);
    });

    it("runs it once for Enter in a field", async () => {
      expect(await enter(0)).toEqual(["calc:go"]);
      expect(await enter(75)).toEqual(["solo:-"]);
      // Two fields and no button: a browser does not submit that either.
      expect(await enter(100)).toEqual([]);
    });

    it("validates, unless the button says not to", async () => {
      expect(await press(175)).toEqual(["invalid need"]);
      expect(await press(200)).toEqual(["strict:skip"]);
      // Its own handler looks at the validity first.
      expect((await press(325)).at(-1)).toBe("draft:save");
    });

    it("leaves a cancelled press alone", async () => {
      expect(await press(250)).toEqual([]);
    });
  });

  it("sends nothing and stays on the page when no handler cancels", async () => {
    await browser.load(framed(`${PAGE}<script>var stays=1;keep=false</script>`, { height: 360 }));
    expect(await press(50)).toEqual(["calc:go"]);
    await browser.evaluate("new Promise(function(done){setTimeout(done,300)})");
    expect(await press(50)).toEqual(["calc:go"]);
  });
});

const SCRIPTED = `${PAGE}<script>
var form=document.getElementById("calc");
function step(name,run){say("> "+name);try{run()}catch(e){say(e.name)}}
step("requestSubmit",function(){form.requestSubmit()});
step("with button",function(){form.requestSubmit(go)});
step("other button",function(){form.requestSubmit(check)});
step("not a button",function(){form.requestSubmit(a)});
step("click",function(){go.click()});
step("invalid",function(){strict.requestSubmit()});
step("novalidate",function(){strict.noValidate=true;strict.requestSubmit()});
step("again from inside",function(){form.addEventListener("submit",function(){form.requestSubmit()},{once:true});form.requestSubmit()});
step("detached",function(){var f=document.createElement("form");f.innerHTML="<button></button>";f.addEventListener("submit",function(){say("detached ran")});f.firstChild.click()});
step("done",function(){});
console.log(seen.join(", "));
</script>`;

describe.skipIf(!CHROME)("forms in a preview (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  it("behaves as the shown page does, without a word in the console", async () => {
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      width: 360,
      appearance: "light",
      html: previewDocument(SCRIPTED, { resourceDomains: [], connectDomains: [] }),
    });
    expect(consoleMessages.map(({ text }) => text)).toEqual([
      "Form submission canceled because the form is not connected",
      [
        "> requestSubmit, calc:-",
        "> with button, calc:go",
        "> other button, NotFoundError",
        "> not a button, TypeError",
        "> click, calc:go",
        "> invalid, invalid need",
        "> novalidate, strict:-",
        "> again from inside, calc:-",
        "> detached",
        "> done",
      ].join(", "),
    ]);
  });
});

// Each dialog is opened and its form submitted, then its state reported as "open:returnValue".
const DIALOGS = `${PAGE_HEAD}<body>
<dialog id="d"><form id="f" method="dialog"><input id="i"><button id="ok" value="yes">OK</button><button id="plain">Plain</button></form></dialog>
<dialog id="e"><form><button id="by" formmethod="dialog" value="own">By button</button><button id="no" value="no">Not a dialog one</button></form></dialog>
<script>
function state(dialog,run){dialog.returnValue="";dialog.show();run();return dialog.open+":"+dialog.returnValue}
var seen=[state(d,function(){ok.click()}),state(d,function(){f.requestSubmit()}),state(d,function(){plain.click()}),
  state(e,function(){by.click()}),state(e,function(){no.click()})];
e.close();
d.addEventListener("submit",function(event){event.preventDefault()});
seen.push(state(d,function(){ok.click()}));
console.log(seen.join(" "));
</script>`;

describe.skipIf(!CHROME)("a dialog's form (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  const expected = "false:yes false: false: false:own true: true:";

  it("closes its dialog with the button's value, unless the submit is cancelled", async () => {
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      width: 360,
      appearance: "light",
      html: previewDocument(DIALOGS, { resourceDomains: [], connectDomains: [] }),
    });
    expect(consoleMessages.map(({ text }) => text)).toEqual([expected]);
  });

  it.each(["allow-scripts", "allow-scripts allow-forms"])("does so for real presses, sandbox %s", async (sandbox) => {
    const browser = await openBrowser();
    try {
      await browser.load(
        framed(
          `${PAGE_HEAD}<body style="margin:0"><dialog open style="margin:0;padding:0;border:0"><form method="dialog">
<button value="yes" style="position:absolute;left:0;top:0;width:100px;height:30px">OK</button></form></dialog>
<script>document.querySelector("dialog").addEventListener("close",function(){parent.postMessage(this.returnValue,"*")})</script>`,
          { sandbox },
        ),
      );
      await browser.click(20, 10);
      expect(await browser.evaluate("got")).toEqual(["yes"]);
    } finally {
      await browser.close();
    }
  });
});
