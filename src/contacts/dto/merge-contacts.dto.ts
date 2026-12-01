import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsMongoId,
  IsString,
} from 'class-validator';

export class MergeContactsDto {
  @IsString()
  @IsMongoId()
  masterId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsMongoId({ each: true })
  duplicateIds: string[];
}
