import { FileTypeValidator } from '@nestjs/common';

const BINARY_TYPES =
  /^(image\/(jpeg|png|gif|webp)|application\/(pdf|msword|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)))$/;

export class UploadTypeValidator extends FileTypeValidator {
  constructor() {
    super({ fileType: BINARY_TYPES });
  }
  async isValid(file: any): Promise<boolean> {
    if (!file?.buffer) return false;
    if (['text/plain', 'text/csv'].includes(file.mimetype)) {
      if (
        !/\.(txt|csv)$/i.test(file.originalname || '') ||
        file.buffer.includes(0)
      )
        return false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
        return true;
      } catch {
        return false;
      }
    }
    if (!BINARY_TYPES.test(file.mimetype)) return false;
    return super.isValid(file);
  }
  buildErrorMessage() {
    return 'Upload a supported image, PDF, Office document, or UTF-8 text/CSV file';
  }
}
