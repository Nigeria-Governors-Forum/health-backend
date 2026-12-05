import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/user/jwt-auth.guard';
import { CreateShpCommentDto } from './dto/create-shp-comment.dto';
import { UpdateShpCommentStatusDto } from './dto/update-shp-comment-status.dto';
import { ShpCommentsService } from './shp-comments.service';

@Controller('shp-comments')
@UseGuards(JwtAuthGuard)
export class ShpCommentsController {
  constructor(private readonly shpCommentsService: ShpCommentsService) {}

  @Get()
  findAll(
    @Req() req: any,
    @Query('year') year?: string,
    @Query('state') state?: string,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('recipientRole') recipientRole?: string,
    @Query('target') target?: string,
  ) {
    return this.shpCommentsService.findAll(req.user, {
      year: year ? Number(year) : undefined,
      state,
      status,
      kind,
      recipientRole,
      target,
    });
  }

  @Get('notifications')
  getNotifications(@Req() req: any, @Query('year') year?: string) {
    return this.shpCommentsService.getNotifications(
      req.user,
      year ? Number(year) : undefined,
    );
  }

  @Patch('notifications/read')
  markNotificationsRead(@Req() req: any, @Query('year') year?: string) {
    return this.shpCommentsService.markNotificationsRead(
      req.user,
      year ? Number(year) : undefined,
    );
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreateShpCommentDto) {
    return this.shpCommentsService.create(req.user, dto);
  }

  @Patch(':id/status')
  updateStatus(
    @Req() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateShpCommentStatusDto,
  ) {
    return this.shpCommentsService.updateStatus(
      req.user,
      id,
      dto.status,
      dto.resolutionNote,
    );
  }
}
