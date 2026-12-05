import {
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';

export class SubmitShpProfileDto {
  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsInt()
  year?: number;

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

  @IsOptional()
  @IsArray()
  validationErrors?: Array<{ pid?: string; fid?: string; msg?: string }>;
}
