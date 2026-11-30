// Shared by the commands: settings that exist in the config but aren't built.

import { BUILT_OUTPUTS, type ResolvedConfig } from "../config";

/** Why these settings can't run yet; undefined when they can. */
export function unsupported(config: ResolvedConfig): string | undefined {
  if (!BUILT_OUTPUTS.has(config.output))
    return `output: "${config.output}" is planned but not built yet. Use "react-express" (the default).`;
  // Next.js (ADR-045): React 19 and TypeScript only for now
  if (config.output === "nextjs" && config.react === 18)
    return 'output: "nextjs" needs react: 19 (Next.js 16 runs on React 19).';
  if (config.output === "nextjs" && config.language === "javascript")
    return 'output: "nextjs" writes TypeScript for now; use language: "typescript".';
  // Questions 4–6: only "keep" is built (ADR-041)
  for (const [key, value] of [
    ["styling", config.styling],
    ["bootstrapJs", config.bootstrapJs],
    ["jqueryPlugins", config.jqueryPlugins],
  ] as const)
    if (value !== "keep")
      return `${key}: "${value}" is planned but not built yet. Use "keep" (the default).`;
  return undefined;
}
