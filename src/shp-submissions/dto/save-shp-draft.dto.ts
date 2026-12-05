import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';

export class SaveShpDraftDto {
  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsInt()
  year?: number;

  @IsOptional()
  @IsString()
  pageId?: string;

  @IsOptional()
  @IsString()
  pageTitle?: string;

  @IsOptional()
  @IsObject()
  values?: Record<string, any>;

  @IsOptional()
  @IsObject()
  saved?: Record<string, string>;

  @IsOptional()
  @IsObject()
  rows?: { fl?: any[]; pr?: any[] };

  @IsOptional()
  @IsInt()
  seq?: number;
}
