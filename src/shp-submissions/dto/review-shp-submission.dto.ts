import { IsIn, IsInt, IsOptional, IsString } from 'class-validator';

export class ReviewShpSubmissionDto {
  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsInt()
  year?: number;

  @IsIn([
    'approve_section',
    'return_section',
    'final_approve',
    'reopen_form',
    'mda_return',
    'mda_approve',
    'mda_return_to_dhprs',
    'reopen_mda',
    'ngf_approve',
  ])
  action:
    | 'approve_section'
    | 'return_section'
    | 'final_approve'
    | 'reopen_form'
    | 'mda_return'
    | 'mda_approve'
    | 'mda_return_to_dhprs'
    | 'reopen_mda'
    | 'ngf_approve';

  @IsOptional()
  @IsString()
  sectionId?: string;

  @IsOptional()
  @IsString()
  sectionName?: string;

  @IsOptional()
  @IsString()
  note?: string;
}
