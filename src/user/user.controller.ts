import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  UseGuards,
  Put,
  Delete,
  ParseIntPipe,
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  UploadedFile,
  UseInterceptors,
  Sse,
  Req,
  Query,
} from '@nestjs/common';
import { UserService } from './user.service';
import { CreateUserDto } from './create-user.dto';
import { UpdateUserDto } from './update-user.dto';
import { LoginDto } from './login.dto';
import { ResetPasswordDto } from './reset-password.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import * as XLSX from 'xlsx';
import { Express } from 'express';
import { interval, map, Observable, take } from 'rxjs';

@Controller('user')
export class UserController {
  constructor(private readonly userService: UserService) { }

  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Req() req: any) {
    this.userService.assertAdminRole(req.user);
    return this.userService.findAll();
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getProfile(@Req() req: any) {
    return this.userService.getProfile(req.user.id);
  }

  @Get('official-team')
  @UseGuards(JwtAuthGuard)
  getOfficialTeam(@Req() req: any, @Query('state') state?: string) {
    return this.userService.getOfficialTeam(req.user, state);
  }

  @Post('official-invite')
  @UseGuards(JwtAuthGuard)
  inviteOfficialMda(
    @Req() req: any,
    @Body()
    body: {
      name: string;
      email: string;
      organization: string;
      sections: string[];
      state?: string;
    },
  ) {
    return this.userService.inviteOfficialMda(req.user, body);
  }

  @Get(':email')
  findByEmail(@Param('email') email: string) {
    return this.userService.findByEmail(email);
  }

  @Post('register')
  @UseGuards(JwtAuthGuard)
  create(@Req() req: any, @Body() data: CreateUserDto) {
    this.userService.assertAdminRole(req.user);
    return this.userService.create(data);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard)
  update(@Req() req: any, @Param('id') id: string, @Body() data: UpdateUserDto) {
    this.userService.assertAdminRole(req.user);
    return this.userService.update(id, data);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(@Req() req: any, @Param('id') id: string) {
    this.userService.assertAdminRole(req.user);
    return this.userService.remove(id, req.user.id);
  }

  @Post('login')
  async login(@Body() loginDto: LoginDto) {
    const user = await this.userService.validateUser(
      loginDto.email,
      loginDto.password,
    );
    return this.userService.login(user);
  }

  @Post('official-login')
  async officialLogin(@Body() loginDto: LoginDto) {
    return this.userService.officialLogin(loginDto.email, loginDto.password);
  }

  @Post('reset-password')
  @UseGuards(JwtAuthGuard)
  async resetPassword(
    @Req() req: any,
    @Body() resetPasswordDto: ResetPasswordDto,
  ) {
    this.userService.assertAdminRole(req.user);
    return this.userService.resetPassword(
      resetPasswordDto.email,
      resetPasswordDto.newPassword,
    );
  }

  @Post('data/:year')
  // @UseGuards(JwtAuthGuard, RolesGuard)
  // @Roles('Admin')
  @UseInterceptors(FileInterceptor('file'))
  async uploadDataForYear(
    @Param('year', ParseIntPipe) year: number,
    @UploadedFile() file: Express.Multer.File,
  ) {
    try {
      // Validate year
      if (year < 2000 || year > 2100) {
        throw new BadRequestException('Year must be between 2000 and 2100');
      }
      if (year >= 2026) {
        throw new BadRequestException(
          'Excel upload has ended for 2026 onward. Please submit 2026+ data through the Official SHP Data Collection Portal.',
        );
      }

      if (!file) {
        throw new BadRequestException('Excel file is required');
      }

      if (!file.originalname.match(/\.(xlsx|xls|xlsb)$/)) {
        throw new BadRequestException(
          'Only Excel files (.xlsx, .xls, .xlsb) are allowed',
        );
      }

      // Read Excel file directly from memory
      const workbook = XLSX.read(file.buffer, { type: 'buffer' });

      // Call service and pass workbook directly
      const result = await this.userService.uploadFromWorkbook(workbook, year);

      return {
        statusCode: 200,
        message: result.message,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new InternalServerErrorException(
        `Upload failed for year ${year}`,
      );
    }
  }

  @Sse('progress/details')
  progress(): Observable<any> {
    return this.userService.getProgressStream().pipe(
      map((event: any) => ({
        data: event,
      })),
    );
  }
}
