export function parseTemplate(
  template: string,
  variables: Record<string, unknown>,
  html = true,
): string {
  return template.replace(/{{\s*([\w.]+)\s*}}/g, (_match, key: string) => {
    const value = Object.prototype.hasOwnProperty.call(variables, key)
      ? String(variables[key] ?? '')
      : '';
    return html
      ? value.replace(
          /[&<>"']/g,
          (char) =>
            ({
              '&': '&amp;',
              '<': '&lt;',
              '>': '&gt;',
              '"': '&quot;',
              "'": '&#39;',
            })[char]!,
        )
      : value;
  });
}
