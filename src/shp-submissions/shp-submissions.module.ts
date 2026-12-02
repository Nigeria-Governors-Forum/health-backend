import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ShpAnalyticsSyncService } from './shp-analytics-sync.service';
import { ShpSubmissionsController } from './shp-submissions.controller';
import { ShpSubmissionsService } from './shp-submissions.service';

@Module({
  imports: [PrismaModule],
  controllers: [ShpSubmissionsController],
  providers: [ShpSubmissionsService, ShpAnalyticsSyncService],
  exports: [ShpSubmissionsService, ShpAnalyticsSyncService],
})
export class ShpSubmissionsModule {}
