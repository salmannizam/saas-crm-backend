import { resolveFrontendOrigins } from './production-origins';

describe('production frontend origins', () => {
  it('requires HTTPS origins in production and normalizes trailing slashes', () => {
    expect(
      resolveFrontendOrigins(
        'https://crm.example.com/',
        'https://crm.example.com/,https://brand.example.com',
        true,
      ),
    ).toEqual(['https://crm.example.com', 'https://brand.example.com']);
  });

  it('rejects non-HTTPS URLs, paths, and missing canonical URLs in production', () => {
    expect(() =>
      resolveFrontendOrigins('http://crm.example.com', undefined, true),
    ).toThrow('HTTPS origin');
    expect(() =>
      resolveFrontendOrigins('https://crm.example.com/path', undefined, true),
    ).toThrow('without credentials, path');
    expect(() =>
      resolveFrontendOrigins(undefined, 'https://crm.example.com', true),
    ).toThrow('FRONTEND_URL must be set');
  });

  it('keeps local development origins configurable', () => {
    expect(resolveFrontendOrigins(undefined, undefined, false)).toEqual([
      'http://localhost:3000',
    ]);
  });
});
