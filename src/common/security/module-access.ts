/** Company configuration and deployment switches can restrict, never expand, access. */
export const isEssentialModule = (module: string): boolean =>
  module === 'SETTINGS' || module === 'COMPANY';

export function isConfiguredModuleEnabled(
  module: string,
  modules: Record<string, boolean> = {},
  hiddenModules: string[] = [],
): boolean {
  if (isEssentialModule(module)) return true;
  return (
    modules[module] !== false &&
    !hiddenModules.includes(module) &&
    process.env[`ENABLE_${module}`] !== 'false'
  );
}

export function isSubscribedModuleEnabled(
  module: string,
  features: Record<string, boolean> | null,
): boolean {
  return (
    isEssentialModule(module) ||
    features === null ||
    (features['crm.core'] === true &&
      features[`crm.${module.toLowerCase()}`] === true)
  );
}
