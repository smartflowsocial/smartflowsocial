/** Keep the selected operations and the transitive local components they reference. */
export function selectNostrMashContract(api) {
  const paths = Object.fromEntries(
    ["/api/v1/capabilities", "/api/v1/events/batch/counts"].map((path) => {
      if (!api.paths?.[path])
        throw new Error(`OpenAPI contract is missing ${path}`);
      return [path, api.paths[path]];
    })
  );
  const components = Object.create(null);

  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (typeof value.$ref === "string") {
      const match = /^#\/components\/([^/]+)\/([^/]+)(?:\/.*)?$/.exec(
        value.$ref
      );
      if (!match) throw new Error(`Unpinned OpenAPI reference: ${value.$ref}`);
      const [group, name] = match
        .slice(1)
        .map((part) =>
          decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~")
        );
      const source = api.components?.[group];
      if (!source || !Object.hasOwn(source, name)) {
        throw new Error(`Missing OpenAPI reference: ${value.$ref}`);
      }
      const selected = (components[group] ??= Object.create(null));
      if (!Object.hasOwn(selected, name)) {
        selected[name] = source[name];
        visit(selected[name]);
      }
    }
    for (const child of Object.values(value)) visit(child);
  }

  visit(paths);
  return { openapi: api.openapi, info: api.info, paths, components };
}
