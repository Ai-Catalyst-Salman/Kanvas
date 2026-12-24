// Node module-resolution hook for `npm run schema`: Node's TypeScript type stripping needs explicit
// extensions, but app sources import siblings extensionless ("./zod"). Retry such specifiers as ".ts".
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context);
    throw e;
  }
}
