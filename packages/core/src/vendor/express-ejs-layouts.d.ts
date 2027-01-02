// Only what our test calls. The package has no types.
declare module "express-ejs-layouts" {
  type Render = (
    view: string,
    options: Record<string, unknown>,
    done?: (error: Error | null, html: string) => void,
  ) => void;
  export default function layouts(
    req: { app: { get: (name: string) => unknown } },
    res: { locals: Record<string, unknown>; render: Render },
    next: () => void,
  ): void;
}
