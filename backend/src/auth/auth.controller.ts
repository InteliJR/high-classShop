import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  UseGuards,
  Res,
  Req,
  Request,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import * as auth from './dto/auth';
import { AuthGuard } from './auth.guard';
import express from 'express';
import { Public } from 'src/shared/decorators/public.decorator';
import { RateLimit } from 'src/shared/decorators/rate-limit.decorator';
import { RateLimitGuard } from 'src/shared/guards/rate-limit.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @UseGuards(RateLimitGuard)
  // Cada cadastro envia e-mail. Folga sobre o login: clientes no mesmo Wi-Fi
  // (ex.: evento) dividem o IP.
  @RateLimit({ windowMs: 900, max: 10 }) // 10 tentativas por 15 minutos
  @Post('register')
  async register(@Body() body: auth.UserRegisterDto) {
    const { user } = await this.authService.register(body);
    return {
      success: true,
      message: 'Conta criada com sucesso',
      data: {
        user: user,
      },
    };
  }

  @Public()
  @Post('validate-referral')
  async validateReferralToken(@Body() body: { token: string }) {
    const payload = await this.authService.validateReferralToken(body.token);
    return {
      success: true,
      message: 'Token válido',
      data: payload,
    };
  }

  @Public()
  @Post('validate-consultant-invite')
  async validateConsultantInvite(@Body() body: { token: string }) {
    const payload = await this.authService.validateConsultantInviteToken(
      body.token,
    );
    return { success: true, message: 'Token válido', data: payload };
  }

  @Public()
  @Post('register-consultant')
  async registerConsultant(@Body() body: auth.RegisterConsultantDto) {
    const { user } = await this.authService.registerConsultant(body);
    return {
      success: true,
      message: 'Conta criada com sucesso',
      data: { user },
    };
  }

  @Public()
  @Post('validate-specialist-invite')
  @HttpCode(HttpStatus.OK)
  async validateSpecialistInvite(@Body() body: { token: string }) {
    const result = await this.authService.validateSpecialistInviteToken(
      body.token,
    );
    return { success: true, message: 'Convite válido', data: result };
  }

  @Public()
  @Post('register-specialist')
  @HttpCode(HttpStatus.CREATED)
  async registerSpecialist(
    @Body() dto: auth.RegisterSpecialistDto,
    @Res({ passthrough: true }) response: express.Response,
  ) {
    const { user, accessToken, refreshToken } =
      await this.authService.registerSpecialist(dto);

    this.setRefreshTokenCookie(response, refreshToken);

    return {
      success: true,
      message: 'Conta de especialista criada com sucesso',
      data: { access_token: accessToken, user },
    };
  }

  @Public()
  @Post('validate-office-invite')
  @HttpCode(HttpStatus.OK)
  async validateOfficeInvite(@Body() body: { token: string }) {
    const result = await this.authService.validateOfficeInviteToken(body.token);
    return { success: true, message: 'Convite válido', data: result };
  }

  @Public()
  @Post('register-office')
  @HttpCode(HttpStatus.CREATED)
  async registerOffice(@Body() dto: auth.RegisterOfficeDto) {
    const result = await this.authService.registerOffice(dto);
    return {
      success: true,
      message: 'Conta de escritório criada com sucesso',
      data: result,
    };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ windowMs: 900, max: 5 }) // 5 attempts per 15 minutes
  @Post('login')
  async login(
    @Body() body: auth.LoginDto,
    @Res({ passthrough: true }) response: express.Response,
  ) {
    const { accessToken, refreshToken, user } =
      await this.authService.login(body);

    this.setRefreshTokenCookie(response, refreshToken);

    return {
      success: true,
      message: 'Login realizado com sucesso',
      data: {
        access_token: accessToken,
        user: user,
      },
    };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  async forgotPassword(@Body() body: auth.ForgotPasswordDto) {
    await this.authService.forgotPassword(body);
    return {
      success: true,
      message:
        'Se o e-mail existir em nosso sistema, você receberá instruções para redefinir sua senha.',
    };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  async resetPassword(@Body() body: auth.ResetPasswordDto) {
    const result = await this.authService.resetPassword(body);
    return {
      success: true,
      ...result,
    };
  }

  @Public()
  @Post('refresh')
  async refresh(
    @Req() request: express.Request,
    @Res({ passthrough: true }) response: express.Response,
  ) {
    const refreshToken = request.cookies.refreshToken;
    const {
      accessToken,
      refreshToken: newRefreshToken,
      user,
    } = await this.authService.refresh(refreshToken);

    this.setRefreshTokenCookie(response, newRefreshToken);

    return {
      success: true,
      message: 'Token renovado com sucesso',
      data: {
        access_token: accessToken,
        user: user,
        expires_in: 900,
      },
    };
  }

  @Get('me')
  async getUser(@Request() req: auth.RequestWithUser) {
    return req.user;
  }

  @Patch('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Request() req: auth.RequestWithUser,
    @Body() body: auth.ChangePasswordDto,
  ) {
    const result = await this.authService.changePassword(req.user.id, body);
    return { success: true, ...result };
  }

  @Post('logout')
  async logout(
    @Req() request: express.Request,
    @Res({ passthrough: true }) response: express.Response,
  ) {
    const refreshToken = request.cookies.refreshToken;

    if (refreshToken) {
      await this.authService.logout(refreshToken);
    }

    // Clear cookie com os mesmos atributos usados na criação
    response.clearCookie('refreshToken', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
    });

    return {
      success: true,
      message: 'Logout realizado com sucesso',
    };
  }

  private setRefreshTokenCookie(
    response: express.Response,
    refreshToken: string,
  ) {
    response.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // true apenas em produção (HTTPS)
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', // 'none' em produção para cross-site
      path: '/', // Enviar cookie em todas as requisições
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias
    });
  }
}
