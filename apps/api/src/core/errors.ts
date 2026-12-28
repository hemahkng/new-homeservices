import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
} from '@nestjs/common';

/** Every error the API returns has the same shape; `messageKey` is translated by the apps. */
export interface ErrorBody {
  code: string;
  message: string;
  messageKey: string;
  details?: unknown;
}

const key = (code: string) => `errors.${code.toLowerCase()}`;

export const notFound = (what: string) =>
  new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found`, messageKey: 'errors.not_found' });
export const conflict = (code: string, message: string, details?: unknown) =>
  new ConflictException({ code, message, messageKey: key(code), details });
export const badRequest = (code: string, message: string, details?: unknown) =>
  new BadRequestException({ code, message, messageKey: key(code), details });
export const forbidden = (code: string, message: string) =>
  new ForbiddenException({ code, message, messageKey: key(code) });

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const r = exception.getResponse() as string | Record<string, unknown>;
      const body: ErrorBody =
        typeof r === 'object' && r && 'code' in r
          ? (r as unknown as ErrorBody)
          : {
              code: status === 400 ? 'VALIDATION' : HttpStatus[status] ?? 'ERROR',
              message: typeof r === 'string' ? r : Array.isArray((r as any).message) ? (r as any).message.join('; ') : String((r as any).message ?? ''),
              messageKey: status === 400 ? 'errors.validation' : 'errors.generic',
              details: typeof r === 'object' ? (r as any).message : undefined,
            };
      res.status(status).json(body);
      return;
    }
    this.log.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({ code: 'INTERNAL', message: 'Something went wrong', messageKey: 'errors.generic' } satisfies ErrorBody);
  }
}
