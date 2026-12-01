import { SetMetadata } from '@nestjs/common';

export const MODULE_KEY = 'module';

export const ModuleEnabled = (module: string) =>
  SetMetadata(MODULE_KEY, module);

/** Composite endpoints must authorize every source, independently of their own module. */
export const ModuleSources = (
  ...sources: { module: string; permission: string }[]
) => SetMetadata('moduleSources', sources);
