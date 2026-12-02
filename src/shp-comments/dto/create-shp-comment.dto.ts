import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateShpCommentDto {
  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsInt()
  year?: number;

  @IsString()
  @IsNotEmpty()
  target: string;

  @IsOptional()
  @IsString()
  pageId?: string;

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsString()
  @IsNotEmpty()
  label: string;

  @IsString()
  @IsNotEmpty()
  text: string;

  @IsOptional()
  @IsIn(['comment', 'question'])
  kind?: 'comment' | 'question';

  @IsOptional()
  @IsIn(['officer', 'mda', 'commissioner', 'ngf'])
  recipientRole?: 'officer' | 'mda' | 'commissioner' | 'ngf';

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsIn(['officer', 'mda', 'commissioner', 'ngf'], { each: true })
  recipientRoles?: ('officer' | 'mda' | 'commissioner' | 'ngf')[];
}
