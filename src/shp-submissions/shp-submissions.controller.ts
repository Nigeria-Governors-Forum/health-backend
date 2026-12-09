import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Express } from 'express';
import { JwtAuthGuard } from 'src/user/jwt-auth.guard';
import { ReviewShpSubmissionDto } from './dto/review-shp-submission.dto';
import { SaveShpDraftDto } from './dto/save-shp-draft.dto';
import { SubmitShpProfileDto } from './dto/submit-shp-profile.dto';
import { ShpSubmissionsService } from './shp-submissions.service';

@Controller('shp-submissions')
@UseGuards(JwtAuthGuard)
export class ShpSubmissionsController {
  constructor(private readonly shpSubmissionsService: ShpSubmissionsService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 20 * 1024 * 1024 },
    }),
  )
  uploadDocument(
    @Req() req: any,
    @UploadedFile() file: Express.Multer.File,
    @Body()
    body: {
      state?: string;
      year?: string;
      fieldId?: string;
      pageId?: string;
      sectionId?: string;
    },
  ) {
    if (!file) {
      throw new BadRequestException('A file is required for upload.');
    }
    if (!body?.fieldId) {
      throw new BadRequestException('fieldId is required.');
    }
    return this.shpSubmissionsService.uploadDocument(req.user, {
      file,
      state: body.state,
      year: body.year ? Number(body.year) : undefined,
      fieldId: body.fieldId,
      pageId: body.pageId,
      sectionId: body.sectionId,
    });
  }

  @Get('documents')
  listDocuments(
    @Req() req: any,
    @Query('state') state?: string,
    @Query('year') year?: string,
    @Query('sectionId') sectionId?: string,
  ) {
    return this.shpSubmissionsService.listDocuments(
      req.user,
      state,
      year ? Number(year) : undefined,
      sectionId,
    );
  }

  @Get()
  getOne(
    @Req() req: any,
    @Query('state') state?: string,
    @Query('year') year?: string,
  ) {
    return this.shpSubmissionsService.getOne(
      req.user,
      state,
      year ? Number(year) : undefined,
    );
  }

  @Get('all')
  listAll(@Req() req: any, @Query('year') year?: string) {
    return this.shpSubmissionsService.listAll(
      req.user,
      year ? Number(year) : undefined,
    );
  }

  @Patch('draft')
  saveDraft(@Req() req: any, @Body() dto: SaveShpDraftDto) {
    return this.shpSubmissionsService.saveDraft(req.user, dto);
  }

  @Post('submit')
  submitProfile(@Req() req: any, @Body() dto: SubmitShpProfileDto) {
    return this.shpSubmissionsService.submitProfile(req.user, dto);
  }

  @Post('publish')
  publishToDashboard(
    @Req() req: any,
    @Body() body: { state?: string; year?: number },
  ) {
    return this.shpSubmissionsService.publishToDashboard(
      req.user,
      body.state,
      body.year,
    );
  }

  @Patch('review')
  review(@Req() req: any, @Body() dto: ReviewShpSubmissionDto) {
    return this.shpSubmissionsService.review(req.user, dto);
  }
}
