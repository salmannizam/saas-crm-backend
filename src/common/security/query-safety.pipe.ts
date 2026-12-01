import {
  ArgumentMetadata,
  BadRequestException,
  Injectable,
  PipeTransform,
} from '@nestjs/common';

export function literalSearch(value: unknown): string {
  if (typeof value !== 'string')
    throw new BadRequestException('Search must be text');
  return value
    .trim()
    .slice(0, 100)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class QuerySafetyPipe implements PipeTransform {
  transform(value: any, metadata: ArgumentMetadata) {
    if (metadata.type !== 'query') return value;
    const field = (key: string, item: unknown) => {
      if (item === undefined) return item;
      if (typeof item !== 'string')
        throw new BadRequestException(`${key} must be a single value`);
      if (item.length > 500)
        throw new BadRequestException(`${key} is too long`);
      if (['page', 'limit', 'skip', 'days'].includes(key)) {
        const n = Number(item);
        if (!Number.isSafeInteger(n) || n < (key === 'skip' ? 0 : 1))
          throw new BadRequestException(
            `${key} must be a valid positive integer`,
          );
        const maximum =
          key === 'limit'
            ? 100
            : key === 'days'
              ? 366
              : key === 'page'
                ? 10000
                : 1000000;
        return String(Math.min(n, maximum));
      }
      return item;
    };
    if (metadata.data) return field(metadata.data, value);
    return Object.fromEntries(
      Object.entries(value || {}).map(([key, item]) => [key, field(key, item)]),
    );
  }
}
