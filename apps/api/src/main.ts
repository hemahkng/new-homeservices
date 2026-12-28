import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { RequestContext } from './core/request-context';
import { env } from './config';

/** Shared setup for the server and the end-to-end tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api/v1');
  // Every request gets its own context (user, roles, org scope) via AsyncLocalStorage.
  app.use((_req: unknown, _res: unknown, next: () => void) => RequestContext.run(new RequestContext(), next));
  if (env.trustProxy) (app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void }).set('trust proxy', env.trustProxy);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableCors({ origin: (process.env.CORS_ORIGINS ?? 'http://localhost:4200').split(','), credentials: true });
  app.enableShutdownHooks();
  return app;
}

async function bootstrap(): Promise<void> {
  const app = configureApp(await NestFactory.create(AppModule, { rawBody: true }));
  // The manual lists every route: useful while building, nobody's business on the live server
  if (process.env.NODE_ENV !== 'production' || process.env.API_DOCS === '1') {
    const doc = new DocumentBuilder().setTitle('Home services API').setVersion('1.0').addBearerAuth().build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));
  }
  await app.listen(env.port);
  console.log(`API on http://localhost:${env.port}/api/v1`);
}

if (require.main === module) bootstrap();
