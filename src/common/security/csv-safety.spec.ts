import { csvCell } from './csv-safety';
import {
  WorkspaceCustomizationService,
  defaultWorkspaceCustomization,
} from '../../customization/workspace-customization';

const decode = (cell: string) => cell.slice(1, -1).replace(/""/g, '"');

describe('CSV spreadsheet safety', () => {
  it.each([
    '=1+1',
    '＝1+1',
    '＋SUM(1,2)',
    '－1+2',
    '＠SUM(1,2)',
    '+SUM(1,2)',
    '-1+2',
    '@SUM(1,2)',
    ' =1+1',
    '\t=1+1',
    '\r=1+1',
    '\n=1+1',
    '\uFEFF=1+1',
    '\u200B@SUM(1,2)',
    '\u0000=1+1',
    '\u0085=1+1',
    '\tordinary text',
    '\rordinary text',
    '\nordinary text',
  ])('neutralizes text %j', (value) => {
    expect(decode(csvCell(value))).toBe(`'${value}`);
  });
  it.each([0, 42, -42, -0.75, 1000000])(
    'preserves the numeric value %s',
    (value) => {
      expect(decode(csvCell(value))).toBe(String(value));
    },
  );
  it('protects phone numbers and numeric-looking text without changing actual numeric data', () => {
    expect(decode(csvCell('+919876543210'))).toBe("'+919876543210");
    expect(decode(csvCell('-42'))).toBe("'-42");
    expect(decode(csvCell(-42))).toBe('-42');
  });
  it('quotes delimiters, quotes and embedded line breaks as a single cell', () => {
    expect(csvCell('Client, "Example"\r\nSecond line')).toBe(
      '"Client, ""Example""\r\nSecond line"',
    );
  });
  it('keeps empty values, booleans, ordinary text and apostrophes intact', () => {
    for (const [value, expected] of [
      [null, ''],
      [undefined, ''],
      [true, 'true'],
      [false, 'false'],
      ['Clinic', 'Clinic'],
      ["'=1+1", "'=1+1"],
    ])
      expect(decode(csvCell(value))).toBe(expected);
  });
  it('applies safety after flattening arrays and populated objects', () => {
    expect(decode(csvCell(['=1+1', 'safe']))).toBe("'=1+1; safe");
    expect(decode(csvCell({ name: '=1+1' }))).toBe("'=1+1");
    expect(decode(csvCell({ _id: 'record-id' }))).toBe('record-id');
    expect(decode(csvCell({ other: 'value' }))).toBe('{"other":"value"}');
  });
  it('formats dates without JSON quote artifacts', () => {
    expect(decode(csvCell(new Date('2026-10-08T09:00:00Z')))).toBe(
      '2026-10-08T09:00:00.000Z',
    );
    expect(decode(csvCell(new Date('invalid')))).toBe('');
  });
  it.each(['leads', 'customers', 'contacts', 'deals'] as const)(
    'protects standard values, custom values and headers in %s exports',
    async (entity) => {
      const config = defaultWorkspaceCustomization();
      config.fields[entity] = [
        {
          key: 'extra',
          label: '=Untrusted header',
          type: 'text',
          visible: true,
          required: false,
          searchable: true,
          order: 0,
        },
      ];
      const service = Object.create(WorkspaceCustomizationService.prototype);
      service.get = async () => config;
      const csv = await service.toCsv(entity, [
        {
          _id: 'safe-id',
          name: '=1+1',
          firstName: '=1+1',
          title: '=1+1',
          value: -42,
          customFields: { extra: '\t=1+1' },
        },
      ]);
      expect(csv).toContain('"\'=Untrusted header"');
      expect(csv).toContain('"\'=1+1"');
      expect(csv).toContain('"\'\t=1+1"');
      if (entity === 'deals') expect(csv).toContain('"-42"');
      expect(csv.split('\r\n')).toHaveLength(2);
    },
  );
});
