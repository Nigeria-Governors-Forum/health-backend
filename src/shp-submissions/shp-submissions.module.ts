import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { CloudinaryService } from './cloudinary.service';
import { ShpAnalyticsSyncService } from './shp-analytics-sync.service';
import { ShpSubmissionsController } from './shp-submissions.controller';
import { ShpSubmissionsService } from './shp-submissions.service';

@Module({
  imports: [PrismaModule],
  controllers: [ShpSubmissionsController],
  providers: [ShpSubmissionsService, ShpAnalyticsSyncService, CloudinaryService],
  exports: [ShpSubmissionsService, ShpAnalyticsSyncService, CloudinaryService],
})
export class ShpSubmissionsModule {}
