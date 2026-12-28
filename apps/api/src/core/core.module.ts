import { Global, Module } from '@nestjs/common';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { DbService } from '../db/db.service';
import { RedisService } from './redis.service';
import { FilesService } from './files.service';
import { AuditService } from './audit.service';
import { FeaturesService } from './features.service';
import { NotificationsService, SmsService } from './notifications.service';
import { Exotel } from '../providers/exotel';
import { Fcm } from '../providers/fcm';
import { Msg91 } from '../providers/msg91';
import { Razorpay } from '../providers/razorpay';
import { env } from '../config';

@Global()
@Module({
  imports: [JwtModule.register({ secret: env.jwtSecret, signOptions: { expiresIn: env.accessTokenTtl as JwtSignOptions['expiresIn'] } })],
  providers: [FilesService, DbService, RedisService, AuditService, FeaturesService, NotificationsService, SmsService, Msg91, Fcm, Exotel, Razorpay],
  exports: [JwtModule, FilesService, DbService, RedisService, AuditService, FeaturesService, NotificationsService, SmsService, Msg91, Fcm, Exotel, Razorpay],
})
export class CoreModule {}
