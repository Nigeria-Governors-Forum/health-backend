import { IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateShpCommentStatusDto {
  @IsIn(['open', 'resolved'])
  status: 'open' | 'resolved';

  @IsOptional()
  @IsString()
  resolutionNote?: string;
}
