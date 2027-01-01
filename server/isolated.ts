// Looks at a loaded page from a world of its own, so the page's scripts cannot have changed what
// the looking code calls. It never fails and never takes long: a page that cannot be looked at has
// nothing to report.

export type Send = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;

const TIMEOUT_MS = 3000;

export async function evaluateAlone(send: Send, expression: string): Promise<unknown> {
  const look = async () => {
    const { frameTree } = (await send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
    const { result } = await send("Runtime.evaluate", {
      expression,
      contextId: executionContextId,
      returnByValue: true,
      timeout: TIMEOUT_MS - 1000,
    });
    return (result as { value?: unknown } | undefined)?.value;
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), TIMEOUT_MS);
  });
  return Promise.race([look().catch(() => undefined), late]).finally(() => clearTimeout(timer));
}
