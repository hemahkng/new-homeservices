import { Body, Controller, Get, Ip, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { eq } from 'drizzle-orm';
import { SUPPORTED_LANGS } from '@hs/shared';
import { AccountService } from './account.service';
import { AuthService, AppKind } from './auth.service';
import { NoMask, Public } from '../../core/decorators';
import { RequestContext } from '../../core/request-context';
import { DbService } from '../../db/db.service';
import { users } from '../../db/schema';

class SendOtpDto {
  @IsString() mobile: string;
  @IsOptional() @IsIn(['SMS', 'VOICE']) channel?: 'SMS' | 'VOICE';
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
}

class VerifyOtpDto {
  @IsString() mobile: string;
  @IsString() @Length(6, 6) code: string;
  @IsIn(['customer', 'vendor', 'staff']) app: AppKind;
  @IsString() @MaxLength(100) deviceId: string;
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
}

class RefreshDto {
  @IsString() refreshToken: string;
  @IsString() deviceId: string;
}

class PushDto {
  @IsString() @Length(20, 4096) token: string;
  @IsString() @MaxLength(80) deviceId: string;
  @IsIn(['android', 'ios']) platform: string;
}

class UpdateMeDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
  @IsOptional() @IsBoolean() voiceMode?: boolean;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
    private readonly db: DbService,
  ) {}

  @Public()
  @Post('otp/send')
  send(@Body() dto: SendOtpDto, @Ip() ip: string) {
    return this.auth.sendOtp(dto.mobile, dto.channel ?? 'SMS', dto.lang ?? 'ta', ip);
  }

  @Public()
  @Post('otp/verify')
  verify(@Body() dto: VerifyOtpDto) {
    return this.auth.verifyOtp(dto.mobile, dto.code, dto.app, dto.lang ?? 'ta', dto.deviceId);
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken, dto.deviceId);
  }

  @Post('logout')
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken, dto.deviceId);
    return { ok: true };
  }

  /** Refuses with a reason while a booking, a job or money is open. */
  @Post('me/delete')
  deleteMe() {
    return this.account.deleteMe();
  }

  @Post('push')
  async push(@Body() dto: PushDto) {
    await this.auth.registerPush(RequestContext.current().requireUser(), dto);
    return { ok: true };
  }

  /** The caller's own profile: not masked. */
  @NoMask()
  @Get('me')
  async me() {
    const id = RequestContext.current().requireUser();
    const [u] = await this.db.system((tx) => tx.select().from(users).where(eq(users.id, id)));
    return { id: u.id, mobile: u.mobile, name: u.name, kind: u.kind, lang: u.lang, voiceMode: u.voiceMode };
  }

  /** Language and voice mode chosen on the first screen are saved here after login. */
  @NoMask()
  @Patch('me')
  async updateMe(@Body() dto: UpdateMeDto) {
    const id = RequestContext.current().requireUser();
    const [u] = await this.db.system((tx) => tx.update(users).set(dto).where(eq(users.id, id)).returning());
    return { id: u.id, mobile: u.mobile, name: u.name, kind: u.kind, lang: u.lang, voiceMode: u.voiceMode };
  }
}
