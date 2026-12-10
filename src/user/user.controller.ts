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
  Res,
  Query,
} from '@nestjs/common';
import { UserService } from './user.service';
import { CreateUserDto } from './create-user.dto';
import { UpdateUserDto } from './update-user.dto';
import { LoginDto } from './login.dto';
import { ResetPasswordDto } from './reset-password.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AUTH_COOKIE_NAME } from './jwt.strategy';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import * as XLSX from 'xlsx';
import { Express, Request, Response } from 'express';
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

  private isBrowserHttps(req: Request): boolean {
    const originHeader = String(req.headers?.origin || '').toLowerCase();
    if (originHeader) {
      return originHeader.startsWith('https://');
    }
    const forwardedProto = String(
      req.headers?.['x-forwarded-proto'] || '',
    ).toLowerCase();
    return Boolean(req.secure || forwardedProto === 'https');
  }

  private setAuthCookie(req: Request, res: Response, token: string) {
    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isBrowserHttps(req),
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });
  }

  @Post('login')
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() loginDto: LoginDto,
  ) {
    const user = await this.userService.validateUser(
      loginDto.email,
      loginDto.password,
    );
    const result = await this.userService.login(user);
    this.setAuthCookie(req, res, result.access_token);
    return { user: result.user };
  }

  @Post('official-login')
  async officialLogin(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() loginDto: LoginDto,
  ) {
    const result = await this.userService.officialLogin(
      loginDto.email,
      loginDto.password,
    );
    this.setAuthCookie(req, res, result.access_token);
    return { user: result.user };
  }

  @Post('logout')
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isBrowserHttps(req),
      path: '/',
    });
    return { ok: true };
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
