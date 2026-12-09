/**
 * FRAME was called TMEP. Settings written with the old prefix still work: each legacy `TMEP_*` environment variable
 * fills in its `FRAME_*` name when that is not set, so `FRAME_*` wins when both exist. Loaded by errors.ts, which every
 * entry point imports, so the bridge runs before any setting is read. Child processes inherit the filled-in names.
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('TMEP_') || value === undefined) continue;
    const name = `FRAME_${key.slice(5)}`;
    if (env[name] === undefined) env[name] = value;
  }
}
adoptLegacyEnv();
