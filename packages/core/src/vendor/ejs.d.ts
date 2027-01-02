// Minimal types for the parts of EJS 7 we use. EJS ships no .d.ts, and
// @types/ejs describes EJS 3. Add fields here only when the code needs them.
declare module "ejs" {
  export interface IncluderResult {
    filename?: string;
    template?: string;
  }
  export interface Options {
    filename?: string;
    /** Replaces HTML escaping for `<%= %>`. */
    escape?: (value: unknown) => string;
    /** Custom include loader, so no file system is needed. */
    includer?: (path: string, filename: string | undefined) => IncluderResult;
    async?: false;
    /** Keep the compiled template under `filename`. */
    cache?: boolean;
  }
  export function render(
    template: string,
    data?: Record<string, unknown>,
    options?: Options,
  ): string;
  const ejs: {
    render: typeof render;
    cache: { remove: (filename: string) => void };
  };
  export default ejs;
}
