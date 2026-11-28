// Shared by the commands: settings that exist in the config but aren't built.

import { BUILT_OUTPUTS, type ResolvedConfig } from "../config";

/** Why these settings can't run yet; undefined when they can. */
export function unsupported(config: ResolvedConfig): string | undefined {
  if (!BUILT_OUTPUTS.has(config.output))
    return `output: "${config.output}" is planned but not built yet. Use "react-express" (the default).`;
  if (config.react === 18)
    return "react: 18 is planned but not built yet (PLAN 3.0). Use 19 (the default).";
  return undefined;
}
