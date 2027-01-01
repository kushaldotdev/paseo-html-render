// Browser tests share the machine with whatever else runs on it, so the default 5 seconds is short.
// Plain JavaScript: Vitest's types would change those the typecheck sees.
export default { test: { testTimeout: 60_000, hookTimeout: 60_000 } };
