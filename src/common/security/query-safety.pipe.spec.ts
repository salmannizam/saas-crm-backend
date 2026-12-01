import { QuerySafetyPipe, literalSearch } from './query-safety.pipe';

describe('query safety', () => {
  const pipe = new QuerySafetyPipe();
  it('rejects operator objects and duplicate query values', () => {
    for (const value of [{ status: { $ne: 'closed' } }, { page: ['1', '2'] }])
      expect(() => pipe.transform(value, { type: 'query' })).toThrow();
  });
  it('bounds pagination and rejects negative or fractional limits', () => {
    expect(
      pipe.transform({ limit: '99999', page: '2' }, { type: 'query' }),
    ).toEqual({ limit: '100', page: '2' });
    for (const limit of ['-1', '0', '1.5', 'NaN'])
      expect(() => pipe.transform({ limit }, { type: 'query' })).toThrow();
  });
  it('treats regex syntax as literal search text', () => {
    expect(new RegExp(literalSearch('(a+)+$')).test('(a+)+$')).toBe(true);
    expect(new RegExp(literalSearch('.*')).test('anything')).toBe(false);
  });
});
