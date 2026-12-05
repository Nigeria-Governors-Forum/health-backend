import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ShpCommentsController } from './shp-comments.controller';
import { ShpCommentsService } from './shp-comments.service';

@Module({
  imports: [PrismaModule],
  controllers: [ShpCommentsController],
  providers: [ShpCommentsService],
  exports: [ShpCommentsService],
})
export class ShpCommentsModule {}
